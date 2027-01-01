import { createNetworkControlledFetcher } from '@postdot/custom-http'
import type { ProjectServiceStore } from '@postdot/db'

import { SourceHttpError, type SourceHttpClient } from './source-http'

const api = 'https://api.github.com'
const login = 'https://github.com/login/'
const service = 'github'
const verificationUri = 'https://github.com/login/device'
const requestTimeout = 15000
export const repositoryPattern = '^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}/[a-zA-Z0-9_.-]{1,100}$'
const repository = new RegExp(repositoryPattern)
const validRepo = (name: string) =>
    repository.test(name) && !['.', '..'].includes(name.split('/')[1]!)
type Json = Record<string, unknown>
type Grant = { access: string; refresh: string | null; refreshUntil: number | null }
type Flow = {
    state: 'pending' | 'slow_down' | 'expired' | 'refused' | 'cancelled' | 'done'
    nextPollAt?: number
    connectionId?: string
}

export class GitHubError extends Error {
    constructor(
        readonly code:
            | 'unavailable'
            | 'invalid_token'
            | 'excess_permissions'
            | 'not_found'
            | 'reconnect'
            | 'not_configured'
            | 'forbidden'
            | 'source_limit_reached'
            | 'source_exists'
    ) {
        super(code)
    }
}
function seconds(value: unknown) {
    return typeof value === 'number' &&
        Number.isSafeInteger(value) &&
        value > 0 &&
        value <= 315360000
        ? value * 1000
        : null
}
function grant(data: Json, now: number) {
    if (typeof data.access_token !== 'string' || !data.access_token.startsWith('ghu_'))
        throw new GitHubError('invalid_token')
    if (data.scope && data.scope !== 'offline_access') throw new GitHubError('excess_permissions')
    const ttl = seconds(data.expires_in)
    const renewal = seconds(data.refresh_token_expires_in)
    const secret: Grant = {
        access: data.access_token,
        refresh: typeof data.refresh_token === 'string' ? data.refresh_token : null,
        refreshUntil: renewal === null ? null : now + renewal,
    }
    return { secret, expires: ttl === null ? null : now + ttl }
}

export function createGitHubService(
    store: ProjectServiceStore,
    options: {
        now?: () => number
        fetcher?: ReturnType<typeof createNetworkControlledFetcher>
        ownOrigins?: readonly string[]
    } = {}
) {
    const now = options.now ?? Date.now
    const send =
        options.fetcher ??
        createNetworkControlledFetcher({ privateDestinations: [], maxResponseBytes: 2_000_000 })
    const own = new Set(options.ownOrigins?.map(origin => new URL(origin).hostname))
    async function request(url: string, init: RequestInit) {
        try {
            if (own.has(new URL(url).hostname)) throw new GitHubError('unavailable')
            return await send(url, {
                ...init,
                redirect: 'error',
                signal: AbortSignal.timeout(requestTimeout),
            })
        } catch {
            throw new GitHubError('unavailable')
        }
    }
    async function json(response: Response) {
        try {
            return (await response.json()) as Json
        } catch {
            throw new GitHubError('unavailable')
        }
    }
    async function exchange(
        path: 'device/code' | 'oauth/access_token',
        params: Record<string, string>
    ) {
        const response = await request(login + path, {
            method: 'POST',
            headers: { accept: 'application/json', 'user-agent': 'Postdot-Sources' },
            body: new URLSearchParams(params),
        })
        if (!response.ok && ![400, 401, 403].includes(response.status))
            throw new GitHubError('unavailable')
        const data = await json(response)
        if (!response.ok && !data.error) throw new GitHubError('unavailable')
        return data
    }
    async function get(access: string, path: string) {
        const response = await request(api + path, {
            headers: {
                authorization: 'Bearer ' + access,
                accept: 'application/vnd.github+json',
                'user-agent': 'Postdot-Sources',
            },
        })
        if (response.status === 401) throw new GitHubError('invalid_token')
        if (response.status === 404) throw new GitHubError('not_found')
        if (!response.ok) throw new GitHubError('unavailable')
        if (response.headers.get('x-oauth-scopes')?.trim())
            throw new GitHubError('excess_permissions')
        return response
    }
    async function identity(access: string) {
        const response = await get(access, '/user')
        const { login: account } = await json(response)
        if (
            typeof account !== 'string' ||
            !/^[a-zA-Z0-9_-]{1,100}$/.test(account) ||
            account.includes(access)
        )
            throw new GitHubError('invalid_token')
        const expiry = Date.parse(
            response.headers.get('github-authentication-token-expiration') ?? ''
        )
        return { account, expires: Number.isFinite(expiry) ? expiry : null }
    }
    async function permissions(access: string) {
        const rights = new Set<string>()
        for (let page = 1; page <= 10; page++) {
            const { installations } = await json(
                await get(access, '/user/installations?per_page=100&page=' + page)
            )
            if (!Array.isArray(installations)) throw new GitHubError('unavailable')
            for (const item of installations as Json[]) {
                if (!item.permissions) continue
                for (const [name, value] of Object.entries(item.permissions)) {
                    if (value === 'none') continue
                    if (value !== 'read' || !['metadata', 'contents', 'issues'].includes(name))
                        throw new GitHubError('excess_permissions')
                    rights.add(name + ':read')
                }
            }
            if (installations.length < 100) return rights.size ? [...rights].sort().join(',') : null
        }
        throw new GitHubError('unavailable')
    }
    async function obtain(project: string, id: string) {
        return store.locked(project, service, id, async record => {
            const { row } = record
            if (!row?.account) throw new GitHubError('not_found')
            if (row.state === 'reconnect') throw new GitHubError('reconnect')
            async function lost(): Promise<never> {
                await record.reconnect()
                throw new GitHubError('reconnect')
            }
            const current = JSON.parse(await record.read()) as Grant
            const expires = row.expires_at === null ? Infinity : Number(row.expires_at)
            if (expires > now() + (current.refresh ? 60_000 : 0)) return current.access
            if (
                !current.refresh ||
                !row.client_id ||
                (current.refreshUntil !== null && current.refreshUntil <= now())
            )
                return lost()
            function temporary() {
                if (expires > now()) return current.access
                throw new GitHubError('unavailable')
            }
            if (Number(row.poll_at) > now()) return temporary()
            // Reserve a retry time before sending. A crash or lost response leaves the old key intact.
            const delay = Math.min(15 * 60_000, Math.max(30_000, Number(row.interval_ms) * 2))
            await record.wait(now() + delay, delay)
            let data: Json
            try {
                data = await exchange('oauth/access_token', {
                    client_id: row.client_id,
                    grant_type: 'refresh_token',
                    refresh_token: current.refresh,
                })
            } catch {
                return temporary()
            }
            if (
                [
                    'bad_refresh_token',
                    'incorrect_client_credentials',
                    'invalid_grant',
                    'invalid_client',
                    'access_denied',
                    'revoked',
                    'expired_token',
                ].includes(String(data.error))
            )
                return lost()
            if (
                data.error ||
                !data.access_token ||
                !data.refresh_token ||
                !seconds(data.expires_in)
            )
                return temporary()
            const next = grant(data, now())
            if (!next.secret.refresh) return temporary()
            if (
                !(await record.save(
                    row.account,
                    row.rights,
                    JSON.stringify(next.secret),
                    next.expires
                ))
            )
                throw new GitHubError('not_found')
            return next.secret.access
        })
    }

    async function use<T>(
        project: string,
        id: string,
        run: (access: string) => Promise<T>,
        retry = true
    ): Promise<T> {
        const access = await obtain(project, id)
        try {
            return await run(access)
        } catch (error) {
            if (!(error instanceof GitHubError) || error.code !== 'invalid_token') throw error
            const changed = await store.locked(project, service, id, async record => {
                if (!record.row?.account) throw new GitHubError('not_found')
                if (record.row.state === 'reconnect') throw new GitHubError('reconnect')
                if ((JSON.parse(await record.read()) as Grant).access !== access) return true
                await record.reconnect()
                return false
            })
            if (!changed) throw new GitHubError('reconnect')
            // The late refusal belongs to a previous grant. Retry once with the current one.
            if (!retry) throw new GitHubError('unavailable')
            return use(project, id, run, false)
        }
    }
    return {
        client: () => store.client(service),
        configure: (client: string | null) => store.configure(service, client),
        list: (project: string) => store.list(project),
        async maintain() {
            await store.expire(now())
            for (const row of await store.due(service, now())) {
                try {
                    await obtain(row.project_id, row.id)
                } catch (error) {
                    if (!(error instanceof GitHubError)) throw error
                }
            }
        },
        async token(
            project: string,
            user: string,
            access: string,
            allowed: () => Promise<boolean>,
            connectionId?: string
        ) {
            if (!/^github_pat_[a-zA-Z0-9_]{20,300}$/.test(access))
                throw new GitHubError('invalid_token')
            if (connectionId && !(await store.connected(project, service, connectionId)))
                throw new GitHubError('not_found')
            const { account, expires } = await identity(access)
            if (!(await allowed())) throw new GitHubError('forbidden')
            const secret = JSON.stringify({ access, refresh: null, refreshUntil: null })
            if (connectionId) {
                const replaced = await store.locked(project, service, connectionId, record =>
                    record.replace({
                        user,
                        account,
                        expires,
                        secret,
                        rights: null,
                        client: null,
                        now: now(),
                    })
                )
                if (!replaced) throw new GitHubError('not_found')
                return connectionId
            }
            return store.create({
                project,
                user,
                service,
                client: null,
                account,
                expires,
                rights: null,
                secret,
            })
        },
        async start(project: string, user: string, connectionId?: string) {
            if (connectionId && !(await store.connected(project, service, connectionId)))
                throw new GitHubError('not_found')
            const client = await store.client(service)
            if (!client) throw new GitHubError('not_configured')
            const data = await exchange('device/code', {
                client_id: client,
                scope: 'offline_access',
            })
            const interval = seconds(data.interval) ?? 5000
            const ttl = seconds(data.expires_in)
            if (
                !ttl ||
                typeof data.device_code !== 'string' ||
                typeof data.user_code !== 'string' ||
                !/^[-A-Z0-9]{6,20}$/.test(data.user_code) ||
                data.verification_uri !== verificationUri
            )
                throw new GitHubError('unavailable')
            const expires = now() + ttl
            const poll = now() + interval
            const flowId = await store.create({
                service,
                project,
                user,
                client,
                account: null,
                rights: null,
                secret: data.device_code,
                replaceId: connectionId,
                expires,
                poll,
                interval,
            })
            return {
                flowId,
                userCode: data.user_code,
                verificationUri,
                expiresAt: expires,
                nextPollAt: poll,
            }
        },
        async poll(
            project: string,
            user: string,
            id: string,
            cancel: boolean,
            allowed: () => Promise<boolean>
        ): Promise<Flow> {
            return store.locked<Flow>(project, service, id, async record => {
                const { row } = record
                if (!row || row.connected_by !== user || !row.client_id)
                    throw new GitHubError('not_found')
                if (row.state !== 'pending') return { state: 'done', connectionId: id }
                if (cancel || Number(row.expires_at) <= now()) {
                    await record.remove()
                    return { state: cancel ? 'cancelled' : 'expired' }
                }
                if (Number(row.poll_at) > now())
                    return { state: 'pending', nextPollAt: Number(row.poll_at) }
                let interval = Number(row.interval_ms)
                await record.wait(now() + interval, interval)
                const data = await exchange('oauth/access_token', {
                    client_id: row.client_id,
                    device_code: await record.read(),
                    grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
                })
                if (data.error === 'authorization_pending' || data.error === 'slow_down') {
                    if (data.error === 'slow_down')
                        interval = Math.max(interval + 5000, seconds(data.interval) ?? 0)
                    const nextPollAt = now() + interval
                    await record.wait(nextPollAt, interval)
                    return {
                        state: data.error === 'slow_down' ? 'slow_down' : 'pending',
                        nextPollAt,
                    }
                }
                if (data.error) {
                    await record.remove()
                    return { state: data.error === 'expired_token' ? 'expired' : 'refused' }
                }
                try {
                    const { secret, expires } = grant(data, now())
                    const { account } = await identity(secret.access)
                    const rights = await permissions(secret.access)
                    if (!(await allowed())) throw new GitHubError('forbidden')
                    if (row.replace_id) {
                        if (
                            !(await record.replace({
                                user,
                                client: row.client_id,
                                account,
                                rights,
                                secret: JSON.stringify(secret),
                                expires,
                                now: now(),
                            }))
                        )
                            throw new GitHubError('not_found')
                        return { state: 'done', connectionId: row.replace_id }
                    }
                    if (!(await record.save(account, rights, JSON.stringify(secret), expires)))
                        return { state: 'expired' }
                    return { state: 'done', connectionId: id }
                } catch (error) {
                    await record.remove()
                    throw error
                }
            })
        },
        async repositories(project: string, id: string, page: number) {
            return use(project, id, async access => {
                const items: unknown = await json(
                    await get(access, '/user/repos?per_page=100&page=' + page)
                )
                if (!Array.isArray(items)) throw new GitHubError('unavailable')
                return {
                    repositories: (items as Json[]).flatMap(item =>
                        typeof item.full_name === 'string' && validRepo(item.full_name)
                            ? [{ name: item.full_name, private: item.private === true }]
                            : []
                    ),
                    nextPage: items.length === 100 ? page + 1 : null,
                }
            })
        },
        async attach<T>(project: string, id: string, name: string, create: () => Promise<T>) {
            if (!validRepo(name) || /\.git$/iu.test(name)) throw new GitHubError('not_found')
            return use(project, id, async access => {
                const item = await json(await get(access, '/repos/' + name))
                if (item.full_name !== name) throw new GitHubError('not_found')
                return create()
            })
        },
        async read<T>(
            project: string,
            id: string,
            http: SourceHttpClient,
            read: (client: SourceHttpClient) => Promise<T>
        ) {
            return use(project, id, async access => {
                let revoked = false
                const result = await read({
                    ...http,
                    async request(url, init) {
                        const response = await http.request(url, { ...init, githubAccess: access })
                        if (response.status === 401) {
                            revoked = true
                            throw new GitHubError('invalid_token')
                        }
                        return response
                    },
                })
                if (revoked) throw new GitHubError('invalid_token')
                return result
            }).catch((error: unknown) => {
                if (error instanceof SourceHttpError) throw error
                if (error instanceof GitHubError && error.code === 'reconnect') throw error
                throw new SourceHttpError('unavailable', 'GitHub could not be reached.')
            })
        },
        async remove(project: string, id: string) {
            await store.locked(project, service, id, async record => {
                if (!record.row?.account) throw new GitHubError('not_found')
                await record.remove()
            })
        },
    }
}
export type GitHubService = ReturnType<typeof createGitHubService>

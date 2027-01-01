import type { ProjectServiceStore } from '@postdot/db'

import {
    createAccess,
    serviceNetwork,
    ServiceError,
    seconds,
    type Grant,
    type Json,
    type ServiceOptions,
} from './service'
import { SourceHttpError, type SourceHttpClient } from './source-http'

const api = 'https://api.github.com'
const login = 'https://github.com/login/'
const service = 'github'
const verificationUri = 'https://github.com/login/device'

export const repositoryPattern = '^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}/[a-zA-Z0-9_.-]{1,100}$'
const repository = new RegExp(repositoryPattern)
const validRepo = (name: string) =>
    repository.test(name) && !['.', '..'].includes(name.split('/')[1]!)
type Flow = {
    state: 'pending' | 'slow_down' | 'expired' | 'refused' | 'cancelled' | 'done'
    nextPollAt?: number
    connectionId?: string
}

function grant(data: Json, now: number) {
    if (typeof data.access_token !== 'string' || !data.access_token.startsWith('ghu_'))
        throw new ServiceError('invalid_token')
    if (data.scope && data.scope !== 'offline_access') throw new ServiceError('excess_permissions')
    const ttl = seconds(data.expires_in)
    const renewal = seconds(data.refresh_token_expires_in)
    const secret: Grant = {
        access: data.access_token,
        refresh: typeof data.refresh_token === 'string' ? data.refresh_token : null,
        refreshUntil: renewal === null ? null : now + renewal,
    }
    return { secret, expires: ttl === null ? null : now + ttl }
}

export function createGitHubService(store: ProjectServiceStore, options: ServiceOptions = {}) {
    const { now, request, json } = serviceNetwork(options)
    const { use, connect, ...shared } = createAccess(
        store,
        service,
        now,
        (client_id, refresh_token) =>
            exchange('oauth/access_token', {
                client_id,
                refresh_token,
                grant_type: 'refresh_token',
            }),
        grant
    )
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
            throw new ServiceError('unavailable')
        const data = await json(response)
        if (!response.ok && !data.error) throw new ServiceError('unavailable')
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
        if (response.status === 401) throw new ServiceError('invalid_token')
        if (response.status === 404) throw new ServiceError('not_found')
        if (!response.ok) throw new ServiceError('unavailable')
        if (response.headers.get('x-oauth-scopes')?.trim())
            throw new ServiceError('excess_permissions')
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
            throw new ServiceError('invalid_token')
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
            if (!Array.isArray(installations)) throw new ServiceError('unavailable')
            for (const item of installations as Json[]) {
                if (!item.permissions) continue
                for (const [name, value] of Object.entries(item.permissions)) {
                    if (value === 'none') continue
                    if (value !== 'read' || !['metadata', 'contents', 'issues'].includes(name))
                        throw new ServiceError('excess_permissions')
                    rights.add(name + ':read')
                }
            }
            if (installations.length < 100) return rights.size ? [...rights].sort().join(',') : null
        }
        throw new ServiceError('unavailable')
    }
    return {
        ...shared,
        client: () => store.client(service),
        configure: (client: string | null) => store.configure(service, client),
        async token(
            project: string,
            user: string,
            access: string,
            allowed: () => Promise<boolean>,
            connectionId?: string
        ) {
            if (!/^github_pat_[a-zA-Z0-9_]{20,300}$/.test(access))
                throw new ServiceError('invalid_token')
            if (connectionId && !(await store.connected(project, service, connectionId)))
                throw new ServiceError('not_found')
            const { account, expires } = await identity(access)
            return connect(project, user, access, account, expires, allowed, connectionId)
        },
        async start(project: string, user: string, connectionId?: string) {
            if (connectionId && !(await store.connected(project, service, connectionId)))
                throw new ServiceError('not_found')
            const client = await store.client(service)
            if (!client) throw new ServiceError('not_configured')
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
                throw new ServiceError('unavailable')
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
                    throw new ServiceError('not_found')
                if (row.state !== 'pending') return { state: 'done', connectionId: id }
                if (cancel || Number(row.expires_at) <= now()) {
                    await record.remove()
                    return { state: cancel ? 'cancelled' : 'expired' }
                }
                if (Number(row.poll_at) > now())
                    return { state: 'pending', nextPollAt: Number(row.poll_at) }
                let interval = Number(row.interval_ms)
                await record.wait(now() + interval, interval)
                const stored = await record.read()
                // A minted grant kept in the pending envelope (see stash below) resumes
                // enrichment directly: the device code was already spent at GitHub and
                // cannot be exchanged again.
                let minted: ReturnType<typeof grant> | null = null
                try {
                    const kept = JSON.parse(stored) as ReturnType<typeof grant>
                    if (typeof kept?.secret?.access === 'string') minted = kept
                } catch {
                    minted = null
                }
                if (minted === null) {
                    const data = await exchange('oauth/access_token', {
                        client_id: row.client_id,
                        device_code: stored,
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
                        minted = grant(data, now())
                    } catch (error) {
                        await record.remove()
                        throw error
                    }
                    // Keep the minted grant before any further call: a passing failure
                    // below must not throw away a grant that cannot be minted again.
                    await record.stash(JSON.stringify(minted))
                }
                try {
                    const { secret, expires } = minted
                    const { account } = await identity(secret.access)
                    const rights = await permissions(secret.access)
                    if (!(await allowed())) throw new ServiceError('forbidden')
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
                            throw new ServiceError('not_found')
                        return { state: 'done', connectionId: row.replace_id }
                    }
                    if (!(await record.save(account, rights, JSON.stringify(secret), expires)))
                        return { state: 'expired' }
                    return { state: 'done', connectionId: id }
                } catch (error) {
                    // A passing failure (unavailable) keeps the pending row and its minted
                    // grant, so the next poll resumes enrichment. A definite refusal
                    // (bad grant, excess rights, editor role lost) ends the flow.
                    if (!(error instanceof ServiceError) || error.code !== 'unavailable')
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
                if (!Array.isArray(items)) throw new ServiceError('unavailable')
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
            if (!validRepo(name) || /\.git$/iu.test(name)) throw new ServiceError('not_found')
            return use(project, id, async access => {
                const item = await json(await get(access, '/repos/' + name))
                if (item.full_name !== name) throw new ServiceError('not_found')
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
                            throw new ServiceError('invalid_token')
                        }
                        return response
                    },
                })
                if (revoked) throw new ServiceError('invalid_token')
                return result
            }).catch((error: unknown) => {
                if (error instanceof SourceHttpError) throw error
                if (error instanceof ServiceError && error.code === 'reconnect') throw error
                throw new SourceHttpError('unavailable', 'GitHub could not be reached.')
            })
        },
    }
}
export type GitHubService = ReturnType<typeof createGitHubService>

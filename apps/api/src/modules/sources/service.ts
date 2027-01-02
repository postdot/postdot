import { createNetworkControlledFetcher } from '@postdot/custom-http'
import type { ProjectServiceStore } from '@postdot/db'
const requestTimeout = 15000
export interface ServiceOptions {
    now?: () => number
    fetcher?: ReturnType<typeof createNetworkControlledFetcher>
    ownOrigins?: readonly string[]
}
export type Json = Record<string, unknown>
export type Grant = {
    access: string
    refresh: string | null
    refreshUntil: number | null
    picked?: string[]
}
export class ServiceError extends Error {
    constructor(
        readonly code:
            | 'unsupported'
            | 'unavailable'
            | 'invalid_token'
            | 'excess_permissions'
            | 'not_found'
            | 'reconnect'
            | 'not_configured'
            | 'expired'
            | 'refused'
            | 'forbidden'
            | 'source_limit_reached'
            | 'source_exists'
            | 'too_large'
            | 'access_denied'
    ) {
        super(code)
    }
    /** The project the person was sent from: what went wrong is told there. */
    project?: string
}
export function seconds(value: unknown) {
    return typeof value === 'number' &&
        Number.isSafeInteger(value) &&
        value > 0 &&
        value <= 315360000
        ? value * 1000
        : null
}

export function serviceNetwork(options: ServiceOptions) {
    const now = options.now ?? Date.now
    const send =
        options.fetcher ??
        createNetworkControlledFetcher({ privateDestinations: [], maxResponseBytes: 2_000_000 })
    const own = new Set(options.ownOrigins?.map(origin => new URL(origin).hostname))
    async function request(url: string, init: RequestInit) {
        try {
            if (own.has(new URL(url).hostname)) throw new ServiceError('unavailable')
            return await send(url, {
                ...init,
                redirect: 'error',
                signal: AbortSignal.any([
                    AbortSignal.timeout(requestTimeout),
                    ...(init.signal ? [init.signal] : []),
                ]),
            })
        } catch {
            throw new ServiceError('unavailable')
        }
    }
    async function json(response: Response) {
        try {
            return (await response.json()) as Json
        } catch {
            throw new ServiceError('unavailable')
        }
    }

    return { now, request, json }
}
/** Connections already logged as unreadable in this process, so a wrong installation key logs once per connection. */
const unreadableLogged = new Set<string>()

export function createAccess(
    store: ProjectServiceStore,
    service: string,
    now: () => number,
    refresh: (client: string, token: string, refreshUntil: number | null) => Promise<Json>,
    grant: (data: Json, now: number) => { secret: Grant; expires: number | null }
) {
    async function obtain(project: string, id: string, user?: string) {
        return store.locked(project, service, id, async record => {
            const { row } = record
            if (!row?.account) throw new ServiceError('not_found')
            if (user && row.connected_by !== user) throw new ServiceError('forbidden')
            if (row.state === 'reconnect') throw new ServiceError('reconnect')
            async function lost(): Promise<never> {
                await record.reconnect()
                throw new ServiceError('reconnect')
            }
            let current: Grant
            try {
                const parsed = JSON.parse(await record.read()) as Grant
                if (typeof parsed?.access !== 'string') throw new Error('Malformed grant')
                current = parsed
                unreadableLogged.delete(`${service}:${project}:${id}`)
            } catch {
                // The envelope cannot be read with this installation key (a restore under
                // another key, a damaged row). Never erase it and never mark the connection
                // lost on that evidence alone: postponing with the usual backoff lets a
                // server that comes back with the right key resume. This connection's
                // sources fail as unavailable meanwhile; nothing else is touched.
                if (Number(row.poll_at) > now()) throw new ServiceError('unavailable')
                const postponed = Math.min(
                    15 * 60_000,
                    Math.max(30_000, Number(row.interval_ms) * 2)
                )
                await record.wait(now() + postponed, postponed)
                const logged = `${service}:${project}:${id}`
                if (!unreadableLogged.has(logged)) {
                    unreadableLogged.add(logged)
                    console.warn(
                        `[postdot-sources] ${service} connection ${id} of project ${project} cannot be read with this installation key; retrying later`
                    )
                }
                throw new ServiceError('unavailable')
            }
            const expires = row.expires_at === null ? Infinity : Number(row.expires_at)
            if (expires > now() + (current.refresh ? 60_000 : 0))
                return { access: current.access, picked: current.picked, internal: !row?.client_id }
            if (
                !current.refresh ||
                !row.client_id ||
                (current.refreshUntil !== null && current.refreshUntil <= now())
            )
                return lost()
            function temporary() {
                if (expires > now())
                    return {
                        access: current.access,
                        picked: current.picked,
                        internal: !row?.client_id,
                    }
                throw new ServiceError('unavailable')
            }
            if (Number(row.poll_at) > now()) return temporary()
            // Reserve a retry time before sending. A crash or lost response leaves the old key intact.
            const delay = Math.min(15 * 60_000, Math.max(30_000, Number(row.interval_ms) * 2))
            await record.wait(now() + delay, delay)
            let data: Json
            try {
                data = await refresh(row.client_id, current.refresh, current.refreshUntil)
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
                    JSON.stringify({ ...current, ...next.secret }),
                    next.expires
                ))
            )
                throw new ServiceError('not_found')
            return { access: next.secret.access, picked: current.picked, internal: false }
        })
    }

    async function use<T>(
        project: string,
        id: string,
        run: (access: string, internal: boolean, picked: readonly string[]) => Promise<T>,
        user?: string,
        retry = true
    ): Promise<T> {
        const { access, internal, picked } = await obtain(project, id, user)
        try {
            return await run(access, internal, picked ?? [])
        } catch (error) {
            if (!(error instanceof ServiceError) || error.code !== 'invalid_token') throw error
            const changed = await store.locked(project, service, id, async record => {
                if (!record.row?.account) throw new ServiceError('not_found')
                if (record.row.state === 'reconnect') throw new ServiceError('reconnect')
                if ((JSON.parse(await record.read()) as Grant).access !== access) return true
                await record.reconnect()
                return false
            })
            if (!changed) throw new ServiceError('reconnect')
            // The late refusal belongs to a previous grant. Retry once with the current one.
            if (!retry) throw new ServiceError('unavailable')
            return use(project, id, run, user, false)
        }
    }
    return {
        use,
        async connect(
            project: string,
            user: string,
            access: string,
            account: string,
            expires: number | null,
            allowed: () => Promise<boolean>,
            connectionId?: string,
            client: string | null = null,
            refresh: string | null = null,
            extra: { picked?: string[]; rights?: string; refreshUntil?: number | null } = {}
        ) {
            if (!(await allowed())) throw new ServiceError('forbidden')
            const secret = JSON.stringify({
                access,
                refresh,
                refreshUntil: extra.refreshUntil ?? null,
                picked: extra.picked,
            })
            if (connectionId) {
                const replaced = await store.locked(project, service, connectionId, record =>
                    record.replace({
                        user,
                        account,
                        expires,
                        secret,
                        rights: extra.rights ?? null,
                        client,
                        now: now(),
                    })
                )
                if (!replaced) throw new ServiceError('not_found')
                return connectionId
            }
            return store.create({
                project,
                user,
                service,
                client,
                account,
                expires,
                rights: extra.rights ?? null,
                secret,
            })
        },
        list: (project: string) => store.list(project),
        async maintain() {
            await store.expire(now())
            for (const row of await store.due(service, now())) {
                try {
                    await obtain(row.project_id, row.id)
                } catch {
                    // One connection must never stop the maintenance of the others.
                    // Unreadable envelopes already logged and postponed inside obtain.
                }
            }
        },
        async remove(project: string, id: string) {
            await store.locked(project, service, id, async record => {
                if (!record.row?.account) throw new ServiceError('not_found')
                await record.remove()
            })
        },
    }
}

import type { ProjectSourceLimits } from '@postdot/core'
import { defaultAuthorizationAttemptTtlMs, type ProjectServiceStore } from '@postdot/db'
import {
    createAuthorizationRequest,
    digestAuthorizationState,
    validateAuthorizationResponse,
} from '@postdot/oauth'

import { buildCallbackUrl, readInstallationPublicUrl } from '../../providers/setup/public-url'
import { normalize, notionReader } from './notion-reader'
import {
    createAccess,
    seconds,
    serviceNetwork,
    ServiceError,
    type Json,
    type ServiceOptions,
} from './service'
import { SourceHttpError } from './source-http'

const issuer = 'https://mcp.notion.com'
const resource = issuer + '/mcp'
const authorizationServer = {
    issuer,
    authorizationEndpoint: issuer + '/authorize',
    tokenEndpoint: issuer + '/token',
}
export const callbackPath = '/api/services/notion/callback'
const service = 'notion'
const digest = async (state: string) =>
    Buffer.from(await digestAuthorizationState(state)).toString('hex')
function grant(data: Json, now: number) {
    const ttl = seconds(data.expires_in)
    if (
        typeof data.access_token !== 'string' ||
        !data.access_token ||
        !ttl ||
        typeof data.refresh_token !== 'string' ||
        !data.refresh_token
    )
        throw new ServiceError('unavailable')
    return {
        secret: { access: data.access_token, refresh: data.refresh_token, refreshUntil: null },
        expires: now + ttl,
    }
}
export function createNotionService(
    store: ProjectServiceStore,
    options: ServiceOptions & { apiOrigin: string; webOrigin: string }
) {
    const network = serviceNetwork(options)
    const { now, request, json } = network
    const installation = readInstallationPublicUrl(options.apiOrigin)
    const callback = new URL(
        buildCallbackUrl(installation.value ?? options.apiOrigin, callbackPath)
    )
    const available =
        callback.protocol === 'https:' ||
        ['localhost', '127.0.0.1', '[::1]'].includes(callback.hostname)
    async function exchange(params: Record<string, string>) {
        const response = await request(authorizationServer.tokenEndpoint, {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ ...params, resource }),
        })
        if (!response.ok && ![400, 401, 403].includes(response.status))
            throw new ServiceError('unavailable')
        const data = await json(response)
        if (!response.ok && !data.error) throw new ServiceError('unavailable')
        return data
    }
    const { use, connect, ...shared } = createAccess(
        store,
        service,
        now,
        (client_id, refresh_token) =>
            exchange({ client_id, refresh_token, grant_type: 'refresh_token' }),
        grant
    )
    return {
        ...shared,
        available,
        returnUrl: new URL('/', options.webOrigin).href,
        async start(project: string, user: string, session: string, connectionId?: string) {
            if (!available) throw new ServiceError('not_configured')
            if (connectionId && !(await store.connected(project, service, connectionId)))
                throw new ServiceError('not_found')
            const clientId = await store.registration(service + ':' + callback.href, async () => {
                const response = await request(issuer + '/register', {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({
                        client_name: 'Postdot',
                        redirect_uris: [callback.href],
                        grant_types: ['authorization_code', 'refresh_token'],
                        response_types: ['code'],
                        token_endpoint_auth_method: 'none',
                    }),
                })
                if (!response.ok) throw new ServiceError('unavailable')
                const data = await json(response)
                if (typeof data.client_id !== 'string' || !data.client_id || data.client_secret)
                    throw new ServiceError('unavailable')
                return data.client_id
            })
            const flow = await createAuthorizationRequest({
                authorizationServer,
                clientId,
                callbackUri: callback.href,
                scopes: ['default'],
                additionalParameters: { resource },
            })
            const expiresAt = now() + defaultAuthorizationAttemptTtlMs
            await store.create({
                project,
                service,
                user,
                client: await digest(flow.state),
                account: null,
                rights: null,
                expires: expiresAt,
                replaceId: connectionId,
                secret: JSON.stringify({
                    session,
                    clientId,
                    state: flow.state,
                    callbackUri: flow.callbackUri,
                    verifier: flow.codeVerifier,
                }),
            })
            return { authorizationUrl: flow.url.href, expiresAt }
        },
        async finish(
            url: URL,
            user: string,
            session: string,
            allowed: (project: string) => Promise<boolean>
        ) {
            if (url.origin + url.pathname !== callback.href) throw new ServiceError('forbidden')
            const state = url.searchParams.get('state')
            // A project connection has no publisher channel. Its pending encrypted row holds the verifier.
            const pending = state && (await store.pending(service, await digest(state)))
            if (!pending) throw new ServiceError('expired')
            const project = pending.project_id
            const flow = await store.locked(project, service, pending.id, async record => {
                const { row } = record
                if (row?.state !== 'pending') throw new ServiceError('expired')
                const data = JSON.parse(await record.read()) as {
                    session: string
                    clientId: string
                    state: string
                    callbackUri: string
                    verifier: string
                }
                if (
                    row.connected_by !== user ||
                    data.session !== session ||
                    data.callbackUri !== callback.href ||
                    data.state !== state
                )
                    throw new ServiceError('forbidden')
                await record.remove()
                if (Number(row.expires_at) <= now()) throw new ServiceError('expired')
                return { ...data, connectionId: row.replace_id ?? undefined }
            })
            if (!(await allowed(project))) throw new ServiceError('forbidden')
            let code
            try {
                code = validateAuthorizationResponse({
                    authorizationServer,
                    clientId: flow.clientId,
                    parameters: url,
                    expectedState: flow.state,
                }).get('code')
            } catch {
                throw new ServiceError('refused')
            }
            if (!code) throw new ServiceError('refused')
            const data = await exchange({
                grant_type: 'authorization_code',
                code,
                code_verifier: flow.verifier,
                client_id: flow.clientId,
                redirect_uri: callback.href,
            })
            // Notion forgot this installation: the next attempt registers it again.
            if (data.error === 'invalid_client')
                await store.configure(service + ':' + callback.href, null)
            if (data.error) throw new ServiceError('refused')
            const { secret, expires } = grant(data, now())
            const name = typeof data.workspace_name === 'string' ? data.workspace_name.trim() : ''
            const account =
                name && !name.includes(secret.access) && !name.includes(secret.refresh)
                    ? name.slice(0, 160)
                    : 'Notion'
            const connectionId = await connect(
                project,
                user,
                secret.access,
                account,
                expires,
                () => allowed(project),
                flow.connectionId,
                flow.clientId,
                secret.refresh
            )
            return { project, connectionId }
        },
        async token(
            project: string,
            user: string,
            access: string,
            allowed: () => Promise<boolean>,
            connectionId?: string
        ) {
            if (!/^(?:ntn_|secret_)[a-zA-Z0-9_-]{20,300}$/u.test(access))
                throw new ServiceError('invalid_token')
            if (connectionId && !(await store.connected(project, service, connectionId)))
                throw new ServiceError('not_found')
            const account = await notionReader(network, access, true).identity()
            return connect(project, user, access, account, null, allowed, connectionId)
        },
        pages(project: string, id: string, user: string, query: string, cursor?: string) {
            return use(
                project,
                id,
                (access, internal) => notionReader(network, access, internal).search(query, cursor),
                user
            )
        },
        attach(project: string, id: string, user: string, page: string) {
            return use(
                project,
                id,
                (access, internal) => notionReader(network, access, internal).page(normalize(page)),
                user
            )
        },
        async read(
            project: string,
            id: string,
            address: string,
            limits: ProjectSourceLimits,
            newId: () => string,
            signal: AbortSignal
        ) {
            try {
                return await use(project, id, (access, internal) =>
                    notionReader(network, access, internal, signal).read(
                        normalize(new URL(address).pathname.slice(1)),
                        limits,
                        newId
                    )
                )
            } catch (error) {
                if (error instanceof ServiceError) {
                    if (error.code === 'reconnect') throw error
                    if (error.code === 'not_found')
                        throw new SourceHttpError(
                            'not_found',
                            'This Notion page is missing or no longer shared.'
                        )
                }
                throw new SourceHttpError('unavailable', 'Notion could not be reached.')
            }
        },
    }
}
export type NotionService = ReturnType<typeof createNotionService>

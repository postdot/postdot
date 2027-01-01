import type { ProjectSourceLimits } from '@postdot/core'
import type { ProjectServiceStore } from '@postdot/db'

import { normalize, notionReader } from './notion-reader'
import {
    createAccess,
    seconds,
    serviceNetwork,
    ServiceError,
    type Json,
    type ServiceOptions,
} from './service'
import { serviceAuthorization } from './service-authorization'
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
    const authorization = serviceAuthorization(
        store,
        service,
        authorizationServer,
        callbackPath,
        options,
        now
    )
    const { callback, available } = authorization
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
        returnUrl: authorization.returnUrl,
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
            return authorization.start(
                project,
                user,
                session,
                connectionId,
                clientId,
                ['default'],
                { resource }
            )
        },
        finish(
            url: URL,
            user: string,
            session: string,
            allowed: (project: string) => Promise<boolean>
        ) {
            return authorization.finish(
                url,
                user,
                session,
                allowed,
                async (project, flow, code) => {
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
                    const name =
                        typeof data.workspace_name === 'string' ? data.workspace_name.trim() : ''
                    const account =
                        name && !name.includes(secret.access) && !name.includes(secret.refresh)
                            ? name.slice(0, 160)
                            : 'Notion'
                    return connect(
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
                }
            )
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

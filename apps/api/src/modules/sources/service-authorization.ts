import { defaultAuthorizationAttemptTtlMs, type ProjectServiceStore } from '@postdot/db'
import {
    type OAuthAuthorizationServer,
    createAuthorizationRequest,
    digestAuthorizationState,
    validateAuthorizationResponse,
} from '@postdot/oauth'

import { buildCallbackUrl, readInstallationPublicUrl } from '../../providers/setup/public-url'
import { ServiceError } from './service'

const digest = async (state: string) =>
    Buffer.from(await digestAuthorizationState(state)).toString('hex')

export function serviceAuthorization(
    store: ProjectServiceStore,
    service: string,
    authorizationServer: OAuthAuthorizationServer,
    callbackPath: string,
    options: { apiOrigin: string; webOrigin: string },
    now: () => number
) {
    const installation = readInstallationPublicUrl(options.apiOrigin)
    const callback = new URL(
        buildCallbackUrl(installation.value ?? options.apiOrigin, callbackPath)
    )
    const available =
        callback.protocol === 'https:' ||
        ['localhost', '127.0.0.1', '[::1]'].includes(callback.hostname)

    return {
        available,
        callback,
        returnUrl: new URL('/', options.webOrigin).href,
        async start(
            project: string,
            user: string,
            session: string,
            connectionId: string | undefined,
            clientId: string,
            scopes: string[],
            additionalParameters: Record<string, string>
        ) {
            const flow = await createAuthorizationRequest({
                authorizationServer,
                clientId,
                callbackUri: callback.href,
                scopes,
                additionalParameters,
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
            return { project, flow, code }
        },
    }
}

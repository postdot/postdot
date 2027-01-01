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

interface Flow {
    /** Null when an agent or the phone started the flow: the browser session that finishes it is checked by person instead. */
    readonly session: string | null
    readonly clientId: string
    readonly state: string
    readonly callbackUri: string
    readonly verifier: string
    /** The connection that is given again. */
    readonly connectionId?: string | undefined
    /** A media import waiting for its picks, never a connection: see the Google Drive media import. */
    readonly importId?: string | undefined
}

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
            session: string | null,
            connectionId: string | undefined,
            clientId: string,
            scopes: string[],
            additionalParameters: Record<string, string>,
            importId?: string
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
                    ...(importId === undefined ? {} : { importId }),
                }),
            })
            return { authorizationUrl: flow.url.href, expiresAt }
        },
        /** The media import a return belongs to, without consuming it: the return ends on its own page, not in Studio. */
        async importId(url: URL): Promise<string | null> {
            const state = url.searchParams.get('state')
            if (!state) return null
            const pending = await store.pending(service, await digest(state))
            if (!pending) return null
            try {
                return await store.locked(pending.project_id, service, pending.id, async record => {
                    if (record.row?.state !== 'pending') return null
                    const data = JSON.parse(await record.read()) as Flow
                    return data.state === state ? (data.importId ?? null) : null
                })
            } catch {
                return null
            }
        },
        async finish(
            url: URL,
            user: string,
            session: string,
            allowed: (project: string) => Promise<boolean>,
            connect: (project: string, flow: Flow, code: string) => Promise<string>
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
                const data = JSON.parse(await record.read()) as Flow
                if (
                    row.connected_by !== user ||
                    (data.session !== null && data.session !== session) ||
                    data.callbackUri !== callback.href ||
                    data.state !== state
                )
                    throw new ServiceError('forbidden')
                await record.remove()
                return {
                    ...data,
                    connectionId: row.replace_id ?? undefined,
                    expired: Number(row.expires_at) <= now(),
                }
            })
            try {
                // Session and person matched inside the lock above; losing the editor
                // role since starting is this person's own refusal to report back in
                // Studio, unlike a mismatch, which stays a bare forbidden.
                if (!(await allowed(project))) throw new ServiceError('forbidden')
                if (flow.expired) throw new ServiceError('expired')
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
                return { project, connectionId: await connect(project, flow, code) }
            } catch (error) {
                if (error instanceof ServiceError) error.project = project
                throw error
            }
        },
    }
}

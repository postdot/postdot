import type {
    AccessInvitationPreview,
    InstanceBootstrapResult,
    InstanceSetupStatus,
    PostdotClient,
} from '@postdot/client'

import { errorFrom } from './api-error'

/**
 * The anonymous and sign-in API surface, on plain `fetch` only.
 *
 * This module is imported by the login, setup, invite and password pages and by the
 * root language provider, so it must never reach the authenticated `api` object or the
 * Eden client (`@postdot/client` runtime): either one pulls every authenticated method
 * into the anonymous bundle, which the 180 KiB gzip budget cannot afford. Types from
 * `@postdot/client` are type-only and erase at build time. The authenticated `api`
 * spreads this object, so existing `api.*` callers keep working.
 */
export interface Session {
    readonly user: {
        readonly id: string
        readonly name: string
        readonly email: string
        readonly image?: string | null
        readonly twoFactorEnabled?: boolean | null
    }
    readonly session: {
        readonly id: string
    }
}

export interface TwoFactorSignInRedirect {
    readonly twoFactorRedirect: true
    readonly twoFactorMethods?: readonly string[]
}

export type SignInResult = Session | TwoFactorSignInRedirect

type AcceptAccessInvitationResult = NonNullable<
    Awaited<ReturnType<PostdotClient['api']['access']['invitations']['accept']['post']>>['data']
>

type SetAccountLanguageResult = NonNullable<
    Awaited<
        ReturnType<PostdotClient['api']['user']['notification-settings']['language']['patch']>
    >['data']
>

/** Better Auth passthrough and raw binary transfers have separate transport contracts. */
export async function requestBoundary<T>(path: string, init?: RequestInit): Promise<T> {
    const response = await fetch(path, {
        credentials: 'same-origin',
        ...init,
        headers: {
            ...(init?.body === undefined ? {} : { 'content-type': 'application/json' }),
            ...init?.headers,
        },
    })
    const body = (await response.json().catch(() => null)) as unknown

    if (!response.ok) throw errorFrom(response.status, body)
    return body as T
}

export function jsonBody(value: unknown, method: 'POST' | 'PATCH' = 'POST'): RequestInit {
    return { method, body: JSON.stringify(value) }
}

export const authApi = {
    async getInstanceSetupStatus() {
        return requestBoundary<InstanceSetupStatus>('/api/instance/status')
    },

    async bootstrapInstance(input: {
        readonly name: string
        readonly email: string
        readonly password: string
        readonly bootstrapToken?: string
    }) {
        const token = input.bootstrapToken?.trim()
        const body = { name: input.name, email: input.email, password: input.password }
        return requestBoundary<InstanceBootstrapResult>(
            '/api/instance/bootstrap',
            token === undefined || token.length === 0
                ? jsonBody(body)
                : { ...jsonBody(body), headers: { 'x-postdot-bootstrap-token': token } }
        )
    },

    getSession() {
        return requestBoundary<Session | null>('/api/auth/get-session')
    },

    signIn(email: string, password: string) {
        return requestBoundary<SignInResult>(
            '/api/auth/sign-in/email',
            jsonBody({ email, password })
        )
    },

    signUp(name: string, email: string, password: string) {
        return requestBoundary<Session>(
            '/api/auth/sign-up/email',
            jsonBody({ name, email, password })
        )
    },

    /** Starts sign-in with the installation's identity provider; returns where to go. */
    async startSingleSignOn(input: {
        readonly providerId: string
        readonly callbackURL: string
        readonly errorCallbackURL: string
    }) {
        return requestBoundary<{ readonly url: string; readonly redirect: boolean }>(
            '/api/auth/sign-in/social',
            jsonBody({
                provider: input.providerId,
                callbackURL: input.callbackURL,
                errorCallbackURL: input.errorCallbackURL,
            })
        )
    },

    /** Signs in with a passkey; a passkey counts as both factors. */
    async signInWithPasskey() {
        const { startAuthentication } = await import('@simplewebauthn/browser')
        const optionsJSON = await requestBoundary<
            Parameters<typeof startAuthentication>[0]['optionsJSON']
        >('/api/auth/passkey/generate-authenticate-options')
        const { clientExtensionResults: _extensions, ...response } = await startAuthentication({
            optionsJSON,
        })
        return requestBoundary<Session>(
            '/api/auth/passkey/verify-authentication',
            jsonBody({ response })
        )
    },

    /** Lets the phone app that sent this challenge open a session of its own, once. */
    approveAppSignIn(codeChallenge: string) {
        return requestBoundary<{ readonly code: string }>(
            '/api/auth/app-sign-in/approve',
            jsonBody({ codeChallenge })
        )
    },

    verifyTwoFactorCode(code: string, options: { readonly trustDevice?: boolean } = {}) {
        return requestBoundary<Session>(
            '/api/auth/two-factor/verify-totp',
            jsonBody({
                code: code.trim(),
                ...(options.trustDevice === true ? { trustDevice: true } : {}),
            })
        )
    },

    verifyTwoFactorBackupCode(code: string, options: { readonly trustDevice?: boolean } = {}) {
        return requestBoundary<Session>(
            '/api/auth/two-factor/verify-backup-code',
            jsonBody({
                code: code.trim(),
                ...(options.trustDevice === true ? { trustDevice: true } : {}),
            })
        )
    },

    requestPasswordReset(email: string, redirectTo: string) {
        return requestBoundary<{ status: boolean }>(
            '/api/auth/request-password-reset',
            jsonBody({ email, redirectTo })
        )
    },

    resetPassword(token: string, newPassword: string) {
        return requestBoundary<{ status: boolean }>(
            '/api/auth/reset-password',
            jsonBody({ token, newPassword })
        )
    },

    async getAccessInvitationPreview(token: string) {
        return requestBoundary<AccessInvitationPreview>(
            `/api/access/invitations/${encodeURIComponent(token)}`
        )
    },

    async acceptAccessInvitation(token: string) {
        return requestBoundary<AcceptAccessInvitationResult>(
            '/api/access/invitations/accept',
            jsonBody({ token })
        )
    },

    async acceptOrganizationInvitation(invitationId: string) {
        return requestBoundary(
            '/api/auth/organization/accept-invitation',
            jsonBody({ invitationId })
        )
    },

    async setAccountLanguage(language: string | null) {
        return requestBoundary<SetAccountLanguageResult>(
            '/api/user/notification-settings/language',
            jsonBody({ language }, 'PATCH')
        )
    },
}

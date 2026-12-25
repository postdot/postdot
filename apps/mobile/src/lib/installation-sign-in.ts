import type { PostdotClient } from '@postdot/client'

import { MobileApiError } from './api'
import { read, routesOf, type Call } from './routes'
import type { Say } from './studio-messages'

/** How people get into the installation: the second step, and the provider they may sign in with. */
export interface SingleSignOn {
    readonly enabled: boolean
    readonly issuerUrl: string
    readonly clientId: string
    readonly buttonLabel: string
    readonly allowAutoCreate: boolean
    readonly hasClientSecret: boolean
    readonly callbackUrl: string
    readonly source: string
}

export interface SingleSignOnForm {
    readonly enabled: boolean
    readonly issuerUrl: string
    readonly clientId: string
    readonly buttonLabel: string
    readonly allowAutoCreate: boolean
    /** Undefined keeps the saved one, null removes it. */
    readonly clientSecret: string | null | undefined
}

export interface SignIn {
    readonly requireTwoFactor: boolean
    readonly sso: SingleSignOn
}

interface Security {
    readonly requireTwoFactor: boolean
}

interface Routes {
    readonly settings: {
        readonly security: { readonly get: Call<Security>; readonly put: Call<Security, Security> }
        readonly 'single-sign-on': {
            readonly get: Call<SingleSignOn>
            readonly put: Call<SingleSignOn, SingleSignOnForm>
        }
    }
}

const settingsOf = (client: PostdotClient) => routesOf<Routes>(client).settings

export async function readSignIn(client: PostdotClient): Promise<SignIn> {
    const settings = settingsOf(client)
    const [security, sso] = await Promise.all([
        settings.security.get().then(read),
        settings['single-sign-on'].get().then(read),
    ])
    return { requireTwoFactor: security.requireTwoFactor, sso }
}

export const setTwoFactorRule = async (client: PostdotClient, requireTwoFactor: boolean) =>
    read(await settingsOf(client).security.put({ requireTwoFactor }))

export const ssoForm = (saved: SingleSignOn): SingleSignOnForm => ({
    enabled: saved.enabled,
    issuerUrl: saved.issuerUrl,
    clientId: saved.clientId,
    buttonLabel: saved.buttonLabel,
    allowAutoCreate: saved.allowAutoCreate,
    clientSecret: undefined,
})

export async function saveSso(client: PostdotClient, form: SingleSignOnForm) {
    const { clientSecret, ...fields } = form
    return read(
        await settingsOf(client)['single-sign-on'].put({
            ...fields,
            issuerUrl: form.issuerUrl.trim(),
            clientId: form.clientId.trim(),
            ...(clientSecret === undefined ? {} : { clientSecret }),
        } as SingleSignOnForm)
    )
}

export function ssoRefusal(error: unknown, say: Say): string {
    if (error instanceof MobileApiError)
        switch (error.code) {
            case 'single_sign_on_discovery_failed':
                return say('sso_error_discovery')
            case 'single_sign_on_invalid_issuer':
                return say('sso_error_issuer', { detail: error.message })
            case 'single_sign_on_missing_fields':
                return say('sso_error_missing')
        }
    return say('sso_save_failed')
}

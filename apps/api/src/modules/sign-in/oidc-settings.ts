import { oidcDiscoveryUrl, postdotOidcProviderId, type PostdotOidcProvider } from '@postdot/auth'
import type { createInstallationOidcSettingsStore } from '@postdot/db'
import { Type, type Static } from 'typebox'
import { Value } from 'typebox/value'

const oidcFields = {
    issuerUrl: Type.String({ maxLength: 2048 }),
    clientId: Type.String({ maxLength: 512 }),
    buttonLabel: Type.String({ maxLength: 40 }),
    allowAutoCreate: Type.Boolean(),
}
export const oidcSettingsInputSchema = Type.Object({
    ...oidcFields,
    enabled: Type.Boolean(),
    /** Omitted keeps the stored secret, `null` removes it (public clients). */
    clientSecret: Type.Optional(
        Type.Union([Type.String({ minLength: 1, maxLength: 4096 }), Type.Null()])
    ),
})
export const oidcSettingsSchema = Type.Object({
    ...oidcFields,
    enabled: Type.Boolean(),
    hasClientSecret: Type.Boolean(),
    /** The redirect address to register in the identity provider. */
    callbackUrl: Type.String(),
    source: Type.Union([
        Type.Literal('database'),
        Type.Literal('deployment'),
        Type.Literal('none'),
    ]),
})
export type OidcSettingsInput = Static<typeof oidcSettingsInputSchema>
export type OidcSettingsResponse = Static<typeof oidcSettingsSchema>

const storedSchema = Type.Object({
    enabled: Type.Boolean(),
    issuerUrl: Type.String(),
    clientId: Type.String(),
    clientSecret: Type.Optional(Type.String({ minLength: 1 })),
    buttonLabel: Type.String(),
    allowAutoCreate: Type.Boolean(),
})
type StoredOidcSettings = Static<typeof storedSchema>

export interface OidcInitialSettings {
    readonly issuerUrl: string
    readonly clientId: string
    readonly clientSecret?: string
    readonly buttonLabel: string
    readonly allowAutoCreate: boolean
}

/** Why the provider could not be used; shown to the administrator as is. */
export class OidcSettingsError extends Error {
    constructor(
        readonly reason: 'invalid_issuer' | 'discovery_failed' | 'missing_fields',
        message: string
    ) {
        super(message)
        this.name = 'OidcSettingsError'
    }
}

export type OidcDiscoveryFetch = (url: string, signal: AbortSignal) => Promise<Response>

/**
 * Single sign-on settings, edited in Studio, the API, MCP or the CLI while Postdot runs.
 * Environment variables only provide the initial settings: once saved, the stored ones win,
 * as for SMTP. `onChange` rebuilds the sign-in configuration on every instance.
 */
export async function createOidcSettingsService(options: {
    readonly store: ReturnType<typeof createInstallationOidcSettingsStore>
    readonly authBaseURL: string
    readonly initial?: OidcInitialSettings
    readonly onChange?: () => void
    readonly onDiscoveryError?: (error: unknown) => void
    readonly fetchDiscovery?: OidcDiscoveryFetch
}) {
    const fetchDiscovery: OidcDiscoveryFetch =
        options.fetchDiscovery ?? ((url, signal) => fetch(url, { signal, redirect: 'error' }))
    const read = async (): Promise<StoredOidcSettings | null> => {
        const persisted = await options.store.read()
        if (persisted === null) return null
        const decoded: unknown = JSON.parse(persisted)
        if (!Value.Check(storedSchema, decoded))
            throw new Error('Stored single sign-on configuration is invalid')
        return decoded
    }
    let stored = await read()
    const configured = (): (OidcInitialSettings & { readonly enabled: boolean }) | undefined =>
        stored ??
        (options.initial === undefined ? undefined : { ...options.initial, enabled: true })
    const callbackUrl = `${options.authBaseURL.replace(/\/+$/u, '')}/api/auth/callback/${postdotOidcProviderId}`

    const view = (): OidcSettingsResponse => {
        const settings = configured()
        return {
            enabled: settings?.enabled ?? false,
            issuerUrl: settings?.issuerUrl ?? '',
            clientId: settings?.clientId ?? '',
            buttonLabel: settings?.buttonLabel ?? '',
            allowAutoCreate: settings?.allowAutoCreate ?? false,
            hasClientSecret: Boolean(settings?.clientSecret),
            callbackUrl,
            source: stored !== null ? 'database' : options.initial ? 'deployment' : 'none',
        }
    }

    async function checkDiscovery(issuerUrl: string, timeoutMs = 10_000): Promise<void> {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), timeoutMs)
        try {
            const response = await fetchDiscovery(oidcDiscoveryUrl(issuerUrl), controller.signal)
            if (!response.ok) {
                throw new OidcSettingsError(
                    'discovery_failed',
                    `The provider answered HTTP ${response.status} for its OpenID configuration`
                )
            }
            const document = (await response.json()) as Record<string, unknown>
            if (
                typeof document.issuer !== 'string' ||
                typeof document.authorization_endpoint !== 'string' ||
                typeof document.token_endpoint !== 'string'
            ) {
                throw new OidcSettingsError(
                    'discovery_failed',
                    'The provider’s OpenID configuration lacks an issuer, authorization or token endpoint'
                )
            }
            if (document.issuer.replace(/\/+$/u, '') !== issuerUrl.replace(/\/+$/u, '')) {
                throw new OidcSettingsError(
                    'invalid_issuer',
                    `The provider names its issuer ${document.issuer}; use that address`
                )
            }
        } catch (error) {
            if (error instanceof OidcSettingsError) throw error
            throw new OidcSettingsError(
                'discovery_failed',
                'Postdot could not read the provider’s OpenID configuration at this address'
            )
        } finally {
            clearTimeout(timer)
        }
    }

    let tail: Promise<unknown> = Promise.resolve()
    const current = (): (PostdotOidcProvider & { readonly buttonLabel: string }) | undefined => {
        const settings = configured()
        if (settings === undefined || !settings.enabled) return undefined
        return {
            issuerUrl: settings.issuerUrl,
            clientId: settings.clientId,
            ...(settings.clientSecret === undefined
                ? {}
                : { clientSecret: settings.clientSecret }),
            buttonLabel: settings.buttonLabel,
            allowAutoCreate: settings.allowAutoCreate,
        }
    }
    return {
        view,
        /** The provider to offer on the sign-in page, or nothing. */
        current,
        /** Checks discovery for the given issuer URL, throwing OidcSettingsError on failure. */
        checkDiscovery,
        /** Checks discovery for the currently active provider, reporting failures without throwing. */
        async verifyCurrent(timeoutMs = 10_000): Promise<boolean> {
            const active = current()
            if (active === undefined) return true
            try {
                await checkDiscovery(active.issuerUrl, timeoutMs)
                return true
            } catch (error) {
                try {
                    options.onDiscoveryError?.(error)
                } catch {
                    // Reporting a discovery failure must never break auth rebuild.
                }
                return false
            }
        },
        /** Rereads the stored settings after another instance changed them. */
        async reload() {
            stored = await read()
        },
        async save(input: OidcSettingsInput): Promise<OidcSettingsResponse> {
            const operation = tail.then(async () => {
                const issuerUrl = input.issuerUrl.trim()
                const clientId = input.clientId.trim()
                const buttonLabel = input.buttonLabel.trim()
                if (input.enabled && (!issuerUrl || !clientId || !buttonLabel)) {
                    throw new OidcSettingsError(
                        'missing_fields',
                        'The issuer address, client ID and button label are required'
                    )
                }
                if (issuerUrl) {
                    let parsed: URL
                    try {
                        parsed = new URL(issuerUrl)
                    } catch {
                        throw new OidcSettingsError(
                            'invalid_issuer',
                            'The issuer must be an absolute address'
                        )
                    }
                    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
                        throw new OidcSettingsError(
                            'invalid_issuer',
                            'The issuer must use https or http'
                        )
                    }
                }
                if (input.enabled) await checkDiscovery(issuerUrl)
                const clientSecret =
                    input.clientSecret === undefined
                        ? configured()?.clientSecret
                        : (input.clientSecret ?? undefined)
                const next: StoredOidcSettings = {
                    enabled: input.enabled,
                    issuerUrl,
                    clientId,
                    buttonLabel,
                    allowAutoCreate: input.allowAutoCreate,
                    ...(clientSecret === undefined ? {} : { clientSecret }),
                }
                await options.store.write(JSON.stringify(next))
                stored = next
                options.onChange?.()
            })
            tail = operation.catch(() => {})
            await operation
            return view()
        },
    }
}
export type OidcSettingsService = Awaited<ReturnType<typeof createOidcSettingsService>>

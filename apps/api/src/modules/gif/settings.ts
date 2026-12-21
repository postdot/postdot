import {
    defaultGifProvider,
    gifProviderAttribution,
    gifProviderSchema,
    type GifProvider,
} from '@postdot/core'
import type { createInstallationGifSettingsStore } from '@postdot/db'
import { Type, type Static } from 'typebox'
import { Value } from 'typebox/value'

/**
 * The installation's GIF picker setting: the self-hoster's own provider key beside a provider
 * choice and an enabled switch.
 *
 * Postdot ships no key and shares none between installations, which both providers' terms
 * require. Whoever registers the key is the party bound by that provider's terms, so the switch
 * starts off and the Studio surface says so in one line before anyone turns it on. Klipy is the
 * provider an installation starts on, so a stored key from before GIPHY existed keeps searching.
 */
export const gifSettingsInputSchema = Type.Object({
    enabled: Type.Boolean(),
    /** Omitted keeps the stored provider, so a surface that only saves the key cannot reset it. */
    provider: Type.Optional(gifProviderSchema),
    /** Omitted keeps the stored key; `null` removes it. */
    apiKey: Type.Optional(Type.Union([Type.String({ minLength: 1, maxLength: 512 }), Type.Null()])),
})
export const gifSettingsSchema = Type.Object({
    enabled: Type.Boolean(),
    /** Which provider this installation searches with. */
    provider: gifProviderSchema,
    hasApiKey: Type.Boolean(),
    /** True when the picker can search: on, with a key. */
    ready: Type.Boolean(),
    /** Where the selected provider's key and terms live. */
    attributionUrl: Type.String(),
})
export type GifSettingsInput = Static<typeof gifSettingsInputSchema>
export type GifSettingsView = Static<typeof gifSettingsSchema>

const storedSchema = Type.Object({
    enabled: Type.Boolean(),
    provider: Type.Optional(gifProviderSchema),
    apiKey: Type.Optional(Type.String({ minLength: 1 })),
})
type StoredGifSettings = Static<typeof storedSchema>

export interface GifInitialSettings {
    readonly enabled: boolean
    readonly apiKey?: string
}

export class GifSettingsError extends Error {
    constructor(
        readonly reason: 'missing_api_key',
        message: string
    ) {
        super(message)
        this.name = 'GifSettingsError'
    }
}

/** A record stored before a provider could be chosen searches on the provider it was built on. */
function providerOf(settings: StoredGifSettings | undefined): GifProvider {
    return settings?.provider ?? defaultGifProvider
}

export async function createGifSettingsService(options: {
    readonly store: ReturnType<typeof createInstallationGifSettingsStore>
    /** Environment seed, used only until an administrator saves a value. */
    readonly initial?: GifInitialSettings
    readonly onChange?: () => void
}) {
    const read = async (): Promise<StoredGifSettings | null> => {
        const persisted = await options.store.read()
        if (persisted === null) return null
        const decoded: unknown = JSON.parse(persisted)
        if (!Value.Check(storedSchema, decoded))
            throw new Error('Stored GIF picker configuration is invalid')
        return decoded
    }
    let stored = await read()

    const initial = (): StoredGifSettings | undefined =>
        options.initial === undefined
            ? undefined
            : {
                  enabled: options.initial.enabled,
                  ...(options.initial.apiKey === undefined
                      ? {}
                      : { apiKey: options.initial.apiKey }),
              }
    const configured = () => stored ?? initial()

    const view = (): GifSettingsView => {
        const settings = configured()
        const provider = providerOf(settings)
        const hasApiKey = settings?.apiKey !== undefined
        return {
            enabled: settings?.enabled ?? false,
            provider,
            hasApiKey,
            ready: (settings?.enabled ?? false) && hasApiKey,
            attributionUrl: gifProviderAttribution(provider).siteUrl,
        }
    }

    let tail: Promise<unknown> = Promise.resolve()
    return {
        view,
        /** The provider in force, which is also the one a stored key belongs to. */
        provider(): GifProvider {
            return providerOf(configured())
        },
        /** The API key in force, or undefined when the picker cannot search. */
        apiKey(): string | undefined {
            const settings = configured()
            if (settings?.enabled !== true) return undefined
            return settings.apiKey
        },
        enabled(): boolean {
            return configured()?.enabled === true
        },
        async reload() {
            stored = await read()
        },
        async save(input: GifSettingsInput): Promise<GifSettingsView> {
            const previous = configured()
            // Keeping the stored key means an administrator can toggle the switch or the
            // provider without pasting the key again; the key only ever leaves the database
            // into an API call.
            const apiKey =
                input.apiKey === undefined ? previous?.apiKey : (input.apiKey ?? undefined)
            const provider = input.provider ?? providerOf(previous)
            if (input.enabled && apiKey === undefined)
                throw new GifSettingsError(
                    'missing_api_key',
                    `Add the ${gifProviderAttribution(provider).siteName} API key before turning the GIF picker on`
                )
            const next: StoredGifSettings = {
                enabled: input.enabled,
                provider,
                ...(apiKey === undefined ? {} : { apiKey }),
            }
            const operation = tail.then(async () => {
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
export type GifSettingsService = Awaited<ReturnType<typeof createGifSettingsService>>

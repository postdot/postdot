import type { createInstallationGifSettingsStore } from '@postdot/db'
import { Type, type Static } from 'typebox'
import { Value } from 'typebox/value'

/**
 * The installation's GIF picker setting: the self-hoster's own Klipy key beside an enabled
 * switch.
 *
 * Postdot ships no key and shares none between installations, which the provider's terms
 * require. Whoever registers the key is the party bound by Klipy's terms, so the switch starts
 * off and the Studio surface says so in one line before anyone turns it on.
 */
export const gifSettingsInputSchema = Type.Object({
    enabled: Type.Boolean(),
    /** Omitted keeps the stored key; `null` removes it. */
    apiKey: Type.Optional(Type.Union([Type.String({ minLength: 1, maxLength: 512 }), Type.Null()])),
})
export const gifSettingsSchema = Type.Object({
    enabled: Type.Boolean(),
    hasApiKey: Type.Boolean(),
    /** True when the picker can search: on, with a key. */
    ready: Type.Boolean(),
    /** Where the required Klipy attribution points. */
    attributionUrl: Type.String(),
})
export type GifSettingsInput = Static<typeof gifSettingsInputSchema>
export type GifSettingsView = Static<typeof gifSettingsSchema>

const storedSchema = Type.Object({
    enabled: Type.Boolean(),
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

export async function createGifSettingsService(options: {
    readonly store: ReturnType<typeof createInstallationGifSettingsStore>
    /** Environment seed, used only until an administrator saves a value. */
    readonly initial?: GifInitialSettings
    readonly attributionUrl: string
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
        const hasApiKey = settings?.apiKey !== undefined
        return {
            enabled: settings?.enabled ?? false,
            hasApiKey,
            ready: (settings?.enabled ?? false) && hasApiKey,
            attributionUrl: options.attributionUrl,
        }
    }

    let tail: Promise<unknown> = Promise.resolve()
    return {
        view,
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
            // Keeping the stored key means an administrator can toggle the switch without
            // pasting the key again; the key only ever leaves the database into an API call.
            const apiKey =
                input.apiKey === undefined ? previous?.apiKey : (input.apiKey ?? undefined)
            if (input.enabled && apiKey === undefined)
                throw new GifSettingsError(
                    'missing_api_key',
                    'Add your Klipy API key before turning the GIF picker on'
                )
            const next: StoredGifSettings = {
                enabled: input.enabled,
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

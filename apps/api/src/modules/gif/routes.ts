import {
    gifProviderAttribution,
    gifProviderSchema,
    type GifProvider,
    type GifReference,
} from '@postdot/core'
import type { AccessStore } from '@postdot/db'
import { Type } from 'typebox'

import { errorResponse } from '../projects/models'
import type { AuthenticatedElysia } from '../projects/types'
import { GiphyError } from './giphy'
import { KlipyError } from './klipy'
import { gifSettingsInputSchema, gifSettingsSchema, GifSettingsError } from './settings'
import type { GifSettingsService } from './settings'

const adminRequired = {
    error: { code: 'forbidden', message: 'An installation administrator role is required' },
}

const gifSchema = Type.Object({
    provider: gifProviderSchema,
    id: Type.String({ minLength: 1 }),
    url: Type.String({ minLength: 1 }),
    title: Type.String(),
    previewUrl: Type.String(),
    width: Type.Optional(Type.Integer({ minimum: 1 })),
    height: Type.Optional(Type.Integer({ minimum: 1 })),
})

const gifPageSchema = Type.Object({
    gifs: Type.Array(gifSchema),
    hasNext: Type.Boolean(),
    /** The provider's attribution travels with the results, so no surface renders them alone. */
    attribution: Type.Object({
        searchPlaceholder: Type.String(),
        siteName: Type.String(),
        siteUrl: Type.String(),
    }),
})

const gifPickerOff = {
    error: {
        code: 'gif_picker_disabled',
        message: 'The GIF picker is turned off for this installation',
    },
}

/**
 * The bounds both providers share. The query is validated before the stored provider is read,
 * so these stay one set rather than following whichever service is configured.
 */
const maxQueryLength = 100
const maxPage = 200

const pageQuerySchema = Type.Object({
    page: Type.Optional(Type.Integer({ minimum: 1, maximum: maxPage })),
})

/**
 * The one call a provider client must offer. Both providers implement it, so the routes name
 * the stored provider and the key and remain unaware of which service answers.
 */
export interface GifSearchClient {
    list(
        request: { readonly query?: string; readonly page?: number },
        signal?: AbortSignal
    ): Promise<{ readonly gifs: readonly GifReference[]; readonly hasNext: boolean }>
}

export interface GifRoutesOptions {
    readonly access: AccessStore
    /** Absent in a minimal app with no secret cipher: the routes answer as if the picker is off. */
    readonly settings?: GifSettingsService
    /** Built from the stored key on each call, so a saved key applies without a restart. */
    readonly client: (provider: GifProvider, apiKey: string) => GifSearchClient
}

const gifUnavailable = {
    error: {
        code: 'gif_picker_unavailable',
        message: 'This installation cannot store the GIF picker key',
    },
}

export function registerGifRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    { access, settings, client }: GifRoutesOptions
) {
    return app
        .get(
            '/api/settings/gif',
            {
                auth: true,
                response: {
                    200: gifSettingsSchema,
                    401: errorResponse,
                    403: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'getGifSettings',
                    summary: 'Read the GIF picker setting for this installation',
                    tags: ['Configuration'],
                    description:
                        'Returns whether the GIF picker is on, which provider it searches with, and whether a provider API key is stored. The key itself is never returned. Installation administrators only. API keys need instance:admin.',
                },
            },
            async ({ user, status, set }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, adminRequired)
                if (settings === undefined) return status(503, gifUnavailable)
                set.headers['cache-control'] = 'no-store'
                return settings.view()
            }
        )
        .put(
            '/api/settings/gif',
            {
                auth: true,
                body: gifSettingsInputSchema,
                response: {
                    200: gifSettingsSchema,
                    401: errorResponse,
                    403: errorResponse,
                    422: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'saveGifSettings',
                    summary:
                        'Choose the GIF provider, turn the picker on or off, and store its key',
                    tags: ['Configuration'],
                    description:
                        'Stores the installation own Klipy or GIPHY API key, encrypted like other secrets, the provider it belongs to, and the switch. Omit provider to keep the stored one, which starts as klipy. Omit apiKey to keep the stored key; pass null to remove it. Turning the picker on needs a key. Whoever registers the key accepts that provider terms. Installation administrators only. API keys need instance:admin.',
                },
            },
            async ({ user, body, status, set }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, adminRequired)
                if (settings === undefined) return status(503, gifUnavailable)
                try {
                    const saved = await settings.save(body)
                    set.headers['cache-control'] = 'no-store'
                    return saved
                } catch (error) {
                    if (!(error instanceof GifSettingsError)) throw error
                    return status(422, { error: { code: error.reason, message: error.message } })
                }
            }
        )
        .get(
            '/api/gif/availability',
            {
                auth: true,
                response: {
                    200: Type.Object({ enabled: Type.Boolean() }),
                    401: errorResponse,
                },
                detail: {
                    operationId: 'getGifAvailability',
                    summary: 'Whether the GIF picker is on for this installation',
                    tags: ['Media'],
                    description:
                        'Tells a composer whether to offer the GIF tab, without exposing the key or needing an administrator role.',
                },
            },
            async ({ set }) => {
                set.headers['cache-control'] = 'no-store'
                return { enabled: settings?.apiKey() !== undefined }
            }
        )
        .get(
            '/api/gif/search',
            {
                auth: true,
                query: Type.Object({
                    query: Type.Optional(Type.String({ maxLength: maxQueryLength })),
                    page: pageQuerySchema.properties.page,
                }),
                response: {
                    200: gifPageSchema,
                    401: errorResponse,
                    403: errorResponse,
                    502: errorResponse,
                },
                detail: {
                    operationId: 'searchGifs',
                    summary: 'Search GIFs through this installation own provider key',
                    tags: ['Media'],
                    description:
                        'Searches the provider this installation stored, Klipy or GIPHY, from the server, so the API key never reaches a browser, and returns provider addresses only. Nothing is stored. Results must be shown with the returned attribution. Answers 403 while the GIF picker is off, and 502 when the provider cannot answer.',
                },
            },
            async ({ query, status }) => {
                const apiKey = settings?.apiKey()
                if (apiKey === undefined) return status(403, gifPickerOff)
                const provider = settings?.provider() ?? 'klipy'
                const trimmed = query.query?.trim() ?? ''
                try {
                    const page = await client(provider, apiKey).list(
                        trimmed === '' ? { page: query.page } : { query: trimmed, page: query.page }
                    )
                    return {
                        gifs: [...page.gifs],
                        hasNext: page.hasNext,
                        attribution: gifProviderAttribution(provider),
                    }
                } catch (error) {
                    if (!(error instanceof KlipyError) && !(error instanceof GiphyError))
                        throw error
                    return status(502, {
                        error: { code: `${provider}_${error.code}`, message: error.message },
                    })
                }
            }
        )
        .get(
            '/api/gif/trending',
            {
                auth: true,
                query: pageQuerySchema,
                response: {
                    200: gifPageSchema,
                    401: errorResponse,
                    403: errorResponse,
                    502: errorResponse,
                },
                detail: {
                    operationId: 'listTrendingGifs',
                    summary: 'List trending GIFs through this installation own provider key',
                    tags: ['Media'],
                    description:
                        'Lists trending GIFs from the provider this installation stored, Klipy or GIPHY, from the server, and returns provider addresses only. Nothing is stored. Results must be shown with the returned attribution. Answers 403 while the GIF picker is off, and 502 when the provider cannot answer.',
                },
            },
            async ({ query, status }) => {
                const apiKey = settings?.apiKey()
                if (apiKey === undefined) return status(403, gifPickerOff)
                const provider = settings?.provider() ?? 'klipy'
                try {
                    const page = await client(provider, apiKey).list({ page: query.page })
                    return {
                        gifs: [...page.gifs],
                        hasNext: page.hasNext,
                        attribution: gifProviderAttribution(provider),
                    }
                } catch (error) {
                    if (!(error instanceof KlipyError) && !(error instanceof GiphyError))
                        throw error
                    return status(502, {
                        error: { code: `${provider}_${error.code}`, message: error.message },
                    })
                }
            }
        )
}

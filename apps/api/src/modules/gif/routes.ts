import type { AccessStore } from '@postdot/db'
import { Type } from 'typebox'

import { errorResponse } from '../projects/models'
import type { AuthenticatedElysia } from '../projects/types'
import { klipyAttribution, klipyLimits, KlipyError, type KlipyClient } from './klipy'
import { gifSettingsInputSchema, gifSettingsSchema, GifSettingsError } from './settings'
import type { GifSettingsService } from './settings'

const adminRequired = {
    error: { code: 'forbidden', message: 'An installation administrator role is required' },
}

const gifSchema = Type.Object({
    provider: Type.Literal('klipy'),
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
    /** Klipy's attribution travels with the results, so no surface can render them alone. */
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

const attribution = {
    searchPlaceholder: klipyAttribution.searchPlaceholder,
    siteName: klipyAttribution.siteName,
    siteUrl: klipyAttribution.siteUrl,
}

const pageQuerySchema = Type.Object({
    page: Type.Optional(Type.Integer({ minimum: 1, maximum: klipyLimits.maxPage })),
})

export interface GifRoutesOptions {
    readonly access: AccessStore
    /** Absent in a minimal app with no secret cipher: the routes answer as if the picker is off. */
    readonly settings?: GifSettingsService
    /** Built from the stored key on each call, so a saved key applies without a restart. */
    readonly client: (apiKey: string) => KlipyClient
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
                        'Returns whether the GIF picker is on and whether a Klipy API key is stored. The key itself is never returned. Installation administrators only. API keys need instance:admin.',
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
                    summary: 'Turn the GIF picker on or off and store its Klipy API key',
                    tags: ['Configuration'],
                    description:
                        'Stores the installation own Klipy API key, encrypted like other secrets, and the switch. Omit apiKey to keep the stored key; pass null to remove it. Turning the picker on needs a key. Whoever registers the key accepts the Klipy terms. Installation administrators only. API keys need instance:admin.',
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
                    query: Type.Optional(Type.String({ maxLength: klipyLimits.maxQueryLength })),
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
                    summary: 'Search GIFs through this installation Klipy key',
                    tags: ['Media'],
                    description:
                        'Searches Klipy from the server, so the API key never reaches a browser, and returns provider addresses only. Nothing is stored. Results must be shown with the returned Klipy attribution. Answers 403 while the GIF picker is off, and 502 when Klipy cannot answer.',
                },
            },
            async ({ query, status }) => {
                const apiKey = settings?.apiKey()
                if (apiKey === undefined) return status(403, gifPickerOff)
                const trimmed = query.query?.trim() ?? ''
                try {
                    const page = await client(apiKey).list(
                        trimmed === '' ? { page: query.page } : { query: trimmed, page: query.page }
                    )
                    return { gifs: [...page.gifs], hasNext: page.hasNext, attribution }
                } catch (error) {
                    if (!(error instanceof KlipyError)) throw error
                    return status(502, {
                        error: { code: `klipy_${error.code}`, message: error.message },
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
                    summary: 'List trending GIFs through this installation Klipy key',
                    tags: ['Media'],
                    description:
                        'Lists Klipy trending GIFs from the server and returns provider addresses only. Nothing is stored. Results must be shown with the returned Klipy attribution. Answers 403 while the GIF picker is off, and 502 when Klipy cannot answer.',
                },
            },
            async ({ query, status }) => {
                const apiKey = settings?.apiKey()
                if (apiKey === undefined) return status(403, gifPickerOff)
                try {
                    const page = await client(apiKey).list({ page: query.page })
                    return { gifs: [...page.gifs], hasNext: page.hasNext, attribution }
                } catch (error) {
                    if (!(error instanceof KlipyError)) throw error
                    return status(502, {
                        error: { code: `klipy_${error.code}`, message: error.message },
                    })
                }
            }
        )
}

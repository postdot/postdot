import { searchBlueskyActorsTypeahead } from '@postdot/bluesky'
import type { CustomHttpFetcher } from '@postdot/custom-http'
import type { AccessStore, createManualStore, PublisherConnection } from '@postdot/db'
import {
    listMastodonCustomEmoji,
    normalizeMastodonInstanceOrigin,
    searchMastodonAccounts,
} from '@postdot/mastodon'
import { listMisskeyCustomEmoji, normalizeMisskeySiteUrl } from '@postdot/misskey'
import { Type } from 'typebox'

import type { AuthenticatedElysia, PostdotAuthenticationMethod } from '../../plugins/auth'
import type { PublisherRuntime } from '../publishers/runtime'
import { canAccessProjectRole } from './authorization'
import { errorResponse } from './models'

/**
 * Composer reads that ask a channel's own connection about its server: the custom
 * emoji the instance accepts and the accounts a mention can complete. Every
 * outbound call runs through the fetcher the server wires with the outbound
 * network policy, never from the browser.
 */

/** Emoji lists run larger than the shared 64 KiB cap on big servers; still bounded. */
export const COMPOSER_MAX_RESPONSE_BYTES = 1_048_576

/** Custom emoji change rarely; a server re-reads at most this often per origin. */
export const COMPOSER_EMOJI_TTL_MS = 6 * 60 * 60 * 1_000

/** Bounded per-origin cache so a busy instance cannot grow memory without limit. */
export const COMPOSER_EMOJI_CACHE_ENTRIES = 128

const emojiProviders = ['mastodon', 'misskey', 'pixelfed'] as const
const mentionProviders = ['mastodon', 'pixelfed', 'bluesky'] as const

type EmojiProvider = (typeof emojiProviders)[number]
type MentionProvider = (typeof mentionProviders)[number]

const channelParams = Type.Object({
    projectId: Type.String({ minLength: 1 }),
    channelId: Type.String({ minLength: 1 }),
})

const composerEmojiSchema = Type.Object({
    provider: Type.Union(emojiProviders.map(provider => Type.Literal(provider))),
    instance: Type.String({ minLength: 1 }),
    emojis: Type.Array(
        Type.Object({
            shortcode: Type.String({ minLength: 1 }),
            imageUrl: Type.String({ minLength: 1 }),
            staticImageUrl: Type.String({ minLength: 1 }),
            category: Type.Union([Type.String(), Type.Null()]),
        })
    ),
})

const composerMentionsQuery = Type.Object({
    q: Type.String({ minLength: 2, maxLength: 100 }),
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 20 })),
})

const composerMentionsSchema = Type.Object({
    provider: Type.Union(mentionProviders.map(provider => Type.Literal(provider))),
    suggestions: Type.Array(
        Type.Object({
            id: Type.String({ minLength: 1 }),
            handle: Type.String({ minLength: 1 }),
            displayName: Type.String(),
            avatarUrl: Type.Union([Type.String(), Type.Null()]),
        })
    ),
})

interface ResolvedChannel {
    readonly provider: string
    readonly connection: PublisherConnection
}

export function registerChannelComposerRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    publisher: PublisherRuntime,
    options: {
        readonly access: AccessStore
        readonly channels: Pick<ReturnType<typeof createManualStore>, 'listChannels'>
        /** The outbound fetcher wired with the server network policy. */
        readonly composerFetcher?: CustomHttpFetcher
        readonly now?: () => number
    }
) {
    const now = options.now ?? Date.now
    const emojiCache = new Map<
        string,
        { readonly expiresAt: number; readonly emojis: readonly ComposerEmojiItem[] }
    >()

    async function resolveChannel(
        projectId: string,
        channelId: string,
        userId: string,
        authMethod: PostdotAuthenticationMethod
    ): Promise<ResolvedChannel | null> {
        if (
            !(await canAccessProjectRole({
                access: options.access,
                authMethod,
                minimumRole: 'viewer',
                projectId,
                userId,
            }))
        ) {
            return null
        }
        const channels = await options.channels.listChannels(projectId, userId)
        const channel = channels?.find(candidate => candidate.id === channelId)
        if (channel === undefined || channel.execution.kind !== 'built_in') return null
        const connections = await publisher.publisherStore.listPublisherConnections(
            projectId,
            userId
        )
        const connection = connections?.find(
            candidate =>
                candidate.channelId === channelId &&
                candidate.state === 'active' &&
                candidate.kind === channel.execution.contractId &&
                candidate.providerId === channel.execution.contractId
        )
        if (connection === undefined) return null
        return { provider: channel.execution.contractId, connection }
    }

    function connectionOrigin(connection: PublisherConnection): string | null {
        if (connection.endpointUrl === null) return null
        try {
            return connection.kind === 'misskey'
                ? normalizeMisskeySiteUrl(connection.endpointUrl)
                : normalizeMastodonInstanceOrigin(connection.endpointUrl)
        } catch {
            return null
        }
    }

    return app
        .get(
            '/api/projects/:projectId/channels/:channelId/composer/emoji',
            {
                auth: true,
                params: channelParams,
                response: {
                    200: composerEmojiSchema,
                    400: errorResponse,
                    401: errorResponse,
                    404: errorResponse,
                    502: errorResponse,
                },
                detail: {
                    operationId: 'listChannelComposerEmoji',
                    summary: "List the custom emoji a channel's server accepts in post text",
                    tags: ['Channels'],
                },
            },
            async ({ authMethod, params, status, user }) => {
                const resolved = await resolveChannel(
                    params.projectId,
                    params.channelId,
                    user.id,
                    authMethod
                )
                if (
                    resolved === null ||
                    !emojiProviders.includes(resolved.provider as EmojiProvider)
                ) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Channel not found' },
                    })
                }
                const provider = resolved.provider as EmojiProvider
                const origin = connectionOrigin(resolved.connection)
                if (origin === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Channel not found' },
                    })
                }
                const cacheKey = `${provider}:${origin}`
                const cached = emojiCache.get(cacheKey)
                if (cached !== undefined && cached.expiresAt > now()) {
                    return {
                        provider,
                        instance: new URL(origin).host,
                        emojis: cached.emojis,
                    }
                }

                const fetcher = options.composerFetcher ?? globalThis.fetch
                let emojis: readonly ComposerEmojiItem[]
                if (provider === 'misskey') {
                    const result = await listMisskeyCustomEmoji({
                        siteUrl: origin,
                        fetcher,
                    })
                    if (result.kind !== 'success') {
                        return status(502, {
                            error: {
                                code: 'provider_unavailable',
                                message: 'The server emoji list could not be read',
                            },
                        })
                    }
                    emojis = result.emojis.map(emoji => ({
                        shortcode: emoji.name,
                        imageUrl: emoji.imageUrl,
                        staticImageUrl: emoji.imageUrl,
                        category: emoji.category,
                    }))
                } else {
                    const secrets =
                        await publisher.credentialStore.resolvePublisherCredentialSecrets(
                            params.projectId,
                            resolved.connection.credentialId
                        )
                    const result = await listMastodonCustomEmoji({
                        baseUrl: origin,
                        ...(secrets === null ? {} : { accessToken: secrets.accessToken }),
                        fetcher,
                    })
                    if (result.kind !== 'success') {
                        return status(502, {
                            error: {
                                code: 'provider_unavailable',
                                message: 'The server emoji list could not be read',
                            },
                        })
                    }
                    emojis = result.emojis.map(emoji => ({
                        shortcode: emoji.shortcode,
                        imageUrl: emoji.imageUrl,
                        staticImageUrl: emoji.staticImageUrl,
                        category: emoji.category,
                    }))
                }

                if (emojiCache.size >= COMPOSER_EMOJI_CACHE_ENTRIES) {
                    const oldest = emojiCache.keys().next().value
                    if (oldest !== undefined) emojiCache.delete(oldest)
                }
                emojiCache.set(cacheKey, { expiresAt: now() + COMPOSER_EMOJI_TTL_MS, emojis })
                return { provider, instance: new URL(origin).host, emojis }
            }
        )
        .get(
            '/api/projects/:projectId/channels/:channelId/composer/mentions',
            {
                auth: true,
                params: channelParams,
                query: composerMentionsQuery,
                response: {
                    200: composerMentionsSchema,
                    400: errorResponse,
                    401: errorResponse,
                    404: errorResponse,
                    422: errorResponse,
                    502: errorResponse,
                },
                detail: {
                    operationId: 'listChannelComposerMentions',
                    summary: "Suggest accounts a mention can complete on a channel's server",
                    tags: ['Channels'],
                },
            },
            async ({ authMethod, params, query, status, user }) => {
                const resolved = await resolveChannel(
                    params.projectId,
                    params.channelId,
                    user.id,
                    authMethod
                )
                if (
                    resolved === null ||
                    !mentionProviders.includes(resolved.provider as MentionProvider)
                ) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Channel not found' },
                    })
                }
                const provider = resolved.provider as MentionProvider
                const fetcher = options.composerFetcher ?? globalThis.fetch
                if (provider === 'bluesky') {
                    const result = await searchBlueskyActorsTypeahead({
                        query: query.q,
                        ...(query.limit === undefined ? {} : { limit: query.limit }),
                        fetcher,
                    })
                    if (result.kind !== 'success') {
                        return status(502, {
                            error: {
                                code: 'provider_unavailable',
                                message: 'The account search could not be read',
                            },
                        })
                    }
                    return {
                        provider,
                        suggestions: result.actors.map(actor => ({
                            id: actor.did,
                            handle: actor.handle,
                            displayName: actor.displayName,
                            avatarUrl: actor.avatarUrl,
                        })),
                    }
                }
                const origin = connectionOrigin(resolved.connection)
                const secrets = await publisher.credentialStore.resolvePublisherCredentialSecrets(
                    params.projectId,
                    resolved.connection.credentialId
                )
                if (origin === null || secrets === null) {
                    return status(422, {
                        error: {
                            code: 'not_connected',
                            message: 'The channel connection cannot search accounts',
                        },
                    })
                }
                const result = await searchMastodonAccounts({
                    baseUrl: origin,
                    accessToken: secrets.accessToken,
                    query: query.q,
                    ...(query.limit === undefined ? {} : { limit: query.limit }),
                    fetcher,
                })
                if (result.kind !== 'success') {
                    return status(502, {
                        error: {
                            code: 'provider_unavailable',
                            message: 'The account search could not be read',
                        },
                    })
                }
                return {
                    provider,
                    suggestions: result.accounts.map(account => ({
                        id: account.id,
                        handle: account.acct,
                        displayName: account.displayName,
                        avatarUrl: account.avatarUrl,
                    })),
                }
            }
        )
}

interface ComposerEmojiItem {
    readonly shortcode: string
    readonly imageUrl: string
    readonly staticImageUrl: string
    readonly category: string | null
}

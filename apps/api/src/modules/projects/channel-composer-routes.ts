import type { CustomHttpFetcher } from '@postdot/custom-http'
import type { AccessStore, createManualStore, PublisherConnection } from '@postdot/db'
import { Type } from 'typebox'

import type { AuthenticatedElysia, PostdotAuthenticationMethod } from '../../plugins/auth'
import type {
    ComposerConnectionTarget,
    ComposerEmojiItem,
    ComposerReadContext,
} from '../../providers/composer-contract'
import { composerReads } from '../../providers/registry'
import type { PublisherRuntime } from '../publishers/runtime'
import { canAccessProjectRole } from './authorization'
import { errorResponse } from './models'

/**
 * Composer reads that ask a channel's own connection about its server: the custom
 * emoji the server accepts and the accounts a mention can complete. Every outbound
 * call runs through the fetcher the server wires with the outbound network policy,
 * never from the browser. Which servers can answer what stays with the provider
 * modules behind the neutral registry lookup, so this file names no provider.
 */

/** Emoji lists run larger than the shared 64 KiB cap on big servers; still bounded. */
export const COMPOSER_MAX_RESPONSE_BYTES = 1_048_576

/** Custom emoji change rarely; a server re-reads at most this often per origin. */
export const COMPOSER_EMOJI_TTL_MS = 6 * 60 * 60 * 1_000

/** Bounded per-origin cache so a busy server cannot grow memory without limit. */
export const COMPOSER_EMOJI_CACHE_ENTRIES = 128

const channelParams = Type.Object({
    projectId: Type.String({ minLength: 1 }),
    channelId: Type.String({ minLength: 1 }),
})

const composerEmojiSchema = Type.Object({
    provider: Type.String({ minLength: 1 }),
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
    provider: Type.String({ minLength: 1 }),
    suggestions: Type.Array(
        Type.Object({
            id: Type.String({ minLength: 1 }),
            handle: Type.String({ minLength: 1 }),
            displayName: Type.String(),
            avatarUrl: Type.Union([Type.String(), Type.Null()]),
        })
    ),
})

const channelNotFoundResponse = () =>
    ({
        error: { code: 'not_found', message: 'Channel not found' },
    }) as const

const emojiUnavailableResponse = () =>
    ({
        error: {
            code: 'provider_unavailable',
            message: 'The server emoji list could not be read',
        },
    }) as const

const mentionUnavailableResponse = () =>
    ({
        error: {
            code: 'provider_unavailable',
            message: 'The account search could not be read',
        },
    }) as const

const mentionNotConnectedResponse = () =>
    ({
        error: {
            code: 'not_connected',
            message: 'The channel connection cannot search accounts',
        },
    }) as const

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
        { readonly expiresAt: number; readonly emojis: ComposerEmojiItem[] }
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
        if (channel === undefined) return null
        const execution = channel.execution
        if (execution.kind !== 'built_in') return null
        const connections = await publisher.publisherStore.listPublisherConnections(
            projectId,
            userId
        )
        const connection = connections?.find(
            candidate =>
                candidate.channelId === channelId &&
                candidate.state === 'active' &&
                candidate.kind === execution.contractId &&
                candidate.providerId === execution.contractId
        )
        if (connection === undefined) return null
        return { provider: execution.contractId, connection }
    }

    function readContext(): ComposerReadContext {
        return {
            publisher,
            fetcher: options.composerFetcher ?? globalThis.fetch,
        }
    }

    function connectionTarget(
        projectId: string,
        connection: PublisherConnection
    ): ComposerConnectionTarget {
        return {
            projectId,
            credentialId: connection.credentialId,
            endpointUrl: connection.endpointUrl,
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
                    403: errorResponse,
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
                const emoji =
                    resolved === null ? undefined : composerReads(resolved.provider)?.emoji
                if (resolved === null || emoji === undefined) {
                    return status(404, channelNotFoundResponse())
                }
                const target = connectionTarget(params.projectId, resolved.connection)
                const origin = emoji.origin(target.endpointUrl)
                if (origin === null) {
                    return status(404, channelNotFoundResponse())
                }
                const cacheKey = `${resolved.provider}:${origin}`
                const cached = emojiCache.get(cacheKey)
                if (cached !== undefined && cached.expiresAt > now()) {
                    return {
                        provider: resolved.provider,
                        instance: new URL(origin).host,
                        emojis: cached.emojis,
                    }
                }
                const emojis = await emoji.list(target, readContext(), origin)
                if (emojis === null) {
                    return status(502, emojiUnavailableResponse())
                }
                if (emojiCache.size >= COMPOSER_EMOJI_CACHE_ENTRIES) {
                    const oldest = emojiCache.keys().next().value
                    if (oldest !== undefined) emojiCache.delete(oldest)
                }
                emojiCache.set(cacheKey, { expiresAt: now() + COMPOSER_EMOJI_TTL_MS, emojis })
                return {
                    provider: resolved.provider,
                    instance: new URL(origin).host,
                    emojis,
                }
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
                    403: errorResponse,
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
                const mentions =
                    resolved === null ? undefined : composerReads(resolved.provider)?.mentions
                if (resolved === null || mentions === undefined) {
                    return status(404, channelNotFoundResponse())
                }
                const result = await mentions.search(
                    connectionTarget(params.projectId, resolved.connection),
                    readContext(),
                    { q: query.q, limit: query.limit }
                )
                if (result.kind === 'not_connected') {
                    return status(422, mentionNotConnectedResponse())
                }
                if (result.kind === 'unavailable') {
                    return status(502, mentionUnavailableResponse())
                }
                return { provider: resolved.provider, suggestions: result.suggestions }
            }
        )
}

import type { AccessStore, FeedStore, ProjectFeed } from '@postdot/db'
import { Type } from 'typebox'

import { errorResponse } from '../projects/models'
import type { AuthenticatedElysia } from '../projects/types'

/**
 * Feed configuration and the items a feed produced.
 *
 * Reading needs any project role; adding, pausing or removing a feed needs the
 * editor role, because a feed spends outbound requests under the project's name.
 * The installation switch stays with an installation administrator: feeds reach
 * the network, and an installation must be able to turn that off everywhere.
 */

const id = Type.String({ minLength: 1, maxLength: 100, pattern: '^[A-Za-z0-9_-]+$' })
const feedUrl = Type.String({
    minLength: 1,
    maxLength: 2_000,
    pattern: '^https?://',
})
const nullableText = Type.Union([Type.String(), Type.Null()])

const feedSchema = Type.Object({
    id,
    url: feedUrl,
    title: nullableText,
    channelSetId: nullableText,
    enabled: Type.Boolean(),
    lastPolledAt: Type.Union([Type.Integer(), Type.Null()]),
    nextPollAt: Type.Union([Type.Integer(), Type.Null()]),
    consecutiveFailures: Type.Integer(),
    lastError: nullableText,
    createdAt: Type.Integer(),
    updatedAt: Type.Integer(),
})

const itemSchema = Type.Object({
    id,
    feedId: id,
    title: Type.String(),
    link: Type.String(),
    summary: nullableText,
    publishedAt: Type.Union([Type.Integer(), Type.Null()]),
    seenAt: Type.Integer(),
    postId: nullableText,
})

const errors = {
    400: errorResponse,
    401: errorResponse,
    403: errorResponse,
    404: errorResponse,
    409: errorResponse,
}

function presentFeed(feed: ProjectFeed) {
    return {
        id: feed.id,
        url: feed.url,
        title: feed.title,
        channelSetId: feed.channelSetId,
        enabled: feed.enabled,
        lastPolledAt: feed.lastPolledAt,
        nextPollAt: feed.nextPollAt,
        consecutiveFailures: feed.consecutiveFailures,
        lastError: feed.lastError,
        createdAt: feed.createdAt,
        updatedAt: feed.updatedAt,
    }
}

export interface FeedRouteOptions {
    readonly store: FeedStore
    readonly access: AccessStore
    readonly now?: () => number
}

export function registerFeedRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    options: FeedRouteOptions
) {
    const now = options.now ?? Date.now
    return app
        .get(
            '/api/projects/:projectId/feeds',
            {
                auth: true,
                params: Type.Object({ projectId: id }),
                response: {
                    200: Type.Object({
                        feeds: Type.Array(feedSchema),
                        enabled: Type.Boolean(),
                        canManage: Type.Boolean(),
                    }),
                    ...errors,
                },
                detail: {
                    operationId: 'listProjectFeeds',
                    summary: 'List the RSS and Atom feeds of a project',
                    description:
                        'Each feed carries its own switch and the backoff state of its last failure. enabled is the project switch: the installation switch and this one must both be on before any feed is polled.',
                    tags: ['Projects'],
                },
            },
            async ({ user, params, status }) => {
                if (!(await options.access.canAccessProject(params.projectId, user.id, 'viewer')))
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                const [feeds, settings] = await Promise.all([
                    options.store.list(params.projectId),
                    options.store.readProject(params.projectId),
                ])
                return {
                    feeds: feeds.map(feed => presentFeed(feed)),
                    enabled: settings.enabled,
                    canManage: await options.access.canAccessProject(
                        params.projectId,
                        user.id,
                        'editor'
                    ),
                }
            }
        )
        .post(
            '/api/projects/:projectId/feeds',
            {
                auth: true,
                params: Type.Object({ projectId: id }),
                body: Type.Object({
                    url: feedUrl,
                    title: Type.Optional(
                        Type.Union([Type.String({ maxLength: 300 }), Type.Null()])
                    ),
                    channelSetId: Type.Optional(Type.Union([id, Type.Null()])),
                }),
                response: { 201: feedSchema, ...errors },
                detail: {
                    operationId: 'createProjectFeed',
                    summary: 'Add an RSS or Atom feed to a project',
                    description:
                        'The URL is fetched server-side through the egress policy and never followed across a redirect. New items become draft posts; nothing is scheduled or published.',
                    tags: ['Projects'],
                },
            },
            async ({ user, params, body, status }) => {
                if (!(await options.access.canAccessProject(params.projectId, user.id, 'editor')))
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                let parsed: URL
                try {
                    parsed = new URL(body.url)
                } catch {
                    return status(400, {
                        error: { code: 'invalid_url', message: 'The feed URL is not a URL' },
                    })
                }
                if (parsed.username !== '' || parsed.password !== '') {
                    return status(400, {
                        error: {
                            code: 'invalid_url',
                            message: 'A feed URL cannot carry credentials',
                        },
                    })
                }
                const actorId = await options.store.actorForUser(params.projectId, user.id)
                if (actorId === null)
                    return status(403, {
                        error: {
                            code: 'forbidden',
                            message: 'The project has no actor for this member',
                        },
                    })
                const existing = await options.store.list(params.projectId)
                if (existing.some(feed => feed.url === parsed.toString())) {
                    return status(409, {
                        error: { code: 'duplicate_url', message: 'That feed is already added' },
                    })
                }
                const feed = await options.store.create({
                    id: crypto.randomUUID(),
                    projectId: params.projectId,
                    url: parsed.toString(),
                    title: body.title ?? null,
                    channelSetId: body.channelSetId ?? null,
                    createdByActorId: actorId,
                    at: now(),
                })
                return status(201, presentFeed(feed))
            }
        )
        .patch(
            '/api/projects/:projectId/feeds/:feedId',
            {
                auth: true,
                params: Type.Object({ projectId: id, feedId: id }),
                body: Type.Object({
                    title: Type.Optional(
                        Type.Union([Type.String({ maxLength: 300 }), Type.Null()])
                    ),
                    channelSetId: Type.Optional(Type.Union([id, Type.Null()])),
                    enabled: Type.Optional(Type.Boolean()),
                }),
                response: { 200: feedSchema, ...errors },
                detail: {
                    operationId: 'updateProjectFeed',
                    summary: 'Pause a feed, resume it, or change its title and channel set',
                    tags: ['Projects'],
                },
            },
            async ({ user, params, body, status }) => {
                if (!(await options.access.canAccessProject(params.projectId, user.id, 'editor')))
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                const updated = await options.store.update({
                    projectId: params.projectId,
                    feedId: params.feedId,
                    title: body.title,
                    channelSetId: body.channelSetId,
                    enabled: body.enabled,
                    at: now(),
                })
                if (updated === null)
                    return status(404, { error: { code: 'not_found', message: 'Feed not found' } })
                return presentFeed(updated)
            }
        )
        .delete(
            '/api/projects/:projectId/feeds/:feedId',
            {
                auth: true,
                params: Type.Object({ projectId: id, feedId: id }),
                response: {
                    200: Type.Object({ deleted: Type.Literal(true) }),
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                },
                detail: {
                    operationId: 'deleteProjectFeed',
                    summary: 'Remove a feed and stop polling it',
                    tags: ['Projects'],
                },
            },
            async ({ user, params, status }) => {
                if (!(await options.access.canAccessProject(params.projectId, user.id, 'editor')))
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                const removed = await options.store.remove(params.projectId, params.feedId)
                if (!removed)
                    return status(404, { error: { code: 'not_found', message: 'Feed not found' } })
                return { deleted: true as const }
            }
        )
        .get(
            '/api/projects/:projectId/feeds/items',
            {
                auth: true,
                params: Type.Object({ projectId: id }),
                query: Type.Object({
                    feedId: Type.Optional(id),
                    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
                }),
                response: {
                    200: Type.Object({ items: Type.Array(itemSchema) }),
                    ...errors,
                },
                detail: {
                    operationId: 'listProjectFeedItems',
                    summary: 'Read what the feeds of a project brought in, newest first',
                    description:
                        'postId is the draft the item produced. An item without one arrived while its feed was paused from drafting or failed before the draft landed; the assistant reads the same rows.',
                    tags: ['Projects'],
                },
            },
            async ({ user, params, query, status }) => {
                if (!(await options.access.canAccessProject(params.projectId, user.id, 'viewer')))
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                const items = await options.store.listItems({
                    projectId: params.projectId,
                    ...(query.feedId === undefined ? {} : { feedId: query.feedId }),
                    limit: query.limit ?? 20,
                })
                return {
                    items: items.map(item => ({
                        id: item.id,
                        feedId: item.feedId,
                        title: item.title,
                        link: item.link,
                        summary: item.summary,
                        publishedAt: item.publishedAt,
                        seenAt: item.seenAt,
                        postId: item.postId,
                    })),
                }
            }
        )
        .put(
            '/api/projects/:projectId/feeds/settings',
            {
                auth: true,
                params: Type.Object({ projectId: id }),
                body: Type.Object({ enabled: Type.Boolean() }),
                response: {
                    200: Type.Object({ enabled: Type.Boolean(), updatedAt: Type.Integer() }),
                    ...errors,
                },
                detail: {
                    operationId: 'saveProjectFeedSettings',
                    summary: 'Turn feed polling on or off for one project',
                    tags: ['Projects'],
                },
            },
            async ({ user, params, body, status }) => {
                if (!(await options.access.canAccessProject(params.projectId, user.id, 'editor')))
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                const settings = await options.store.writeProject(
                    params.projectId,
                    body.enabled,
                    now()
                )
                return { enabled: settings.enabled, updatedAt: settings.updatedAt }
            }
        )
        .get(
            '/api/settings/feeds',
            {
                auth: true,
                response: {
                    200: Type.Object({ enabled: Type.Boolean(), updatedAt: Type.Integer() }),
                    401: errorResponse,
                    403: errorResponse,
                },
                detail: {
                    operationId: 'getFeedSettings',
                    summary: 'Read the installation feed switch',
                    description:
                        'Off by default. While it is off no feed is polled anywhere, whatever a project decided. Installation administrators only.',
                    tags: ['Configuration'],
                },
            },
            async ({ user, status }) => {
                if (!(await options.access.isInstanceAdmin(user.id)))
                    return status(403, {
                        error: {
                            code: 'forbidden',
                            message: 'An installation administrator role is required',
                        },
                    })
                const settings = await options.store.readSettings()
                return { enabled: settings.enabled, updatedAt: settings.updatedAt }
            }
        )
        .put(
            '/api/settings/feeds',
            {
                auth: true,
                body: Type.Object({ enabled: Type.Boolean() }),
                response: {
                    200: Type.Object({ enabled: Type.Boolean(), updatedAt: Type.Integer() }),
                    401: errorResponse,
                    403: errorResponse,
                },
                detail: {
                    operationId: 'saveFeedSettings',
                    summary: 'Turn feed polling on or off for the installation',
                    description:
                        'Installation administrators only. Turning it off stops every project feed; stored items and their drafts stay.',
                    tags: ['Configuration'],
                },
            },
            async ({ user, body, status }) => {
                if (!(await options.access.isInstanceAdmin(user.id)))
                    return status(403, {
                        error: {
                            code: 'forbidden',
                            message: 'An installation administrator role is required',
                        },
                    })
                const settings = await options.store.writeSettings(body.enabled, now())
                return { enabled: settings.enabled, updatedAt: settings.updatedAt }
            }
        )
}

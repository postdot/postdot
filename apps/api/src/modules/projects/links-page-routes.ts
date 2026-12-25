import {
    linksPageAccents,
    linksPageAppearances,
    linksPageLimits,
    linksPagePostCounts,
    type LinksPageAccent,
} from '@postdot/core'
import { Type } from 'typebox'

import { acceptLanguageTags, reviewPageLocale } from '../review/copy'
import { LinksPageError, type LinksPageService } from './links-page'
import { errorResponse } from './models'
import { reviewLinkAddress } from './publication-review-link-routes'
import type { AuthenticatedElysia } from './types'

const id = Type.String({ minLength: 1, maxLength: 100, pattern: '^[A-Za-z0-9_-]+$' })
const nullableText = Type.Union([Type.String(), Type.Null()])
const nullableTime = Type.Union([Type.Integer(), Type.Null()])
const accents = Object.keys(linksPageAccents) as LinksPageAccent[]
// Room for what the rules of the page refuse with a sentence of their own.
const text = (limit: number) => Type.String({ maxLength: limit * 4 })

const contentFields = {
    /** Empty follows the name of the project. */
    title: text(linksPageLimits.title),
    description: text(linksPageLimits.description),
    channelIds: Type.Array(id, { maxItems: linksPageLimits.channels }),
    postCount: Type.Enum([...linksPagePostCounts]),
    hiddenPostIds: Type.Array(id, { maxItems: linksPageLimits.hiddenPosts }),
    pinnedPostId: Type.Union([id, Type.Null()]),
    appearance: Type.Enum([...linksPageAppearances]),
    accent: Type.Enum(accents),
    showCredit: Type.Boolean(),
    allowIndexing: Type.Boolean(),
}
const linkFields = {
    label: text(linksPageLimits.label),
    url: text(linksPageLimits.url),
}
const contentSchema = Type.Object({
    ...contentFields,
    links: Type.Array(Type.Object({ id, ...linkFields, featured: Type.Boolean() })),
})
const contentInput = Type.Partial(
    Type.Object({
        ...contentFields,
        links: Type.Array(
            Type.Object({
                id: Type.Optional(id),
                ...linkFields,
                featured: Type.Optional(Type.Boolean()),
            }),
            { maxItems: linksPageLimits.links * 2 }
        ),
    })
)
const pageSchema = Type.Object({
    page: Type.Object({
        projectId: id,
        name: nullableText,
        /** Its whole address, whether or not it is on. */
        url: nullableText,
        enabled: Type.Boolean(),
        publishedAt: nullableTime,
        content: contentSchema,
        revision: Type.Integer({ minimum: 0 }),
        updatedBy: nullableText,
        updatedByName: nullableText,
        updatedAt: nullableTime,
    }),
    /** A name to begin from, or empty when the project's gives none. */
    suggestedName: Type.String(),
    canEdit: Type.Boolean(),
    canPublish: Type.Boolean(),
})

const errors = {
    400: errorResponse,
    401: errorResponse,
    403: errorResponse,
    404: errorResponse,
    409: errorResponse,
}
const responseError = (error: LinksPageError) => ({
    error: { code: error.code, message: error.message },
})
const path = '/api/projects/:projectId/links-page'
const params = Type.Object({ projectId: id })

export function registerLinksPageRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    service: LinksPageService,
    options: { readonly publicOrigin?: string } = {}
) {
    const answer = ({ page, ...others }: Awaited<ReturnType<LinksPageService['get']>>) => ({
        ...others,
        page: {
            ...page,
            url:
                page.name === null
                    ? null
                    : reviewLinkAddress(`/l/${page.name}`, options.publicOrigin),
            content: {
                ...page.content,
                links: [...page.content.links],
                channelIds: [...page.content.channelIds],
                hiddenPostIds: [...page.content.hiddenPostIds],
            },
        },
    })
    return app
        .get(
            path,
            {
                auth: true,
                params,
                response: { 200: pageSchema, ...errors },
                detail: {
                    operationId: 'getLinksPage',
                    summary: 'Read the public page of links of a project',
                    description:
                        'One page per project, at /l/{name}: who it is, its links, and its latest public posts. Revision 0 means nothing was saved yet.',
                    tags: ['Projects'],
                },
            },
            async ({ user, params: { projectId }, status }) => {
                try {
                    return answer(await service.get(user.id, projectId))
                } catch (error) {
                    if (!(error instanceof LinksPageError)) throw error
                    return status(error.status, responseError(error))
                }
            }
        )
        .put(
            path,
            {
                auth: true,
                params,
                body: Type.Object({
                    revision: Type.Integer({ minimum: 0 }),
                    name: Type.Optional(Type.String({ maxLength: 200 })),
                    enabled: Type.Optional(Type.Boolean()),
                    content: Type.Optional(contentInput),
                }),
                response: { 200: pageSchema, ...errors },
                detail: {
                    operationId: 'saveLinksPage',
                    summary: 'Change the public page of links of a project',
                    description:
                        'Send the revision last read and only what changes; links are replaced as a whole. Editors change the content. Turning the page on or off and changing its name take a project owner. A former name leads to the page for ninety days.',
                    tags: ['Projects'],
                },
            },
            async ({ user, params: { projectId }, body, status }) => {
                try {
                    return answer(await service.save(user.id, projectId, body))
                } catch (error) {
                    if (!(error instanceof LinksPageError)) throw error
                    return status(error.status, responseError(error))
                }
            }
        )
        .get(
            `${path}/channels`,
            {
                auth: true,
                params,
                response: {
                    200: Type.Object({
                        channels: Type.Array(
                            Type.Object({
                                id,
                                name: Type.String(),
                                network: nullableText,
                                profileUrl: nullableText,
                                /** Null when its public posts can be on the page. */
                                problem: Type.Union([
                                    Type.Literal('closed_network'),
                                    Type.Literal('archived'),
                                    Type.Null(),
                                ]),
                            })
                        ),
                    }),
                    ...errors,
                },
                detail: {
                    operationId: 'listLinksPageChannels',
                    summary: 'List the channels that can feed the page of links',
                    description:
                        'A problem says why the posts of a channel cannot be on the page. Even on an open channel, a post that is not public never appears.',
                    tags: ['Projects'],
                },
            },
            async ({ user, params: { projectId }, status }) => {
                try {
                    return { channels: await service.channels(user.id, projectId) }
                } catch (error) {
                    if (!(error instanceof LinksPageError)) throw error
                    return status(error.status, responseError(error))
                }
            }
        )
        .post(
            `${path}/preview`,
            {
                auth: true,
                params,
                body: Type.Object({
                    content: contentInput,
                    /** For the few fixed words. The browser's language when absent. */
                    language: Type.Optional(Type.String({ maxLength: 20 })),
                }),
                response: {
                    200: Type.Object({
                        html: Type.String(),
                        posts: Type.Array(
                            Type.Object({
                                id,
                                label: Type.String(),
                                publishedAt: Type.Integer(),
                                networks: Type.Array(nullableText),
                                hidden: Type.Boolean(),
                                pinned: Type.Boolean(),
                            })
                        ),
                    }),
                    ...errors,
                },
                detail: {
                    operationId: 'previewLinksPage',
                    summary: 'See the page of links with changes that are not saved',
                    description:
                        'Returns the document visitors would get, and the posts that can be hidden or held at its top. Nothing is saved.',
                    tags: ['Projects'],
                },
            },
            async ({ user, params: { projectId }, body, request, status }) => {
                try {
                    const locale = reviewPageLocale(
                        body.language === undefined
                            ? acceptLanguageTags(request.headers.get('accept-language'))
                            : [body.language]
                    )
                    return await service.preview(user.id, projectId, body.content, locale)
                } catch (error) {
                    if (!(error instanceof LinksPageError)) throw error
                    return status(error.status, responseError(error))
                }
            }
        )
}

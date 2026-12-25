import type {
    Channel,
    Project,
    PublicationApprovalRequest,
    PublicationEditorState,
    PublicationSummary,
} from '@postdot/client'
import {
    emptyLinksPage,
    type LinksPage,
    type LinksPageContent,
    type LinksPageLink,
} from '@postdot/core'

import { getZonedDateTimeParts, parseDateTimeLocal } from './date-time'

/**
 * Deterministic showcase mode, enabled only when the build sets
 * `EXPO_PUBLIC_SHOWCASE=1`. It boots an authenticated session against a
 * local fetcher (\`createShowcaseFetcher\`) so every screen can be checked
 * on an emulator with no server. Production builds never set the flag and
 * never reach this code path.
 */
export const SHOWCASE_ENABLED = process.env.EXPO_PUBLIC_SHOWCASE === '1'

export const showcaseServerUrl = 'https://showcase.postdot.local'

/** The fixture project's zone: fixture clock times are wall times here. */
export const showcaseTimeZone = 'Europe/Lisbon'
export const showcaseUserLabel = 'Showcase'

export interface ShowcaseData {
    readonly project: Project
    readonly channels: readonly Channel[]
    readonly publications: readonly PublicationSummary[]
    readonly approvalRequests: readonly PublicationApprovalRequest[]
}

/** Milliseconds at `hour`:00 `dayOffset` days after the anchor day. */
function atHour(anchor: number, dayOffset: number, hour: number, minute = 0): number {
    // Fixture times are wall-clock times in the project zone, so a fixture
    // "today" post lands on the project's today on a device in any zone.
    const pad = (part: number) => String(part).padStart(2, '0')
    const civil = getZonedDateTimeParts(anchor, showcaseTimeZone)
    const day = new Date(Date.UTC(civil.year, civil.month - 1, civil.day + dayOffset))
    const key = `${day.getUTCFullYear()}-${pad(day.getUTCMonth() + 1)}-${pad(day.getUTCDate())}`
    const parsed = parseDateTimeLocal(`${key}T${pad(hour)}:${pad(minute)}`, showcaseTimeZone)
    return typeof parsed === 'number' ? parsed : anchor
}

function publication(
    overrides: Partial<PublicationSummary> & Pick<PublicationSummary, 'id' | 'channelId'>
): PublicationSummary {
    const base: PublicationSummary = {
        id: overrides.id,
        postId: `post-${overrides.id}`,
        channelId: overrides.channelId,
        channelName: '',
        channelProfileId: 'manual-message',
        state: 'scheduled',
        scheduledAt: null,
        publishedAt: null,
        deliveryMode: 'automatic',
        reviewState: 'compatible',
        postTitle: null,
        sourceExcerpt: null,
        draftReviewState: 'compatible',
        draftRevision: 1,
        errorMessage: null,
        mediaCount: 0,
        mediaAssetIds: [],
        externalUrl: null,
        tagIds: [],
        unresolvedCommentCount: 0,
        assigneeUserId: null,
        clientReview: null,
    }
    return { ...base, ...overrides }
}

/**
 * Rich, realistic fixtures anchored to `now` so today, tomorrow and later
 * always land where the queue and calendar expect them. The same builder
 * backs the tests, which pass a fixed anchor.
 */
export function buildShowcaseData(now: number = Date.now()): ShowcaseData {
    const project: Project = {
        id: 'showcase-project',
        name: 'Northwind Studio',
        timeZone: showcaseTimeZone,
        workspaceId: null,
    }

    const channels: readonly Channel[] = [
        {
            id: 'ch-bluesky',
            name: '@northwind.builds',
            state: 'active',
            profileId: 'bluesky',
            defaultDeliveryMode: 'automatic',
        },
        {
            id: 'ch-mastodon',
            name: 'Northwind Studio',
            state: 'active',
            profileId: 'mastodon',
            defaultDeliveryMode: 'automatic',
        },
        {
            id: 'ch-linkedin',
            name: 'Northwind Studio',
            state: 'active',
            profileId: 'linkedin',
            defaultDeliveryMode: 'automatic',
        },
        {
            id: 'ch-instagram',
            name: '@northwind.studio',
            state: 'active',
            profileId: 'instagram',
            defaultDeliveryMode: 'automatic',
        },
        {
            id: 'ch-tiktok',
            name: '@northwindstudio',
            state: 'active',
            profileId: 'tiktok',
            defaultDeliveryMode: 'automatic',
        },
        {
            id: 'ch-medium',
            name: 'Northwind Studio',
            state: 'active',
            profileId: 'medium',
            defaultDeliveryMode: 'automatic',
        },
    ]
    const channelById = new Map(channels.map(channel => [channel.id, channel]))
    const named = (
        overrides: Partial<PublicationSummary> & Pick<PublicationSummary, 'id' | 'channelId'>
    ): PublicationSummary => {
        const channel = channelById.get(overrides.channelId)!
        return publication({
            channelName: channel.name,
            channelProfileId: channel.profileId,
            ...overrides,
        })
    }

    const publications: readonly PublicationSummary[] = [
        // Today
        named({
            id: 'pub-today-1',
            channelId: 'ch-bluesky',
            state: 'scheduled',
            scheduledAt: atHour(now, 0, 9, 30),
            postTitle: 'Shipping the autumn release',
            sourceExcerpt:
                'The autumn release is live: faster drafts, a calmer queue, and calendar import.',
        }),
        named({
            id: 'pub-today-2',
            channelId: 'ch-linkedin',
            state: 'scheduled',
            scheduledAt: atHour(now, 0, 14),
            postTitle: 'What we learned from 40 studio launches',
            sourceExcerpt:
                'Forty launches in, the pattern is boring in the best way: ship small, write early.',
        }),
        // Tomorrow
        named({
            id: 'pub-tomorrow-1',
            channelId: 'ch-mastodon',
            state: 'scheduled',
            scheduledAt: atHour(now, 1, 10),
            postTitle: 'Design systems are maintenance budgets',
            sourceExcerpt:
                'A design system is not a component library. It is the budget you keep for taste.',
        }),
        named({
            id: 'pub-tomorrow-2',
            channelId: 'ch-instagram',
            state: 'scheduled',
            scheduledAt: atHour(now, 1, 17, 30),
            deliveryMode: 'manual',
            postTitle: 'Inside the Lisbon studio',
            sourceExcerpt: 'Morning light, paper sketches, and the wall of failed drafts.',
            mediaCount: 3,
            mediaAssetIds: ['media-studio-1', 'media-studio-2', 'media-studio-3'],
        }),
        // Later this week
        named({
            id: 'pub-later-1',
            channelId: 'ch-tiktok',
            state: 'scheduled',
            scheduledAt: atHour(now, 3, 12),
            postTitle: 'Sixty seconds on release notes',
            sourceExcerpt: 'Release notes nobody reads, rewritten as a sixty second story.',
            mediaCount: 1,
            mediaAssetIds: ['media-notes-1'],
        }),
        named({
            id: 'pub-later-2',
            channelId: 'ch-medium',
            state: 'scheduled',
            scheduledAt: atHour(now, 5, 9),
            postTitle: 'The quiet craft of a publishing queue',
            sourceExcerpt:
                'A queue is a promise you make to your future self. Here is how we keep it.',
        }),
        named({
            id: 'pub-later-3',
            channelId: 'ch-bluesky',
            state: 'scheduled',
            scheduledAt: atHour(now, 6, 9),
            postTitle: 'Community hour: your questions on drafting',
            sourceExcerpt: 'Ask us anything about drafts, threads, and scheduled work.',
        }),
        // Drafts
        named({
            id: 'pub-draft-1',
            channelId: 'ch-mastodon',
            state: 'draft',
            postTitle: 'Draft: federation notes',
            sourceExcerpt: 'Notes on following people across instances without losing the thread.',
        }),
        named({
            id: 'pub-draft-2',
            channelId: 'ch-linkedin',
            state: 'draft',
            draftReviewState: 'review_required',
            postTitle: 'Draft: hiring post, needs review',
            sourceExcerpt: 'We are hiring a support engineer who writes clearly.',
        }),
        // Published and failed, so every queue group has content
        named({
            id: 'pub-published-1',
            channelId: 'ch-bluesky',
            state: 'published',
            scheduledAt: atHour(now, -1, 9, 30),
            publishedAt: atHour(now, -1, 9, 31),
            externalUrl: 'https://bsky.app/profile/northwind.builds/post/showcase1',
            postTitle: 'Yesterday: the winter roadmap',
            sourceExcerpt: 'Roadmaps are hypotheses with dates on them.',
        }),
        named({
            id: 'pub-failed-1',
            channelId: 'ch-instagram',
            state: 'failed',
            scheduledAt: atHour(now, 0, 8),
            errorMessage: 'The provider rejected the media file.',
            postTitle: 'Studio wall, second attempt',
            sourceExcerpt: 'Morning light, paper sketches, and the wall of failed drafts.',
            mediaCount: 1,
            mediaAssetIds: ['media-studio-1'],
        }),
    ]

    // Bulk rows so queue and calendar scroll can be measured and eyeballed
    // on a long list: roughly five weeks of scheduled work across every
    // channel, with a deterministic spread of states and media.
    const bulkTitles = [
        'Studio notes',
        'Process archive',
        'Field test',
        'Release diary',
        'Workshop log',
        'Reference shelf',
    ] as const
    const bulkExcerpts = [
        'Notes from this week: what shipped, what slipped, what we learned.',
        'A short log of decisions and the reasoning behind them.',
        'Drafts, sketches, and the path from idea to scheduled post.',
        'What the calendar looks like when the queue runs long.',
    ] as const
    const bulk: PublicationSummary[] = []
    for (let index = 0; index < 189; index += 1) {
        const channel = channels[index % channels.length]!
        const dayOffset = (index % 35) - 2
        const scheduledAt = atHour(now, dayOffset, 8 + (index % 10), index % 2 === 0 ? 0 : 30)
        const mediaAssetIds =
            index % 11 === 0
                ? ['media-studio-1', 'media-studio-2']
                : index % 5 === 0
                  ? ['media-studio-1']
                  : []
        const shared = {
            id: `pub-bulk-${index}`,
            channelId: channel.id,
            postTitle: `${bulkTitles[index % bulkTitles.length]} ${index + 1}`,
            sourceExcerpt: bulkExcerpts[index % bulkExcerpts.length],
            mediaCount: mediaAssetIds.length,
            mediaAssetIds,
        }
        if (index % 19 === 0) {
            bulk.push(
                named({
                    ...shared,
                    state: 'draft',
                    draftReviewState: index % 57 === 0 ? 'review_required' : 'compatible',
                })
            )
        } else if (index % 23 === 0) {
            bulk.push(
                named({
                    ...shared,
                    state: 'failed',
                    scheduledAt,
                    errorMessage: 'The provider could not reach the channel.',
                })
            )
        } else if (index % 31 === 0) {
            bulk.push(
                named({
                    ...shared,
                    state: 'ambiguous',
                    scheduledAt,
                    errorMessage: 'The provider did not confirm the outcome.',
                })
            )
        } else if (dayOffset < 0 && index % 3 === 0) {
            bulk.push(
                named({
                    ...shared,
                    state: 'published',
                    scheduledAt,
                    publishedAt: scheduledAt + 60_000,
                    externalUrl: `https://showcase.postdot.local/p/bulk-${index}`,
                })
            )
        } else {
            bulk.push(named({ ...shared, state: 'scheduled', scheduledAt }))
        }
    }
    const allPublications: readonly PublicationSummary[] = [...publications, ...bulk]

    const approvalRequests: readonly PublicationApprovalRequest[] = [
        {
            id: 'req-1',
            publicationId: 'pub-tomorrow-1',
            proposedScheduledAt: atHour(now, 1, 10),
        },
        {
            id: 'req-2',
            publicationId: 'pub-later-2',
            proposedScheduledAt: atHour(now, 5, 9),
        },
    ]

    return { project, channels, publications: allPublications, approvalRequests }
}

export const showcaseData: ShowcaseData = buildShowcaseData()

const showcaseProfileDefinition = {
    fieldBindings: [
        { id: 'body', path: '/body/text', semantic: 'primary_text' },
        { id: 'headline', path: '/headline', semantic: 'headline' },
        {
            id: 'media',
            path: '/media',
            semantic: 'ordered_media',
            item: { assetIdPath: '/assetId' },
        },
    ],
} as const

/**
 * The fixture profile for one channel: Bluesky carries the familiar
 * 300-grapheme body limit, so the composer counter and its over-limit
 * state behave in showcase exactly as they do against the real API.
 */
function showcaseProfileDefinitionFor(profileId: string) {
    if (profileId !== 'bluesky') return showcaseProfileDefinition
    return {
        ...showcaseProfileDefinition,
        capabilities: {
            textFields: [{ bindingId: 'body', maxGraphemes: 300 }],
        },
    }
}

/** Editor state for the publication sheet, built from one fixture row. */
export function showcaseEditorFor(item: PublicationSummary): PublicationEditorState {
    const text = item.sourceExcerpt ?? item.postTitle ?? ''
    const content = {
        body: { text },
        headline: item.postTitle ?? '',
        media: item.mediaAssetIds.map(assetId => ({ assetId })),
    }
    return {
        publication: {
            id: item.id,
            state: item.state,
            deliveryMode: item.deliveryMode,
            scheduledAt: item.scheduledAt,
            publishedAt: item.publishedAt,
            externalUrl: item.externalUrl,
            errorMessage: item.errorMessage,
        },
        post: {
            title: item.postTitle,
            sourceContent: {
                body: { text, format: 'plain_text' },
                headline: item.postTitle ?? undefined,
                media: item.mediaAssetIds.map(assetId => ({ assetId })),
            },
        },
        channel: {
            id: item.channelId,
            name: item.channelName,
            profileId: item.channelProfileId,
        },
        profile: showcaseProfileDefinitionFor(item.channelProfileId),
        draft: { content },
        selectedTarget: item.state === 'published' ? { content } : null,
    }
}

type ShowcaseFetcher = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

function jsonResponse(status: number, body: unknown): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    })
}

function requestUrl(input: string | URL | Request): URL {
    if (typeof input === 'string') return new URL(input)
    if (input instanceof URL) return input
    return new URL(input.url)
}

/**
 * A fetch stand-in for the typed client: answers the reads the current
 * screens make from the fixtures, and applies the mutations the sheet and
 * approvals screen offer (approve, reject, reschedule, cancel, publish,
 * retry) to a working copy so the queue reacts like it would live.
 */
export function createShowcaseFetcher(initial: ShowcaseData = showcaseData): ShowcaseFetcher {
    const project = initial.project
    const channels = [...initial.channels]
    let publications = [...initial.publications]
    let approvalRequests = [...initial.approvalRequests]
    /** The showcase brings a fixed number of past posts, at once. */
    const pastPosts = new Map<string, { range: string; copyPictures: boolean }>()
    const pastPostsImport = (channelId: string) => {
        const asked = pastPosts.get(channelId)
        return asked === undefined
            ? null
            : {
                  state: 'completed',
                  problem: null,
                  ...asked,
                  since: null,
                  brought: 214,
                  joined: 12,
                  alreadyHere: 0,
                  leftOut: 31,
                  pictures: 96,
                  picturesMissed: 0,
                  more: false,
                  resumeAt: null,
                  startedAt: 1,
                  updatedAt: 1,
                  finishedAt: 1,
              }
    }
    let linksPage: LinksPage = {
        projectId: project.id,
        name: 'northwind',
        enabled: true,
        publishedAt: 1,
        content: {
            ...emptyLinksPage,
            description: 'Furniture made slowly, in Lisbon.',
            links: [
                {
                    id: 'shop',
                    label: 'See the autumn collection',
                    url: 'https://northwind.example/autumn',
                    featured: true,
                },
                {
                    id: 'visit',
                    label: 'Visit the workshop',
                    url: 'https://northwind.example/visit',
                    featured: false,
                },
                {
                    id: 'mail',
                    label: 'Write to us',
                    url: 'mailto:hello@northwind.example',
                    featured: false,
                },
            ],
            channelIds: channels.slice(0, 4).map(channel => channel.id),
            accent: 'green',
        },
        revision: 1,
        updatedBy: null,
        updatedByName: null,
        updatedAt: null,
    }

    const patchPublication = (id: string, patch: Partial<PublicationSummary>) => {
        publications = publications.map(item => (item.id === id ? { ...item, ...patch } : item))
    }

    return async (input, init) => {
        const url = requestUrl(input)
        const path = url.pathname
        const method = (init?.method ?? 'GET').toUpperCase()
        const projectMatch = /^\/api\/projects\/([^/]+)(?:\/(.*))?$/.exec(path)

        if (path === '/api/projects' && method === 'GET') {
            return jsonResponse(200, { projects: [project] })
        }
        if (projectMatch === null || projectMatch[1] !== project.id) {
            return jsonResponse(404, { error: { code: 'not_found' } })
        }
        const rest = projectMatch[2] ?? ''

        if (rest === 'channels' && method === 'GET') {
            return jsonResponse(200, { channels })
        }
        if (rest === 'publishers' && method === 'GET')
            return jsonResponse(200, {
                connections: channels.map(({ id }) => ({
                    id: `connection-${id}`,
                    channelId: id,
                    state: 'active',
                    createdAt: 1,
                })),
            })
        if (rest === 'membership' && method === 'GET')
            return jsonResponse(200, { membership: { role: 'owner' } })
        if (rest === 'past-posts')
            return jsonResponse(200, {
                channels: [...pastPosts.keys()].map(channelId => ({
                    channelId,
                    import: pastPostsImport(channelId),
                    imported: 214,
                })),
            })
        const pastPostsChannel = /^channels\/([^/]+)\/past-posts(?:\/stop)?$/.exec(rest)?.[1]
        if (pastPostsChannel !== undefined) {
            if (method === 'DELETE') {
                pastPosts.delete(pastPostsChannel)
                return jsonResponse(200, { removed: 214, kept: 0 })
            }
            if (method === 'POST' && init?.body !== undefined)
                pastPosts.set(pastPostsChannel, JSON.parse(String(init.body)))
            const brought = pastPosts.has(pastPostsChannel)
            return jsonResponse(200, {
                channelId: pastPostsChannel,
                network: null,
                available: true,
                unavailable: null,
                billed: false,
                limits: { posts: 1_000, picturesPerPost: 4, pictureBytes: 2_400_000_000 },
                import: pastPostsImport(pastPostsChannel),
                imported: brought ? 214 : 0,
                removes: brought ? 214 : 0,
                keeps: 0,
            })
        }
        const channelProfileMatch = /^channels\/([^/]+)\/profile$/.exec(rest)
        if (channelProfileMatch !== null && method === 'GET') {
            const channel = channels.find(row => row.id === channelProfileMatch[1])
            return jsonResponse(200, {
                active: {
                    profile: showcaseProfileDefinitionFor(channel?.profileId ?? ''),
                },
            })
        }
        if (rest.startsWith('links-page')) {
            const sent = init?.body === undefined ? {} : JSON.parse(String(init.body))
            if (rest === 'links-page/channels')
                return jsonResponse(200, {
                    channels: channels.map(({ id, name }) => ({ id, name, problem: null })),
                })
            if (rest === 'links-page/preview') {
                const content: LinksPageContent = { ...linksPage.content, ...sent.content }
                return jsonResponse(200, {
                    posts: publications
                        .filter(item => item.state === 'published' && item.postTitle !== null)
                        .map(item => ({
                            id: item.postId,
                            label: item.postTitle,
                            hidden: content.hiddenPostIds.includes(item.postId),
                            pinned: content.pinnedPostId === item.postId,
                        })),
                })
            }
            if (method === 'PUT') {
                if (sent.revision !== linksPage.revision)
                    return jsonResponse(409, { error: { code: 'links_page_changed' } })
                linksPage = {
                    ...linksPage,
                    ...sent,
                    content: {
                        ...linksPage.content,
                        ...sent.content,
                        links: (sent.content?.links ?? linksPage.content.links).map(
                            (link: LinksPageLink, index: number) => ({
                                ...link,
                                id: link.id ?? `link-${linksPage.revision}-${index}`,
                            })
                        ),
                    },
                    revision: linksPage.revision + 1,
                }
            }
            return jsonResponse(200, {
                page: { ...linksPage, url: `${showcaseServerUrl}/l/${linksPage.name}` },
                suggestedName: 'northwind-studio',
                canEdit: true,
                canPublish: true,
            })
        }
        if (rest === 'publications' && method === 'GET') {
            const from = url.searchParams.get('from')
            const to = url.searchParams.get('to')
            const limitRaw = Number(url.searchParams.get('limit') ?? '100')
            const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : 100
            let rows = publications
            if (from !== null) {
                const fromMs = Number(from)
                rows = rows.filter(item => item.scheduledAt !== null && item.scheduledAt >= fromMs)
            }
            if (to !== null) {
                const toMs = Number(to)
                rows = rows.filter(item => item.scheduledAt !== null && item.scheduledAt <= toMs)
            }
            const cursorRaw = Number(url.searchParams.get('cursor') ?? '0')
            const offset = Number.isFinite(cursorRaw) && cursorRaw > 0 ? Math.trunc(cursorRaw) : 0
            const end = offset + limit
            return jsonResponse(200, {
                publications: rows.slice(offset, end),
                nextCursor: end < rows.length ? String(end) : null,
            })
        }
        if (rest === 'publications/approval-requests' && method === 'GET') {
            return jsonResponse(200, { requests: approvalRequests })
        }
        if (rest === 'publications/schedule' && method === 'PATCH') {
            const body = (await readJsonBody(init)) as {
                publicationIds?: string[]
                scheduledAt?: number
            }
            for (const id of body.publicationIds ?? []) {
                patchPublication(id, {
                    scheduledAt: body.scheduledAt ?? null,
                    state: 'scheduled',
                })
            }
            return jsonResponse(200, {})
        }
        if (rest === 'publications/cancel' && method === 'PATCH') {
            const body = (await readJsonBody(init)) as { publicationIds?: string[] }
            for (const id of body.publicationIds ?? []) {
                patchPublication(id, { state: 'cancelled' })
            }
            return jsonResponse(200, {})
        }
        if (rest === 'publications/restore' && method === 'PATCH') {
            const body = (await readJsonBody(init)) as { publicationIds?: string[] }
            for (const id of body.publicationIds ?? []) {
                patchPublication(id, { state: 'draft', scheduledAt: null })
            }
            return jsonResponse(200, {})
        }
        const publicationMatch = /^publications\/([^/]+)(?:\/(.*))?$/.exec(rest)
        if (publicationMatch !== null) {
            const publicationId = publicationMatch[1]!
            const action = publicationMatch[2] ?? ''
            const item = publications.find(row => row.id === publicationId)
            if (item === undefined) {
                return jsonResponse(404, { error: { code: 'not_found' } })
            }
            if (action === 'editor' && method === 'GET') {
                return jsonResponse(200, { editor: showcaseEditorFor(item) })
            }
            if (action === 'approval-request/approve' && method === 'POST') {
                const body = (await readJsonBody(init)) as {
                    scheduledAt?: number
                    publishNow?: boolean
                }
                approvalRequests = approvalRequests.filter(
                    request => request.publicationId !== publicationId
                )
                if (body.publishNow) {
                    patchPublication(publicationId, {
                        state: 'published',
                        publishedAt: Date.now(),
                    })
                } else {
                    patchPublication(publicationId, {
                        state: 'scheduled',
                        scheduledAt: body.scheduledAt ?? item.scheduledAt,
                        reviewState: 'compatible',
                    })
                }
                return jsonResponse(200, {})
            }
            if (action === 'approval-request/reject' && method === 'POST') {
                approvalRequests = approvalRequests.filter(
                    request => request.publicationId !== publicationId
                )
                return jsonResponse(200, {})
            }
            if (action === 'publish' && method === 'POST') {
                const body = (await readJsonBody(init)) as { externalUrl?: string }
                patchPublication(publicationId, {
                    state: 'published',
                    publishedAt: Date.now(),
                    ...(body.externalUrl !== undefined ? { externalUrl: body.externalUrl } : {}),
                })
                return jsonResponse(200, {})
            }
            if (action === 'publish/undo' && method === 'POST') {
                patchPublication(publicationId, { state: 'scheduled', publishedAt: null })
                return jsonResponse(200, {})
            }
            if (action === 'retry' && method === 'POST') {
                patchPublication(publicationId, {
                    state: 'scheduled',
                    errorMessage: null,
                    scheduledAt: Date.now() + 60_000,
                })
                return jsonResponse(200, {})
            }
        }
        return jsonResponse(404, { error: { code: 'not_found' } })
    }
}

async function readJsonBody(init: RequestInit | undefined): Promise<unknown> {
    if (init?.body === undefined || init.body === null) return {}
    if (typeof init.body === 'string') {
        try {
            return JSON.parse(init.body)
        } catch {
            return {}
        }
    }
    return {}
}

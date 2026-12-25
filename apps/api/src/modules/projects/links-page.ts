import {
    checkLinksPageContent,
    emptyLinksPage,
    linksPageFormerNameMs,
    linksPageLimits,
    linksPageNameProblem,
    linksPagePostLabel,
    normalizeLinksPageName,
    suggestLinksPageName,
    type LinksPage,
    type LinksPageContent,
    type LinksPageContentProblem,
    type LinksPageLink,
} from '@postdot/core'
import {
    isUniqueConstraintError,
    type AccessStore,
    type AssistantMemoryStore,
    type LinksPageStore,
} from '@postdot/db'

import type { LinksPageRenderer } from '../links/render'
import type { ReviewPageLocale } from '../review/copy'

export class LinksPageError extends Error {
    constructor(
        readonly status: 400 | 403 | 404 | 409,
        readonly code: string,
        message: string
    ) {
        super(message)
    }
}

/** A link as it is sent: one without an id is new. */
export type LinksPageLinkInput = Pick<LinksPageLink, 'label' | 'url'> &
    Partial<Pick<LinksPageLink, 'id' | 'featured'>>

/** What is not named stays as it is. */
export type LinksPageContentInput = Partial<Omit<LinksPageContent, 'links'>> & {
    readonly links?: readonly LinksPageLinkInput[]
}

export interface LinksPageChanges {
    readonly revision: number
    readonly name?: string
    readonly enabled?: boolean
    readonly content?: LinksPageContentInput
}

/** How many posts the settings offer to hide or to hold at the top. */
const offeredPosts = 24

const refusals: Record<string, string> = {
    title: `A title is at most ${linksPageLimits.title} characters.`,
    description: `A description is at most ${linksPageLimits.description} characters.`,
    links: `A page holds at most ${linksPageLimits.links} links.`,
    'links.repeated': 'Two links have the same id.',
    'links.featured': 'Only one link can be held forward.',
    label: `Give every link a label of at most ${linksPageLimits.label} characters.`,
    url: 'A link opens a web address, an e-mail address (mailto:) or a phone number (tel:).',
    channelIds: `A page follows at most ${linksPageLimits.channels} channels.`,
    hiddenPostIds: `At most ${linksPageLimits.hiddenPosts} posts can be hidden.`,
}
const refusal = ({ field, problem }: LinksPageContentProblem) =>
    refusals[`${field}.${problem}`] ?? refusals[field]!

const nameRefusals = {
    length: `A name takes ${linksPageLimits.nameMin} to ${linksPageLimits.nameMax} characters.`,
    characters: 'A name takes lower-case letters, digits, and single hyphens between them.',
    reserved: 'This name is reserved. Choose another one.',
} as const

const changed = () =>
    new LinksPageError(409, 'links_page_changed', 'The page has changed. Read it again.')
const taken = () =>
    new LinksPageError(409, 'links_page_name_taken', 'Another project uses this name.')

/**
 * The page of links of a project (SPEC-028). An editor writes it. Its name, and whether anybody
 * can open it, are what the public sees first, so an owner decides them.
 */
export function createLinksPageService({
    store,
    access,
    context,
    active,
    render,
    now = Date.now,
}: {
    store: LinksPageStore
    access: Pick<
        AccessStore,
        'canAccessProject' | 'isInstanceAdmin' | 'getProjectWorkspaceId' | 'canManageWorkspace'
    >
    context: Pick<AssistantMemoryStore, 'projectName'>
    active: (projectId: string) => Promise<boolean>
    render: LinksPageRenderer
    now?: () => number
}) {
    async function holds(userId: string, projectId: string, role: 'editor' | 'owner') {
        if (!(await active(projectId))) return false
        if (await access.canAccessProject(projectId, userId, role)) return true
        const workspaceId = await access.getProjectWorkspaceId(projectId)
        return workspaceId !== null && (await access.canManageWorkspace(workspaceId, userId))
    }
    const canManage = (userId: string, projectId: string) => holds(userId, projectId, 'editor')
    const canPublish = (userId: string, projectId: string) => holds(userId, projectId, 'owner')

    async function canRead(userId: string, projectId: string) {
        return (
            (await context.projectName(projectId)) !== null &&
            ((await access.canAccessProject(projectId, userId)) ||
                (await access.isInstanceAdmin(userId)) ||
                (await canManage(userId, projectId)))
        )
    }

    async function requireReader(userId: string, projectId: string) {
        if (!(await canRead(userId, projectId)))
            throw new LinksPageError(404, 'not_found', 'Project not found.')
    }

    async function requireEditor(userId: string, projectId: string) {
        if (!(await canManage(userId, projectId)))
            throw new LinksPageError(403, 'forbidden', 'Ask a project editor to change the page.')
    }

    const current = async (projectId: string): Promise<LinksPage> =>
        (await store.get(projectId)) ?? {
            projectId,
            name: null,
            enabled: false,
            publishedAt: null,
            content: emptyLinksPage,
            revision: 0,
            updatedBy: null,
            updatedByName: null,
            updatedAt: null,
        }

    /** The content with these changes, ready to be kept, or the reason it cannot be. */
    async function merged(
        projectId: string,
        before: LinksPageContent,
        input: LinksPageContentInput
    ): Promise<LinksPageContent> {
        const { links, ...others } = input
        const { content, problems } = checkLinksPageContent({
            ...before,
            ...others,
            links:
                links?.map(link => ({
                    id: link.id ?? crypto.randomUUID(),
                    label: link.label,
                    url: link.url,
                    featured: link.featured ?? false,
                })) ?? before.links,
        })
        const problem = problems[0]
        if (problem !== undefined)
            throw new LinksPageError(400, 'links_page_invalid', refusal(problem))
        const channels = new Map(
            (await store.channels(projectId)).map(channel => [channel.id, channel])
        )
        const closed = content.channelIds
            .map(id => channels.get(id))
            .find(channel => channel?.problem === 'closed_network')
        if (closed !== undefined)
            throw new LinksPageError(
                400,
                'links_page_channel_closed',
                `The posts of ${closed.name} are read by a closed group and cannot be on a public page.`
            )
        // A channel taken out of the project since leaves the page without a word.
        return { ...content, channelIds: content.channelIds.filter(id => channels.has(id)) }
    }

    async function read(userId: string, projectId: string) {
        const project = await store.project(projectId)
        return {
            page: await current(projectId),
            suggestedName: suggestLinksPageName(project?.name ?? ''),
            canEdit: await canManage(userId, projectId),
            canPublish: await canPublish(userId, projectId),
        }
    }

    return {
        canManage,
        canRead,
        async get(userId: string, projectId: string) {
            await requireReader(userId, projectId)
            return read(userId, projectId)
        },
        async channels(userId: string, projectId: string) {
            await requireReader(userId, projectId)
            return store.channels(projectId)
        },
        async save(userId: string, projectId: string, changes: LinksPageChanges) {
            const at = now()
            const save = () =>
                store.transaction(async () => {
                    await requireEditor(userId, projectId)
                    const before = await current(projectId)
                    if (before.revision !== changes.revision) throw changed()
                    const name =
                        changes.name === undefined
                            ? before.name
                            : normalizeLinksPageName(changes.name)
                    const enabled = changes.enabled ?? before.enabled
                    const renamed = name !== before.name
                    if (
                        (renamed || enabled !== before.enabled) &&
                        !(await canPublish(userId, projectId))
                    )
                        throw new LinksPageError(
                            403,
                            'links_page_owner_required',
                            'Ask a project owner to turn the page on or off, or to change its name.'
                        )
                    if (renamed) {
                        const problem = linksPageNameProblem(name ?? '')
                        if (problem !== null)
                            throw new LinksPageError(
                                400,
                                'links_page_name_invalid',
                                nameRefusals[problem]
                            )
                        if (await store.nameTaken(projectId, name!, at)) throw taken()
                    }
                    if (enabled && name === null)
                        throw new LinksPageError(
                            400,
                            'links_page_name_missing',
                            'Choose a name for the page before turning it on.'
                        )
                    const content = await merged(projectId, before.content, changes.content ?? {})
                    const saved = await store.save({
                        projectId,
                        name,
                        enabled,
                        publishedAt: before.publishedAt ?? (enabled ? at : null),
                        content,
                        revision: before.revision,
                        userId,
                        at,
                        // An address nobody could open is nowhere in print.
                        former:
                            renamed && before.name !== null && before.publishedAt !== null
                                ? { name: before.name, expiresAt: at + linksPageFormerNameMs }
                                : null,
                    })
                    if (!saved) throw changed()
                    const record = (event: string, payload: Record<string, string | null>) =>
                        store.record({ projectId, userId, name: event, payload, at })
                    if (enabled !== before.enabled)
                        await record(
                            enabled ? 'project.links_page_opened' : 'project.links_page_closed',
                            { name }
                        )
                    if (renamed && before.name !== null)
                        await record('project.links_page_renamed', { name, before: before.name })
                    if (JSON.stringify(content) !== JSON.stringify(before.content))
                        await record('project.links_page_updated', { name })
                })
            try {
                await save()
            } catch (error) {
                // Two people at once: one of the names, or the first save of this page, lost.
                if (isUniqueConstraintError(error))
                    throw (await current(projectId)).revision === changes.revision
                        ? taken()
                        : changed()
                throw error
            }
            return read(userId, projectId)
        },
        /** The page as it would be with these changes, and the posts it can choose from. */
        async preview(
            userId: string,
            projectId: string,
            input: LinksPageContentInput,
            locale: ReviewPageLocale
        ) {
            await requireReader(userId, projectId)
            await requireEditor(userId, projectId)
            const content = await merged(projectId, (await current(projectId)).content, input)
            const [html, posts] = [
                await render({ projectId, name: null, content, locale }),
                await store.posts({
                    projectId,
                    channelIds: content.channelIds,
                    except: [],
                    held: content.pinnedPostId,
                    limit: offeredPosts,
                }),
            ]
            return {
                html,
                posts: posts.map(post => ({
                    id: post.postId,
                    label: linksPagePostLabel(post.title, post.text),
                    publishedAt: post.publishedAt,
                    networks: post.places.map(place => place.network),
                    hidden: content.hiddenPostIds.includes(post.postId),
                    pinned: content.pinnedPostId === post.postId,
                })),
            }
        },
    }
}

export type LinksPageService = ReturnType<typeof createLinksPageService>

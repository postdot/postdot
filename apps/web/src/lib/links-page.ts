import {
    linksPageNameProblem,
    normalizeLinksPageName,
    type LinksPageContent,
    type LinksPageLink,
} from '@postdot/core'

import { client, unwrap } from '@/lib/api-transport'
import { projectQueryKeys } from '@/lib/project-query-keys'

const route = (projectId: string) => client.api.projects({ projectId })['links-page']

export const linksPageKey = (projectId: string) =>
    [...projectQueryKeys.data(projectId), 'links-page'] as const

export const readLinksPage = async (projectId: string) => unwrap(await route(projectId).get())
export const readLinksPageChannels = async (projectId: string) =>
    unwrap(await route(projectId).channels.get()).channels

export type LinksPageState = Awaited<ReturnType<typeof readLinksPage>>
export type LinksPageChannel = Awaited<ReturnType<typeof readLinksPageChannels>>[number]
export type LinksPagePreview = Awaited<ReturnType<typeof previewLinksPage>>
export type LinksPagePostChoice = LinksPagePreview['posts'][number]

export interface LinksPageDraft {
    /** The revision these changes were made on. */
    readonly revision: number
    readonly name: string
    readonly content: LinksPageContent
}

const sent = (content: LinksPageContent) => ({
    ...content,
    links: content.links.map(link => ({ ...link })),
    channelIds: [...content.channelIds],
    hiddenPostIds: [...content.hiddenPostIds],
})

export async function previewLinksPage(
    projectId: string,
    content: LinksPageContent,
    language: string
) {
    return unwrap(await route(projectId).preview.post({ content: sent(content), language }))
}

/** What to begin from: what is saved, or the public channels of a page nobody has opened yet. */
export function linksPageBase(
    { page, suggestedName }: LinksPageState,
    channels: readonly LinksPageChannel[]
): LinksPageDraft {
    const untouched = page.revision === 0
    return {
        revision: page.revision,
        name: page.name ?? suggestedName,
        content: untouched
            ? {
                  ...page.content,
                  channelIds: channels
                      .filter(channel => channel.problem === null)
                      .map(channel => channel.id),
              }
            : page.content,
    }
}

export async function saveLinksPage(
    projectId: string,
    state: LinksPageState,
    draft: LinksPageDraft,
    enabled?: boolean
) {
    const name = normalizeLinksPageName(draft.name)
    return unwrap(
        await route(projectId).put({
            revision: draft.revision,
            content: sent(draft.content),
            // The name is an owner's to give, and a page may wait for one.
            ...(state.canPublish && name !== state.page.name && linksPageNameProblem(name) === null
                ? { name }
                : {}),
            ...(enabled === undefined ? {} : { enabled }),
        })
    )
}

export function moveLink(
    links: readonly LinksPageLink[],
    from: number,
    to: number
): readonly LinksPageLink[] {
    if (to < 0 || to >= links.length || from === to) return links
    const next = [...links]
    next.splice(to, 0, ...next.splice(from, 1))
    return next
}

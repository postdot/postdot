import { parseAssistantReferences, type AssistantBlock } from '@postdot/core'
import type { DotLifeStore } from '@postdot/db'

import {
    AssistantToolError,
    display,
    encode,
    isRecord,
    ok,
    projectParameter,
    records,
    requiredText,
    resolveProject,
    type AssistantToolSpec,
} from '../assistant/tool-support'
import { shorten } from './text'

/**
 * What a dot draws in the conversation besides what the Assistant already shows: a picture, and a
 * comment. Asked to show something, it shows it there and does not recite it.
 */

const furthest = 500

/** A public comment as its block draws it, with the way to it when the network gives one. */
export async function commentBlock(
    life: Pick<DotLifeStore, 'commentAddress'>,
    project: { readonly id: string },
    row: Readonly<Record<string, unknown>>,
    reply?: string
): Promise<Extract<AssistantBlock, { kind: 'comment' }>> {
    const publicationId = String(row.publicationId)
    const url = await life.commentAddress(project.id, publicationId, String(row.id))
    return {
        kind: 'comment',
        projectId: project.id,
        publicationId,
        author: shorten(String(row.authorName ?? row.authorHandle ?? ''), 200),
        text: shorten(String(row.body), 5_000) || '…',
        publishedAt: Number(row.publishedAt),
        channelName: shorten(String(row.channelName), 200),
        ...(url === null ? {} : { url }),
        ...(reply === undefined ? {} : { reply }),
    }
}

/** A comment of the Inbox, whether Postdot can answer it or not; null when it is not there. */
export async function inboxComment(
    api: Parameters<typeof ok>[0],
    projectId: string,
    publicationId: unknown,
    commentId: unknown
): Promise<Readonly<Record<string, unknown>> | null> {
    for (let offset: number | null = 0; offset !== null && offset < furthest;) {
        const page: Record<string, unknown> = await ok(
            api,
            'GET',
            `/api/projects/${encode(projectId)}/inbox?limit=100&offset=${offset}`
        )
        const found = records(page.comments).find(
            row => row.id === commentId && row.publicationId === publicationId
        )
        if (found !== undefined) return found
        offset = typeof page.nextOffset === 'number' ? page.nextOffset : null
    }
    return null
}

export function createShows(
    life: Pick<DotLifeStore, 'commentAddress'>
): readonly AssistantToolSpec<unknown>[] {
    return [
        {
            name: 'show_comment',
            description:
                'Show one public comment, with the way to it. Ids come from list_inbox_comments (open_tools "inbox" first) or from what woke you.',
            approval: false,
            parameters: {
                type: 'object',
                properties: {
                    project: projectParameter,
                    publication: { type: 'string', description: 'The publication id.' },
                    comment: { type: 'string', description: 'The comment id.' },
                },
                required: ['project', 'publication', 'comment'],
                additionalProperties: false,
            },
            async run(input, api) {
                const project = await resolveProject(api, input.project)
                const row = await inboxComment(api, project.id, input.publication, input.comment)
                if (row === null)
                    throw new AssistantToolError(
                        'No such comment. Open the inbox first (open_tools "inbox", then list_inbox_comments), with unanswered false for the answered ones.'
                    )
                return display(
                    'They see the comment. Do not repeat it.',
                    await commentBlock(life, project, row)
                )
            },
        },
        {
            name: 'show_media',
            description: 'Show one picture or video of the media library in the conversation.',
            approval: false,
            parameters: {
                type: 'object',
                properties: {
                    project: projectParameter,
                    media: { type: 'string', description: 'The media reference or id.' },
                },
                required: ['project', 'media'],
                additionalProperties: false,
            },
            async run(input, api) {
                const project = await resolveProject(api, input.project)
                const wanted = requiredText(input.media, 'a media')
                const id = parseAssistantReferences(wanted)[0]?.id ?? wanted
                const { asset } = await ok(
                    api,
                    'GET',
                    `/api/projects/${encode(project.id)}/media/${encode(id)}`
                )
                if (!isRecord(asset)) throw new AssistantToolError('No such media.')
                return display('They see it. Do not describe it.', {
                    kind: 'media-picture',
                    projectId: project.id,
                    mediaAssetId: String(asset.id),
                    name: shorten(String(asset.originalFilename), 240),
                })
            },
        },
    ]
}

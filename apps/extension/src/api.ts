import {
    extractTargetMediaReferences,
    readJsonPointer,
    readPrimaryTargetText,
    type ChannelProfileDefinition,
} from '@postdot/core'

import { callAsPerson, ConnectionError } from './connection'
import type { Draft, DraftPicture } from './draft'
import type { HandoffContent, HandoffMessage } from './networks'
import { keptPicture, largestPicture, pictureName } from './pictures'

export interface Project {
    readonly id: string
    readonly name: string
}

export interface Channel {
    readonly id: string
    readonly name: string
    readonly profileId: string
    readonly execution?: { readonly kind: string; readonly contractId?: string }
}

/** An answer of the server that is a refusal. */
export class ServerRefusal extends Error {
    constructor(
        readonly status: number,
        message: string
    ) {
        super(message)
    }
}

/** A picture that could not reach the server. */
export class PictureError extends Error {}

async function read<Body>(path: string, init?: RequestInit): Promise<Body> {
    const response = await callAsPerson(path, init)
    // A proxy in front of a server that restarts: the connection is fine, the server is away.
    if (response.status >= 502 && response.status <= 504) throw new ConnectionError('offline')
    const body: unknown = await response.json().catch(() => null)
    if (response.ok) return body as Body
    const message = (body as { error?: { message?: unknown } } | null)?.error?.message
    throw new ServerRefusal(response.status, typeof message === 'string' ? message : '')
}

const post = (body: unknown): RequestInit => ({
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
})

const inProject = (projectId: string) => `/api/projects/${encodeURIComponent(projectId)}`

export async function listProjects(): Promise<readonly Project[]> {
    return (await read<{ projects: Project[] }>('/api/projects')).projects
}

export async function listChannels(projectId: string): Promise<readonly Channel[]> {
    const { channels } = await read<{ channels: (Channel & { state?: string })[] }>(
        `${inProject(projectId)}/channels`
    )
    return channels.filter(({ state }) => state === undefined || state === 'active')
}

interface MediaAnswer {
    readonly status: 'ready' | 'failed' | 'pending'
    readonly media: { readonly asset: { readonly id: string }; readonly intent?: { id: string } }
}

const finalize = (projectId: string, intentId: string) =>
    read<MediaAnswer>(
        `${inProject(projectId)}/media/uploads/${encodeURIComponent(intentId)}/finalize`,
        { method: 'POST' }
    )

/** Puts a picture in the media library of the project. */
async function sendPicture(projectId: string, picture: DraftPicture): Promise<string> {
    const media = `${inProject(projectId)}/media`
    let answer: MediaAnswer
    if (picture.remote === undefined) {
        const bytes = await keptPicture(picture.id)
        if (bytes === null) throw new PictureError()
        const reserved = await read<{
            asset: { id: string }
            upload: { intentId: string }
        }>(
            `${media}/uploads`,
            post({
                originalFilename: pictureName(bytes.type),
                expectedSize: bytes.size,
                contentType: bytes.type,
            })
        )
        const { intentId } = reserved.upload
        await read(`${media}/uploads/${encodeURIComponent(intentId)}`, {
            method: 'PUT',
            headers: { 'content-type': bytes.type },
            body: bytes,
        })
        answer = await finalize(projectId, intentId)
    } else {
        answer = await read<MediaAnswer>(`${media}/imports/url`, post({ url: picture.remote }))
        if (answer.status === 'pending' && answer.media.intent !== undefined)
            answer = await finalize(projectId, answer.media.intent.id)
    }
    if (answer.status !== 'ready') throw new PictureError()
    return answer.media.asset.id
}

export interface Saved {
    readonly kind: 'draft' | 'idea' | 'published'
    /** Where Studio shows it. */
    readonly path: string
}

/**
 * Saves the post: a draft with channels, an idea without. `onPicture` hears of each picture that
 * reached the server, so trying again after a failure does not send it twice.
 */
export async function savePost(
    draft: Draft,
    target: { readonly projectId: string; readonly channelIds: readonly string[] },
    onPicture: (pictureId: string, assetId: string) => void
): Promise<Saved> {
    const { projectId, channelIds } = target
    const media: { assetId: string; accessibilityText?: string }[] = []
    for (const picture of draft.pictures) {
        let assetId = picture.assets?.[projectId]
        if (assetId === undefined) {
            try {
                assetId = await sendPicture(projectId, picture)
            } catch (error) {
                throw error instanceof ServerRefusal ? new PictureError(error.message) : error
            }
            onPicture(picture.id, assetId)
        }
        const accessibilityText = picture.description.trim()
        media.push({ assetId, ...(accessibilityText === '' ? {} : { accessibilityText }) })
    }
    const text = draft.text.trim()
    const sourceContent = {
        ...(text === '' ? {} : { body: { text, format: 'plain_text' } }),
        media,
    }
    if (channelIds.length === 0) {
        await read(`${inProject(projectId)}/ideas`, post({ sourceContent }))
        return { kind: 'idea', path: `/dashboard/projects/${projectId}/ideas` }
    }
    const created = await read<{ post: { id: string } }>(
        `${inProject(projectId)}/posts`,
        post({
            submissionId: draft.submissionId,
            sourceContent,
            publications: channelIds.map(channelId => ({ channelId })),
        })
    )
    return { kind: 'draft', path: `/dashboard/projects/${projectId}/posts/${created.post.id}` }
}

/** A post that waits for a person to publish it, its time having come. */
export interface DuePost {
    readonly id: string
    readonly postId: string
    readonly channelId: string
    readonly channelName: string
    readonly postTitle: string | null
    readonly targetContent: Readonly<Record<string, unknown>>
}

export async function listDuePosts(projectId: string): Promise<readonly DuePost[]> {
    return (await read<{ publications: DuePost[] }>(`${inProject(projectId)}/publications/due`))
        .publications
}

/** The first words of a post in the list, before its channel's rules are read. */
export function contentExcerpt(content: DuePost['targetContent']): string {
    const text = [content.headline, content.title, content.text, content.body].find(
        value => typeof value === 'string' && value.trim() !== ''
    )
    return typeof text === 'string' ? text.trim().slice(0, 200) : ''
}

interface EditorAnswer {
    readonly editor: {
        readonly profile: { readonly profile: ChannelProfileDefinition }
        readonly selectedTargetProfile?: { readonly profile: ChannelProfileDefinition } | null
    }
}

const onPublication = (projectId: string, publicationId: string) =>
    `${inProject(projectId)}/publications/${encodeURIComponent(publicationId)}`

/** What the person has to publish, whatever the channel calls its fields. */
export async function readDueContent(projectId: string, due: DuePost): Promise<HandoffContent> {
    const { editor } = await read<EditorAnswer>(`${onPublication(projectId, due.id)}/editor`)
    return contentOf((editor.selectedTargetProfile ?? editor.profile).profile, due)
}

export function contentOf(
    profile: ChannelProfileDefinition,
    due: Pick<DuePost, 'postTitle' | 'targetContent'>
): HandoffContent {
    const content = due.targetContent
    const media = extractTargetMediaReferences(profile, content)
    const message = (text: unknown, position: number | null): HandoffMessage => ({
        text: typeof text === 'string' ? text.trim() : '',
        media: media
            .filter(({ threadPosition }) => threadPosition === position)
            .map(({ assetId, accessibilityText }) => ({
                assetId,
                description: accessibilityText ?? '',
            })),
    })
    const headline = profile.fieldBindings.find(({ semantic }) => semantic === 'headline')
    const title = headline === undefined ? undefined : readJsonPointer(content, headline.path)
    const titled = typeof title === 'string' && title.trim() !== ''
    const thread = Array.isArray(content.thread) ? content.thread : []
    return {
        title: (titled ? title : (due.postTitle ?? '')).trim(),
        titled,
        messages: [
            message(readPrimaryTargetText(profile, content), null),
            ...thread.map((part: { text?: unknown } | null, index) => message(part?.text, index)),
        ],
    }
}

/** A file of the project: its type, and its bytes when `wanted` accepts them. */
export async function readMedia(
    projectId: string,
    assetId: string,
    wanted: 'pictures' | 'everything'
): Promise<{ readonly type: string; readonly bytes: Blob | null }> {
    const response = await callAsPerson(
        `${inProject(projectId)}/media/${encodeURIComponent(assetId)}/content`
    )
    if (!response.ok) throw new ServerRefusal(response.status, '')
    const type = response.headers.get('content-type')?.split(';')[0]?.trim() ?? ''
    const small =
        type.startsWith('image/') &&
        Number(response.headers.get('content-length') ?? 0) <= largestPicture
    if (wanted === 'pictures' && !small) {
        await response.body?.cancel()
        return { type, bytes: null }
    }
    return { type, bytes: await response.blob() }
}

/** Tells Postdot that the person published it. Nothing is sent to the network. */
export async function recordPublished(
    projectId: string,
    publicationId: string,
    externalUrl: string
): Promise<void> {
    await read(
        `${onPublication(projectId, publicationId)}/publish`,
        post(externalUrl === '' ? {} : { externalUrl })
    )
}

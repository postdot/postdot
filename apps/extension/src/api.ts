import { callAsPerson, ConnectionError } from './connection'
import type { Draft, DraftPicture } from './draft'
import { keptPicture, pictureName } from './pictures'

export interface Project {
    readonly id: string
    readonly name: string
}

export interface Channel {
    readonly id: string
    readonly name: string
    readonly profileId: string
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
    readonly kind: 'draft' | 'idea'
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

import { readPrimaryTargetText, setTargetPrimaryText } from '@postdot/core'

import {
    approvalTargetFromEditor,
    AssistantToolError,
    editableVersion,
    okKeepingSavedText,
    readPublicationEditor,
    type AssistantApi,
} from '../assistant/assistant-tools'
import { encode, errorMessage, isRecord, ok, records } from '../assistant/tool-support'

/**
 * What a choice does to the posts of the project. Every step goes through the public API as the
 * person who chooses, so their rights, the limits of the channels and the history stay those of
 * Studio.
 */

interface Place {
    readonly id: string
    readonly name: string
    readonly timeZone: string
}
const editable: ReadonlySet<string> = new Set(['draft', 'planned', 'scheduled'])

export class CadenceError extends Error {
    constructor(
        readonly confirmation: string,
        readonly warnings: readonly unknown[],
        message: string
    ) {
        super(message)
    }
}

/** Makes the post of a set, as drafts. Asked again under the same name, it is the same post. */
export async function draftOfVersion(
    api: AssistantApi,
    project: Place,
    input: {
        readonly name: string
        readonly subject: string
        readonly text: string
        readonly channels: readonly { readonly id: string; readonly manual: boolean }[]
        readonly media: readonly { readonly id: string; readonly description: string | null }[]
    }
): Promise<{ readonly postId: string; readonly publications: Record<string, string> }> {
    const made = await ok(api, 'POST', `/api/projects/${encode(project.id)}/posts`, {
        submissionId: input.name,
        title: input.subject,
        sourceContent: {
            body: { text: input.text, format: 'plain_text' },
            media: input.media.map(({ id, description }) => ({
                assetId: id,
                ...(description === null ? {} : { accessibilityText: description }),
            })),
        },
        publications: input.channels.map(channel => ({
            channelId: channel.id,
            deliveryMode: channel.manual ? 'manual' : 'automatic',
        })),
    })
    if (!isRecord(made.post)) throw new AssistantToolError('The draft could not be made.')
    return {
        postId: String(made.post.id),
        publications: Object.fromEntries(
            records(made.publications).map(item => [String(item.channelId), String(item.id)])
        ),
    }
}

/** Gives each channel its text. What has a date keeps it, and leaves with the new text. */
export async function writeVersion(
    api: AssistantApi,
    project: Place,
    publications: Readonly<Record<string, string>>,
    texts: Readonly<Record<string, string>>
): Promise<void> {
    const base = `/api/projects/${encode(project.id)}`
    const changes = []
    for (const [channelId, id] of Object.entries(publications)) {
        const text = texts[channelId]
        const response = await api.call('GET', `${base}/publications/${encode(id)}/editor`)
        // Removed from the post since: the other channels go on.
        if (text === undefined || response.status === 404) continue
        const editor = await readPublicationEditor(api, project, id)
        const target = approvalTargetFromEditor(editor, id)
        if (!editable.has(target.state))
            throw new AssistantToolError(`On ${target.channelName} it is already on its way.`)
        const edited = editableVersion(editor, target.channelName)
        if (readPrimaryTargetText(edited.profile, edited.content as never) === text) continue
        changes.push({ target, edited, text })
    }
    const [first] = changes
    if (first === undefined) return
    const { post } = await ok(api, 'GET', `${base}/posts/${encode(first.target.postId!)}`)
    if (!isRecord(post) || !isRecord(post.sourceContent))
        throw new AssistantToolError('This post can no longer be read.')
    const body = isRecord(post.sourceContent.body)
        ? post.sourceContent.body
        : { format: 'plain_text' }
    const saved = await okKeepingSavedText(
        api,
        'PUT',
        `${base}/posts/${encode(first.target.postId!)}/composition`,
        {
            expectedSourceRevision: post.sourceRevision,
            sourceContent: { ...post.sourceContent, body: { ...body, text: first.text } },
            publications: changes.map(({ target, edited, text }) => ({
                publicationId: target.id,
                expectedRevision: edited.revision,
                targetContent: setTargetPrimaryText(edited.profile, edited.content, text),
            })),
        }
    )
    for (const { target } of changes) {
        // A dated publication keeps the version it was given, not its draft.
        if (target.state === 'draft') continue
        const after = records(saved.publications).find(
            item => isRecord(item.publication) && item.publication.id === target.id
        )
        const sent = await api.call(
            'POST',
            `${base}/publications/${encode(target.id)}/draft/promote`,
            {
                expectedRevision: after && isRecord(after.draft) ? after.draft.revision : 0,
                scheduledAt: target.scheduledAt,
                ...(target.state === 'planned' ? { planned: true } : {}),
            }
        )
        if (sent.status >= 400) throw new AssistantToolError(errorMessage(sent.body, sent.status))
    }
}

/** Sends the drafts of a set on their way, each at its time. */
export async function planVersion(
    api: AssistantApi,
    project: Place,
    publications: Readonly<Record<string, string>>,
    times: Readonly<Record<string, number>>,
    cadenceConfirmation?: string
): Promise<void> {
    for (const [channelId, id] of Object.entries(publications)) {
        const at = times[channelId]
        const path = `/api/projects/${encode(project.id)}/publications/${encode(id)}`
        const { status } = await api.call('GET', `${path}/editor`)
        if (at === undefined || status === 404) continue
        const editor = await readPublicationEditor(api, project, id)
        const target = approvalTargetFromEditor(editor, id)
        if (target.state !== 'draft') continue
        const sent = await api.call('POST', `${path}/draft/promote`, {
            expectedRevision: target.draftRevision,
            scheduledAt: at,
            ...(cadenceConfirmation === undefined ? {} : { cadenceConfirmation }),
        })
        const error = isRecord(sent.body) ? sent.body.error : undefined
        if (sent.status === 409 && isRecord(error) && typeof error.confirmation === 'string')
            throw new CadenceError(
                error.confirmation,
                Array.isArray(error.warnings) ? error.warnings : [],
                String(error.message ?? '')
            )
        if (sent.status >= 400) throw new AssistantToolError(errorMessage(sent.body, sent.status))
    }
}

/** Takes the drafts of a set away. What was planned or changed hands stays. */
export async function removeDrafts(
    api: AssistantApi,
    project: Place,
    publications: Readonly<Record<string, string>>
): Promise<void> {
    for (const id of Object.values(publications)) {
        const path = `/api/projects/${encode(project.id)}/publications/${encode(id)}`
        const { status, body } = await api.call('DELETE', path)
        if (status >= 400 && status !== 404)
            throw new AssistantToolError(errorMessage(body, status))
    }
}

/** The next free time of a channel, or tomorrow morning when it has no rhythm of its own. */
export async function nextTimeOf(
    api: AssistantApi,
    project: Place,
    channelId: string
): Promise<number | null> {
    const { status, body } = await api.call(
        'POST',
        `/api/projects/${encode(project.id)}/channels/find-slots`,
        { channelIds: [channelId], count: 1, from: new Date(api.now()).toISOString() }
    )
    const [slot] = status === 200 && isRecord(body) ? records(body.slots) : []
    return typeof slot?.at === 'number' ? slot.at : null
}

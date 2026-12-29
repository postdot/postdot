import type { PublicationEditorState } from '@postdot/client'

import type { QueuePublication } from './queue'

type JsonRecord = Readonly<Record<string, unknown>>

function isRecord(value: unknown): value is JsonRecord {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Read a JSON Pointer (`/article/body`) from target content, like the web preview. */
export function readJsonPointer(target: unknown, path: string): unknown {
    if (path === '') return target
    if (!path.startsWith('/')) return undefined
    let current: unknown = target
    for (const rawSegment of path.slice(1).split('/')) {
        const segment = rawSegment.replace(/~1/g, '/').replace(/~0/g, '~')
        if (Array.isArray(current)) {
            if (!/^\d+$/.test(segment)) return undefined
            current = current[Number(segment)]
        } else if (isRecord(current)) {
            current = current[segment]
        } else {
            return undefined
        }
    }
    return current
}

interface FieldBinding {
    readonly id: string
    readonly path: string
    readonly semantic: string
    readonly item?: JsonRecord
}

export function profileDefinition(
    editor: Pick<PublicationEditorState, 'profile'>
): JsonRecord | null {
    if (!isRecord(editor.profile)) return null
    return isRecord(editor.profile.profile) ? editor.profile.profile : editor.profile
}

function fieldBindings(definition: JsonRecord | null): readonly FieldBinding[] {
    if (definition === null || !Array.isArray(definition.fieldBindings)) return []
    const bindings: FieldBinding[] = []
    for (const entry of definition.fieldBindings) {
        if (!isRecord(entry)) continue
        if (typeof entry.id !== 'string' || typeof entry.path !== 'string') continue
        if (typeof entry.semantic !== 'string') continue
        bindings.push({
            id: entry.id,
            path: entry.path,
            semantic: entry.semantic,
            ...(isRecord(entry.item) ? { item: entry.item } : {}),
        })
    }
    return bindings
}

/**
 * States the web editor still treats as editable. While editable the working
 * draft is the channel version; once locked, the selected target is what was
 * (or will be) posted, so a later draft must not leak into the sheet.
 */
const editableStates = new Set(['draft', 'scheduled', 'failed'])

/**
 * The working draft's revision, which confirming a planned post sends back
 * as `expectedRevision`. The editor payload carries it at runtime even
 * though the client type narrows the draft to its content, so it is read
 * defensively and a missing or malformed value reads as unknown.
 */
export function editorDraftRevision(editor: PublicationEditorState | null): number | undefined {
    const draft = editor?.draft as unknown as { readonly revision?: unknown } | undefined
    return typeof draft?.revision === 'number' ? draft.revision : undefined
}

function channelVersionContent(editor: PublicationEditorState): Readonly<Record<string, unknown>> {
    if (editableStates.has(editor.publication.state)) return editor.draft.content
    return editor.selectedTarget?.content ?? editor.draft.content
}

function readSemanticText(
    editor: PublicationEditorState,
    content: Readonly<Record<string, unknown>>,
    semantic: 'primary_text' | 'headline'
): string {
    const binding = fieldBindings(profileDefinition(editor)).find(
        item => item.semantic === semantic
    )
    if (binding === undefined) return ''
    const value = readJsonPointer(content, binding.path)
    return typeof value === 'string' ? value : ''
}

export interface ChannelVersionText {
    readonly headline: string
    readonly body: string
    /** The messages after the first one. */
    readonly thread: readonly string[]
}

/**
 * The full channel text for one publication: the destination body and
 * headline the channel profile binds, never a substitute source text. An
 * unbound or blank adaptation stays blank, as in the web preview.
 */
export function channelVersionText(editor: PublicationEditorState): ChannelVersionText {
    const content = channelVersionContent(editor)
    return {
        headline: readSemanticText(editor, content, 'headline'),
        body: readSemanticText(editor, content, 'primary_text'),
        thread: (Array.isArray(content.thread) ? content.thread : []).flatMap(message =>
            isRecord(message) && typeof message.text === 'string' ? [message.text] : []
        ),
    }
}

export interface ChannelTextBlock {
    readonly kind: 'headline' | 'body'
    readonly text: string
}

/**
 * The text blocks a hand-published channel is copied from, in the order the
 * channel shows them. One block at a time, as in Studio: a headline is never
 * pasted along with the body. Blank blocks are dropped, so a channel that
 * binds only a headline still offers something to copy.
 */
export function channelTextBlocks(text: ChannelVersionText): readonly ChannelTextBlock[] {
    const blocks: ChannelTextBlock[] = []
    const headline = text.headline.trim()
    const body = text.body.trim()
    if (headline.length > 0) blocks.push({ kind: 'headline', text: headline })
    if (body.length > 0) blocks.push({ kind: 'body', text: body })
    return blocks
}

/** The media of each message of a channel: the first one's, then each reply's. */
export function channelMessageMedia(
    editor: PublicationEditorState
): readonly (readonly string[])[] {
    const content = channelVersionContent(editor)
    const messages: Set<string>[] = [new Set()]
    const push = (message: number, items: unknown, assetIdPath: string) => {
        const ids = (messages[message] ??= new Set())
        if (!Array.isArray(items)) return
        for (const item of items) {
            const id =
                readJsonPointer(item, assetIdPath) ?? (isRecord(item) ? item.assetId : undefined)
            if (typeof id === 'string' && id.length > 0) ids.add(id)
        }
    }
    for (const binding of fieldBindings(profileDefinition(editor))) {
        if (binding.semantic !== 'ordered_media' || binding.item === undefined) continue
        const assetIdPath = binding.item.assetIdPath
        if (typeof assetIdPath !== 'string') continue
        push(0, readJsonPointer(content, binding.path), assetIdPath)
        const thread = readJsonPointer(content, '/thread')
        const replies = (Array.isArray(thread) ? thread : []).filter(
            entry => isRecord(entry) && typeof entry.text === 'string'
        )
        replies.forEach((reply, index) => push(index + 1, reply.media, assetIdPath))
    }
    return messages.map(ids => [...ids])
}

/** Every file the channel publishes, once each. */
export function channelMediaAssetIds(editor: PublicationEditorState): readonly string[] {
    return [...new Set(channelMessageMedia(editor).flat())]
}

const platformLabels: Readonly<Record<string, string>> = {
    bluesky: 'Bluesky',
    devto: 'DEV.to',
    discord: 'Discord',
    facebook: 'Facebook',
    instagram: 'Instagram',
    linkedin: 'LinkedIn',
    mastodon: 'Mastodon',
    telegram: 'Telegram',
    x: 'X',
    youtube: 'YouTube',
}

/** Display name for a built-in platform profile id, or null for a hand-set channel. */
export function platformLabel(profileId: string): string | null {
    return platformLabels[profileId] ?? null
}

export interface PlatformMark {
    readonly label: string
    readonly initial: string
}

/**
 * The platform mark shown before a channel name: the platform label and its
 * initial for the mark box, or null when the channel follows no platform.
 */
export function platformMark(profileId: string): PlatformMark | null {
    const label = platformLabel(profileId)
    if (label === null) return null
    return { label, initial: label.charAt(0) }
}

export interface PublicationActionFlags {
    readonly canCopyText: boolean
    readonly needsReview: boolean
    readonly canConfirmPlanned: boolean
    readonly canMarkPublished: boolean
    /** Marking a future-scheduled manual post published now needs a confirmation (PUB-22). */
    readonly needsMarkConfirm: boolean
    readonly canUndoPublish: boolean
    readonly canRetry: boolean
    readonly canReschedule: boolean
    readonly canCancel: boolean
}

/**
 * Which actions one publication offers, mirroring Studio: a manual scheduled
 * post can be recorded as published by hand at any time, only a manually
 * published one can be undone, only a failed automatic one can retry, and
 * only scheduled work can move or be cancelled. A publication whose review
 * state is not compatible is never offered for marking published: it must
 * be reviewed first.
 */
export function publicationActionFlags(
    publication: Pick<QueuePublication, 'state' | 'deliveryMode' | 'scheduledAt' | 'reviewState'>,
    hasText: boolean,
    now: number = Date.now()
): PublicationActionFlags {
    const needsReview = publication.reviewState !== 'compatible'
    const canMarkPublished =
        !needsReview && publication.deliveryMode === 'manual' && publication.state === 'scheduled'
    return {
        canCopyText: hasText,
        needsReview,
        canConfirmPlanned: publication.state === 'planned',
        canMarkPublished,
        needsMarkConfirm:
            canMarkPublished && publication.scheduledAt !== null && publication.scheduledAt > now,
        canUndoPublish: publication.deliveryMode === 'manual' && publication.state === 'published',
        canRetry: publication.deliveryMode === 'automatic' && publication.state === 'failed',
        canReschedule: publication.state === 'scheduled',
        canCancel: publication.state === 'scheduled' || publication.state === 'planned',
    }
}

export function commentThreadState(
    memberCount: number,
    query: { readonly data: readonly unknown[] | undefined; readonly error: unknown }
) {
    if (query.data?.length) return 'comments'
    if (query.error != null) return 'retry'
    if (memberCount <= 1 || query.data === undefined) return 'hidden'
    return 'empty'
}

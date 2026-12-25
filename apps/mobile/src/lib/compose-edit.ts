/**
 * Editing an existing post from the phone composer, as pure mapping:
 * the server post plus its publications become the composer's opening
 * fields, and the composer's fields become the composition save the
 * Studio existing-post editor sends (PUT .../posts/:postId/composition).
 *
 * Publication states the composition save may touch are draft, scheduled
 * and planned; everything else keeps its locked content. The phone
 * composer has one shared text (no per-channel editors), so a save
 * projects the edited source into each draft's own shape: whichever
 * draft field currently holds the old source text (or headline) takes
 * the new value, and the media list is replaced preserving each
 * asset's accessibility text. A draft whose text differs from the old
 * source carries its own override; the shared edit leaves that field
 * alone. Media follow the same rule: a channel with a list of its own
 * keeps it, and an alt text written for one channel stays there. Shapes with no such field are preserved
 * unprojected.
 */

import { mediaAccessibilityRule, type GifReference } from '@postdot/core'

import { contentMedia, hasOwnMedia } from './compose-channel-media'

export type PostTextFormat = 'plain_text' | 'markdown'

export interface SourceMediaRef {
    readonly assetId: string
    readonly accessibilityText?: string
}

export interface SourcePostLike {
    readonly id: string
    readonly title: string | null
    readonly sourceRevision: number
    readonly sourceContent: {
        readonly headline?: string
        readonly body?: { readonly text: string; readonly format: PostTextFormat }
        readonly media: readonly SourceMediaRef[]
        readonly gif?: GifReference
    }
}

export interface EditablePublicationLike {
    readonly id: string
    readonly channelId: string
    readonly state: string
    readonly scheduledAt: number | null
}

/** One publication as the edit load knows it: summary plus its draft revision and content. */
export interface PostEditPublication extends EditablePublicationLike {
    readonly draftRevision: number
    readonly content: Readonly<Record<string, unknown>> | null
    /** The profile this content was written for, which may not be the channel's latest. */
    readonly profile?: unknown
}

export interface PostEditPrefill {
    readonly title: string
    readonly showTitle: boolean
    readonly text: string
    readonly format: PostTextFormat
    readonly media: readonly SourceMediaRef[]
    readonly channelIds: readonly string[]
    readonly scheduledAt: number | null
}

export function isEditablePublicationState(state: string): boolean {
    return state === 'draft' || state === 'scheduled' || state === 'planned'
}

/**
 * The edited source projected into one draft's own shape, or null when
 * the shape carries neither the old text nor a media list to sync.
 * String fields equal to the old source text take the new text; fields
 * equal to the old headline take the new headline; a body-shaped
 * `body.text` behaves the same. Every other field keeps its value, so
 * a per-channel override survives a shared edit.
 */
export function projectEditedDraftContent(
    content: Readonly<Record<string, unknown>>,
    input: {
        readonly oldText: string
        readonly newText: string
        readonly oldHeadline: string
        readonly newHeadline: string
        readonly media: readonly SourceMediaRef[]
        /** The post's media before the edit, to tell an alt text written for this channel. */
        readonly oldMedia?: readonly SourceMediaRef[]
        /** Optional profile used to avoid writing accessibilityText onto profiles that omit it. */
        readonly profile?: unknown
    }
): Readonly<Record<string, unknown>> | null {
    let changed = false
    const next: Record<string, unknown> = { ...content }
    for (const key of Object.keys(next)) {
        const value = next[key]
        if (typeof value === 'string') {
            if (input.oldText.length > 0 && value === input.oldText) {
                next[key] = input.newText
                changed = true
            } else if (input.oldHeadline.length > 0 && value === input.oldHeadline) {
                next[key] = input.newHeadline
                changed = true
            }
        } else if (
            key === 'body' &&
            typeof value === 'object' &&
            value !== null &&
            !Array.isArray(value) &&
            input.oldText.length > 0 &&
            (value as { readonly text?: unknown }).text === input.oldText
        ) {
            next[key] = { ...(value as Record<string, unknown>), text: input.newText }
            changed = true
        }
    }
    if (Array.isArray(next.media)) {
        const altAllowed =
            input.profile === undefined ? true : mediaAccessibilityRule(input.profile).supported
        const accessibilityByAsset = new Map<string, string>()
        for (const entry of next.media) {
            if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue
            const record = entry as {
                readonly assetId?: unknown
                readonly accessibilityText?: unknown
            }
            if (
                typeof record.assetId === 'string' &&
                typeof record.accessibilityText === 'string'
            ) {
                accessibilityByAsset.set(record.assetId, record.accessibilityText)
            }
        }
        next.media = input.media.map(ref => {
            if (!altAllowed) return { assetId: ref.assetId }
            const stored = accessibilityByAsset.get(ref.assetId)
            const old = input.oldMedia?.find(({ assetId }) => assetId === ref.assetId)
            const untouched =
                ref.accessibilityText === undefined ||
                (old !== undefined &&
                    (old.accessibilityText ?? '').trim() === ref.accessibilityText.trim())
            // An explicit empty string means the person cleared the alt text; undefined preserves the stored value.
            const rawAlt =
                untouched && stored !== undefined ? stored : ref.accessibilityText?.trim()
            return rawAlt !== undefined && rawAlt.length > 0
                ? { assetId: ref.assetId, accessibilityText: rawAlt }
                : { assetId: ref.assetId }
        })
        changed = true
    }
    return changed ? next : null
}

/** The composer's opening fields for one existing post. */
export function draftFromPost(
    post: SourcePostLike,
    publications: readonly EditablePublicationLike[]
): PostEditPrefill {
    const editable = publications.filter(publication =>
        isEditablePublicationState(publication.state)
    )
    const headline = post.sourceContent.headline
    const title = headline !== undefined && headline.length > 0 ? headline : (post.title ?? '')
    return {
        title,
        showTitle: title.length > 0,
        text: post.sourceContent.body?.text ?? '',
        format: post.sourceContent.body?.format ?? 'plain_text',
        media: post.sourceContent.media,
        channelIds: editable.map(publication => publication.channelId),
        scheduledAt:
            editable.find(publication => publication.scheduledAt !== null)?.scheduledAt ?? null,
    }
}

export interface CompositionPublicationInput {
    readonly publicationId: string
    readonly expectedRevision: number
    readonly targetContent?: Readonly<Record<string, unknown>>
    readonly scheduledAt?: number
}

export interface CompositionPayload {
    readonly expectedSourceRevision: number
    readonly sourceContent: {
        readonly headline?: string
        readonly body: { readonly text: string; readonly format: PostTextFormat }
        readonly media: readonly SourceMediaRef[]
        readonly gif?: GifReference
    }
    readonly publications: readonly CompositionPublicationInput[]
}

/**
 * The composition save for the composer's current fields. Every editable
 * publication is listed against its loaded draft revision with the
 * edited source projected into its shape (see the module note), and a
 * time the person actually changed is sent only for publications that were
 * already scheduled (the endpoint reschedules those; it does not promote
 * drafts).
 */
export function buildCompositionPayload(input: {
    readonly post: SourcePostLike
    readonly publications: readonly PostEditPublication[]
    readonly title: string
    readonly text: string
    readonly format: PostTextFormat
    readonly media: readonly SourceMediaRef[]
    /** The media of a channel that has its own; undefined for one that follows the post. */
    readonly mediaOf?: (channelId: string) => readonly SourceMediaRef[] | undefined
    /** The post's GIF. Left out of a save, the server takes it off. */
    readonly gif: GifReference | null
    /** The time a publication moves to, or null when nobody changed it. */
    readonly newTimeOf: (publication: PostEditPublication) => number | null
    /** Writes the messages a channel has of its own in the content about to be saved. */
    readonly ownContent?: (
        channelId: string,
        content: Readonly<Record<string, unknown>>
    ) => Readonly<Record<string, unknown>>
}): CompositionPayload {
    const headline = input.title.trim()
    const sourceMedia: SourceMediaRef[] = input.media.map(ref => {
        const alt = ref.accessibilityText?.trim()
        return alt ? { assetId: ref.assetId, accessibilityText: alt } : { assetId: ref.assetId }
    })
    const sourceContent: CompositionPayload['sourceContent'] = {
        ...(headline.length > 0 ? { headline } : {}),
        body: { text: input.text.trim(), format: input.format },
        media: sourceMedia,
        ...(input.gif === null ? {} : { gif: input.gif }),
    }
    const oldMedia = input.post.sourceContent.media
    /** Without a word about it, a channel that already had its own media keeps them. */
    const mediaFor = ({ channelId, content }: PostEditPublication): readonly SourceMediaRef[] =>
        input.mediaOf !== undefined
            ? (input.mediaOf(channelId) ?? input.media)
            : hasOwnMedia(content, oldMedia)
              ? (contentMedia(content) ?? input.media)
              : input.media
    const oldText = input.post.sourceContent.body?.text ?? ''
    const oldHeadline = input.post.sourceContent.headline ?? input.post.title ?? ''
    return {
        expectedSourceRevision: input.post.sourceRevision,
        sourceContent,
        publications: input.publications
            .filter(publication => isEditablePublicationState(publication.state))
            .map(publication => {
                const projected =
                    publication.content === null
                        ? null
                        : projectEditedDraftContent(publication.content, {
                              oldText,
                              newText: sourceContent.body.text,
                              oldHeadline,
                              newHeadline: headline,
                              media: mediaFor(publication),
                              oldMedia,
                              ...(publication.profile === undefined
                                  ? {}
                                  : { profile: publication.profile }),
                          })
                const targetContent =
                    input.ownContent === undefined || publication.content === null
                        ? projected
                        : input.ownContent(publication.channelId, projected ?? publication.content)
                const newTime =
                    publication.state === 'scheduled' ? input.newTimeOf(publication) : null
                return {
                    publicationId: publication.id,
                    expectedRevision: publication.draftRevision,
                    ...(targetContent !== null ? { targetContent } : {}),
                    ...(newTime === null ? {} : { scheduledAt: newTime }),
                }
            }),
    }
}

/** Whether a save failure is the revision conflict the composer answers with a reload. */
export function isCompositionConflict(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false
    const record = error as { readonly status?: unknown; readonly code?: unknown }
    return record.status === 409 || record.code === 'write_conflict'
}

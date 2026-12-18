import type { Post, PublicationEditorState } from '@/lib/api'
import {
    applyPostToChannel,
    channelVersionFollowsSource,
    withChannelText,
} from '@/lib/channel-version-follow'
import { toDateTimeLocal } from '@/lib/date-time'
import { canEditPublication } from '@/lib/publication-lifecycle'
import { getTargetPreviewBody } from '@/lib/publication-preview'
import { providerForProfile } from '@/providers/registry'

import type { ExistingPostData } from './load-existing-post'
import {
    initialPostComposition,
    postSharedScopeId,
    type PostCompositionState,
    type PostGif,
} from './use-post-composition'

export function isCompositionChannelLocked(editor: PublicationEditorState, readOnly = false) {
    return (
        readOnly ||
        editor.channel.state !== 'active' ||
        !canEditPublication(editor.publication.state) ||
        (editor.threadMessages?.some(message =>
            ['confirmed', 'sending', 'ambiguous'].includes(message.state)
        ) ??
            false)
    )
}

/** Publication IDs identify tabs, including repeated destinations on the same channel. */
export function compositionFromPost(
    post: Post,
    editors: readonly PublicationEditorState[],
    timeZone: string,
    options: { readonly activePublicationId?: string; readonly readOnly?: boolean } = {}
): PostCompositionState {
    const activeId = editors.some(editor => editor.publication.id === options.activePublicationId)
        ? options.activePublicationId!
        : postSharedScopeId
    return initialPostComposition({
        postTitle: post.sourceContent.headline ?? '',
        sourceFormat: post.sourceContent.body?.format ?? 'plain_text',
        sourceLanguage: post.sourceContent.language ?? '',
        postContent: post.sourceContent.body?.text ?? '',
        sourceMedia: [...post.sourceContent.media],
        sourceGif: gifOf(post.sourceContent),
        activeContentScopeId: activeId,
        activePublicationTabId: activeId,
        customizedTargetIds: new Set(editors.map(editor => editor.publication.id)),
        publicationTargets: editors.map(editor => {
            const locked = isCompositionChannelLocked(editor, options.readOnly)
            const base = locked
                ? (editor.selectedTarget?.content ?? editor.draft.content)
                : editor.draft.content
            const profile = locked
                ? (editor.selectedTargetProfile ?? editor.profile).profile
                : editor.profile.profile
            const edit = editor.remoteEditContent
            const text = edit?.text === undefined ? base : withChannelText(profile, base, edit.text)
            const content = edit
                ? (providerForProfile(profile)?.projectRemoteEdit?.(text, edit) ?? text)
                : text
            return {
                id: editor.publication.id,
                channelId: editor.channel.id,
                content: getTargetPreviewBody(profile, content),
                contentDocument: content,
                customized: !channelVersionFollowsSource(profile, post.sourceContent, content),
                locked,
                deliveryMode: editor.publication.deliveryMode,
                scheduledAt: toDateTimeLocal(editor.publication.scheduledAt, timeZone),
            }
        }),
    })
}

export function compositionSource(
    state: PostCompositionState,
    base: Post['sourceContent']
): Post['sourceContent'] {
    const {
        body: _body,
        headline: _headline,
        language: _language,
        gif: _gif,
        ...rest
    } = base as Post['sourceContent'] & { readonly gif?: PostGif }
    return {
        ...rest,
        ...(state.postContent === ''
            ? {}
            : {
                  body: {
                      format: state.sourceFormat ?? base.body?.format ?? 'plain_text',
                      text: state.postContent,
                  },
              }),
        ...(state.postTitle === '' ? {} : { headline: state.postTitle }),
        ...((state.sourceLanguage ?? base.language)
            ? { language: state.sourceLanguage ?? base.language }
            : {}),
        ...(state.sourceGif == null ? {} : { gif: state.sourceGif }),
        media: state.sourceMedia,
    }
}

/** The domain rule for a post: some text or at least one media attachment. */
export function sourceHasContent(source: Post['sourceContent']) {
    return source.body !== undefined || source.media.length > 0 || gifOf(source) !== null
}

/** The post's GIF, read through the one shape the composer understands. */
export function gifOf(source: Post['sourceContent']): PostGif | null {
    const gif = (source as { readonly gif?: PostGif }).gif
    return gif === undefined ? null : gif
}

/** Project following channels together, preserving channel-only fields and custom media. */
export function compositionChannelContent(
    state: PostCompositionState,
    editor: PublicationEditorState
) {
    const target = state.publicationTargets.find(target => target.id === editor.publication.id)
    if (!target) return editor.draft.content
    const document = target.contentDocument ?? editor.draft.content
    if (target.locked) return document
    const source = compositionSource(state, editor.post.sourceContent)
    if (!target.customized)
        return applyPostToChannel(editor.profile.profile, source, document) ?? document
    return withChannelText(editor.profile.profile, document, target.content)
}

export function channelHasPendingChanges(editor: PublicationEditorState) {
    return (
        editor.selectedTarget === null ||
        editor.draft.profileVersionId !== editor.selectedTarget.profileVersionId ||
        JSON.stringify(editor.draft.content) !== JSON.stringify(editor.selectedTarget.content)
    )
}

/** JSON with sorted keys: the server stores channel content canonically, so key order differs. */
export function stableJson(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
    if (value !== null && typeof value === 'object') {
        return `{${Object.keys(value)
            .filter(key => (value as Record<string, unknown>)[key] !== undefined)
            .sort()
            .map(
                key =>
                    `${JSON.stringify(key)}:${stableJson((value as Record<string, unknown>)[key])}`
            )
            .join(',')}}`
    }
    return JSON.stringify(value) ?? 'null'
}

export function pendingChannelIds(state: PostCompositionState, data: ExistingPostData) {
    return new Set(
        data.editors
            .filter(editor => {
                const target = state.publicationTargets.find(
                    item => item.id === editor.publication.id
                )
                return (
                    target &&
                    !target.locked &&
                    editor.publication.state !== 'draft' &&
                    (channelHasPendingChanges(editor) ||
                        stableJson(compositionChannelContent(state, editor)) !==
                            stableJson(editor.draft.content))
                )
            })
            .map(editor => editor.publication.id)
    )
}

export function revisionMoved(base: ExistingPostData, next: ExistingPostData) {
    return (
        next.post.sourceRevision > base.post.sourceRevision ||
        next.editors.some(editor => {
            const known = base.editors.find(item => item.publication.id === editor.publication.id)
            return (
                known !== undefined &&
                (editor.draft.revision > known.draft.revision ||
                    (editor.selectedTarget?.sequence ?? 0) > (known.selectedTarget?.sequence ?? 0))
            )
        })
    )
}

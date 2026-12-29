import type { PublicationEditorState } from '@/lib/api'
import { isGifReference } from '@/lib/publication-recovery'

import { initialPostComposition, type PostCompositionState } from './use-post-composition'

export interface PostRecovery {
    readonly serialized?: string
    readonly key: string
    readonly state: PostCompositionState
    readonly savedAt: number
    readonly profileVersionIds: Readonly<Record<string, string>>
    /** The server revisions this text was written over; absent in copies kept before 0.12. */
    readonly base?: string
}

/** Names the exact server state a text starts from: the post and each channel draft. */
export function compositionBase(
    post: { readonly sourceRevision: number },
    editors: readonly PublicationEditorState[]
) {
    return [
        post.sourceRevision,
        ...editors.map(editor => `${editor.publication.id}:${editor.draft.revision}`).toSorted(),
    ].join('|')
}

type RecoveryStorage = Pick<Storage, 'getItem'>

export function postCompositionRecoveryKey(projectId: string, postId: string, userId: string) {
    return `postdot:post-composition:v1:${encodeURIComponent(userId)}:${encodeURIComponent(projectId)}:${encodeURIComponent(postId)}`
}

export function serializePostRecovery(
    state: PostCompositionState,
    base: string,
    editors: readonly PublicationEditorState[],
    timeZone: string
) {
    return JSON.stringify({
        version: 1,
        base,
        timeZone,
        savedAt: Date.now(),
        profileVersionIds: Object.fromEntries(
            editors.map(editor => [editor.publication.id, editor.draft.profileVersionId])
        ),
        state: { ...state, customizedTargetIds: [...state.customizedTargetIds] },
    })
}

/** Read only the author-scoped crash copy. */
export function readPostRecoveries(
    storage: RecoveryStorage,
    key: string,
    timeZone: string
): PostRecovery[] {
    const results: PostRecovery[] = []
    const copy = readJson(storage, key)
    const current = copy?.value
    if (
        record(current) &&
        current.version === 1 &&
        current.timeZone === timeZone &&
        record(current.state) &&
        validState(current.state) &&
        record(current.profileVersionIds)
    ) {
        results.push({
            key,
            serialized: copy?.raw,
            savedAt: typeof current.savedAt === 'number' ? current.savedAt : 0,
            ...(typeof current.base === 'string' ? { base: current.base } : {}),
            state: initialPostComposition({
                ...current.state,
                customizedTargetIds: new Set(
                    Array.isArray(current.state.customizedTargetIds)
                        ? current.state.customizedTargetIds.filter(
                              (id): id is string => typeof id === 'string'
                          )
                        : []
                ),
            }),
            profileVersionIds: Object.fromEntries(
                Object.entries(current.profileVersionIds).filter(
                    (entry): entry is [string, string] => typeof entry[1] === 'string'
                )
            ),
        })
    }
    return results
}

export function recoveryMatchesProfiles(
    recovery: PostRecovery,
    editors: readonly PublicationEditorState[]
) {
    return Object.entries(recovery.profileVersionIds).every(
        ([id, version]) =>
            editors.find(editor => editor.publication.id === id)?.draft.profileVersionId === version
    )
}

/**
 * Whether the post was saved by someone since this text was started. Revisions decide, not
 * clocks: the copy is written again while a conflict is on screen, and clocks differ.
 */
export function recoveryIsOutdated(
    recovery: PostRecovery,
    post: { readonly sourceRevision: number; readonly updatedAt: number },
    editors: readonly PublicationEditorState[]
) {
    if (recovery.base !== undefined) return recovery.base !== compositionBase(post, editors)
    return (
        recovery.savedAt <
        Math.max(post.updatedAt, ...editors.map(editor => editor.draft.updatedAt))
    )
}

/** Restore text without replacing current delivery settings or locked content. */
export function restorePostRecovery(
    current: PostCompositionState,
    recovery: PostRecovery
): PostCompositionState {
    return {
        ...current,
        postTitle: recovery.state.postTitle,
        postContent: recovery.state.postContent,
        sourceMedia: recovery.state.sourceMedia,
        sourceGif: recovery.state.sourceGif,
        sourceFormat: recovery.state.sourceFormat,
        sourceLanguage: recovery.state.sourceLanguage,
        publicationTargets: current.publicationTargets.map(target => {
            const local = recovery.state.publicationTargets.find(item => item.id === target.id)
            return target.locked || !local
                ? target
                : {
                      ...target,
                      content: local.content,
                      contentDocument: local.contentDocument,
                      customized: local.customized,
                  }
        }),
        activeContentScopeId: current.activeContentScopeId,
        activePublicationTabId: current.activePublicationTabId,
    }
}

function readJson(storage: RecoveryStorage, key: string) {
    try {
        const raw = storage.getItem(key) ?? 'null'
        return { raw, value: JSON.parse(raw) as unknown }
    } catch {
        return null
    }
}
function record(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
}
function validState(
    value: Record<string, unknown>
): value is Record<string, unknown> & PostCompositionState {
    return (
        typeof value.postTitle === 'string' &&
        typeof value.postContent === 'string' &&
        (value.sourceGif == null || isGifReference(value.sourceGif)) &&
        Array.isArray(value.sourceMedia) &&
        value.sourceMedia.every(item => record(item) && typeof item.assetId === 'string') &&
        Array.isArray(value.publicationTargets) &&
        value.publicationTargets.every(
            target =>
                record(target) &&
                typeof target.id === 'string' &&
                typeof target.channelId === 'string' &&
                typeof target.content === 'string' &&
                typeof target.scheduledAt === 'string' &&
                ['manual', 'automatic'].includes(String(target.deliveryMode)) &&
                (target.contentDocument === undefined || record(target.contentDocument))
        )
    )
}

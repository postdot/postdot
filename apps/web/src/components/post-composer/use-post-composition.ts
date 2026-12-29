import type { GifProvider } from '@postdot/core'
import { useCallback, useEffect, useMemo, useRef, useState, type SetStateAction } from 'react'

import { documentThreadMessages } from '@/lib/composer-thread'
import type { DeliveryMode, PublicationTargetDraft } from '@/lib/publication-authoring'
import type { MediaSelection } from '@/lib/target-media'

export const postSharedScopeId = 'shared'

/**
 * The provider GIF this post carries, exactly as the picker described it.
 *
 * It is a reference, not a file: each channel's copy decides whether the GIF becomes a link
 * or an upload at publish time, and nothing is downloaded while the post is being written.
 */
export interface PostGif {
    readonly provider: GifProvider
    readonly id: string
    readonly url: string
    readonly title: string
    readonly previewUrl: string
    readonly width?: number
    readonly height?: number
}

export interface PostCompositionTarget extends PublicationTargetDraft {
    readonly contentDocument?: Readonly<Record<string, unknown>>
    readonly customized: boolean
    readonly locked?: boolean
}

export interface PostCompositionState {
    readonly sourceFormat?: 'plain_text' | 'markdown'
    readonly sourceLanguage?: string
    readonly postTitle: string
    readonly postContent: string
    readonly sourceMedia: MediaSelection[]
    /**
     * The post's GIF, or null when it carries none. Absent reads as none, so a composition
     * restored from a recovery snapshot simply has no GIF rather than a broken one.
     */
    readonly sourceGif?: PostGif | null
    readonly publicationTagIds: string[]
    readonly publicationTargets: PostCompositionTarget[]
    readonly defaultDeliveryMode: DeliveryMode
    readonly defaultScheduledAt: string
    readonly publishNow?: boolean
    /** Delivery overrides are independent of channel text customization. */
    readonly customizedTargetIds: Set<string>
    readonly activePublicationTabId: string
    readonly activeContentScopeId: string
}

export type PostCompositionInitialState = Partial<
    Omit<PostCompositionState, 'publicationTargets'>
> & {
    readonly publicationTargets?: (PublicationTargetDraft & {
        readonly contentDocument?: Readonly<Record<string, unknown>>
        readonly customized?: boolean
        readonly locked?: boolean
    })[]
}

export function initialPostComposition(initial: PostCompositionInitialState): PostCompositionState {
    const targets = (initial.publicationTargets ?? []).map(target => ({
        ...target,
        customized: target.customized ?? target.content.trim() !== '',
    }))
    const scope = targets.find(target => target.content.trim() !== '')?.id ?? postSharedScopeId
    return {
        postTitle: '',
        postContent: '',
        sourceMedia: [],
        sourceGif: null,
        publicationTagIds: [],
        defaultDeliveryMode: targets[0]?.deliveryMode ?? 'manual',
        defaultScheduledAt: targets[0]?.scheduledAt ?? '',
        customizedTargetIds: new Set(),
        activePublicationTabId: scope,
        activeContentScopeId: scope,
        ...initial,
        publicationTargets: targets,
    }
}

export type PostCompositionAction =
    | {
          readonly type: 'targetDocument'
          readonly targetId: string
          readonly document: Readonly<Record<string, unknown>>
          readonly content: string
          readonly customized: boolean
      }
    | { readonly type: 'editText'; readonly scopeId: string; readonly content: string }
    | { readonly type: 'resetText'; readonly targetId: string }
    | { readonly type: 'removeTarget'; readonly targetId: string }
    | { readonly type: 'addTarget'; readonly target: PostCompositionTarget }
    | { readonly type: 'selectScope'; readonly scopeId: string }
    | { readonly type: 'sourceGif'; readonly gif: PostGif | null }
    | { readonly type: 'changeTargets'; readonly targets: PublicationTargetDraft[] }
    | { readonly type: 'defaultDelivery'; readonly deliveryMode: DeliveryMode }
    | { readonly type: 'defaultSchedule'; readonly scheduledAt: string }
    | {
          readonly type: 'customizeDelivery'
          readonly targetId: string
          readonly customized: boolean
      }

/** Pure transitions shared by create and edit workflows, independent of persistence. */
export function reducePostComposition(
    state: PostCompositionState,
    action: PostCompositionAction
): PostCompositionState {
    const targetId = 'targetId' in action ? action.targetId : undefined
    if (targetId !== undefined && state.publicationTargets.find(t => t.id === targetId)?.locked)
        return state
    switch (action.type) {
        case 'targetDocument': {
            // The document is where the split writes its replies, so the target carries them
            // from here: the create payload, the autosaved draft and the editor all read the
            // same list instead of each guessing at the document (QA N2).
            const thread = documentThreadMessages(action.document)
            return {
                ...state,
                publicationTargets: state.publicationTargets.map(target =>
                    target.id === action.targetId
                        ? {
                              ...target,
                              contentDocument: action.document,
                              content: action.content,
                              customized: action.customized,
                              thread: thread.length > 0 ? thread : undefined,
                          }
                        : target
                ),
            }
        }
        case 'editText': {
            if (action.scopeId === postSharedScopeId)
                return { ...state, postContent: action.content }
            const target = state.publicationTargets.find(t => t.id === action.scopeId)
            if (!target || target.locked) return state
            return {
                ...state,
                publicationTargets: state.publicationTargets.map(t =>
                    t.id === action.scopeId
                        ? { ...t, content: action.content, customized: true }
                        : t
                ),
            }
        }
        case 'resetText':
            return {
                ...state,
                publicationTargets: state.publicationTargets.map(t =>
                    t.id === action.targetId ? { ...t, content: '', customized: false } : t
                ),
            }
        case 'removeTarget':
            return {
                ...state,
                publicationTargets: state.publicationTargets.filter(t => t.id !== action.targetId),
                activeContentScopeId:
                    state.activeContentScopeId === action.targetId
                        ? postSharedScopeId
                        : state.activeContentScopeId,
                activePublicationTabId:
                    state.activePublicationTabId === action.targetId
                        ? postSharedScopeId
                        : state.activePublicationTabId,
            }
        case 'addTarget':
            if (state.publicationTargets.some(t => t.channelId === action.target.channelId))
                return state
            return {
                ...state,
                publicationTargets: [
                    ...state.publicationTargets.filter(t => t.channelId !== ''),
                    action.target,
                ],
            }
        case 'changeTargets':
            return {
                ...state,
                publishNow:
                    state.publishNow &&
                    !action.targets.some(target =>
                        state.publicationTargets.some(
                            previous =>
                                !previous.locked &&
                                previous.id === target.id &&
                                previous.scheduledAt !== target.scheduledAt
                        )
                    ),
                publicationTargets: [
                    ...action.targets.map(target => {
                        const previous = state.publicationTargets.find(t => t.id === target.id)
                        if (previous?.locked) return previous
                        return {
                            ...previous,
                            ...target,
                            customized: previous?.customized ?? target.content.trim() !== '',
                        }
                    }),
                    ...state.publicationTargets.filter(
                        target =>
                            target.locked && !action.targets.some(next => next.id === target.id)
                    ),
                ],
            }
        case 'selectScope':
            if (
                action.scopeId !== postSharedScopeId &&
                !state.publicationTargets.some(t => t.id === action.scopeId)
            )
                return state
            return {
                ...state,
                activeContentScopeId: action.scopeId,
                activePublicationTabId: action.scopeId,
            }
        case 'sourceGif':
            return { ...state, sourceGif: action.gif }
        case 'defaultDelivery':
            return {
                ...state,
                defaultDeliveryMode: action.deliveryMode,
                publicationTargets: state.publicationTargets.map(t =>
                    t.locked || state.customizedTargetIds.has(t.id)
                        ? t
                        : { ...t, deliveryMode: action.deliveryMode }
                ),
            }
        case 'defaultSchedule':
            return {
                ...state,
                publishNow: false,
                defaultScheduledAt: action.scheduledAt,
                publicationTargets: state.publicationTargets.map(t =>
                    t.locked || state.customizedTargetIds.has(t.id)
                        ? t
                        : { ...t, scheduledAt: action.scheduledAt }
                ),
            }
        case 'customizeDelivery': {
            const customizedTargetIds = new Set(state.customizedTargetIds)
            if (action.customized) customizedTargetIds.add(action.targetId)
            else customizedTargetIds.delete(action.targetId)
            return {
                ...state,
                customizedTargetIds,
                publicationTargets: action.customized
                    ? state.publicationTargets
                    : state.publicationTargets.map(t =>
                          t.id === action.targetId
                              ? {
                                    ...t,
                                    deliveryMode: state.defaultDeliveryMode,
                                    scheduledAt: state.defaultScheduledAt,
                                }
                              : t
                      ),
            }
        }
    }
}

export function postScopeText(state: PostCompositionState, scopeId: string): string {
    const target = state.publicationTargets.find(t => t.id === scopeId)
    return target && (target.customized || target.locked) ? target.content : state.postContent
}

function resolveUpdate<T>(value: SetStateAction<T>, current: T): T {
    return typeof value === 'function' ? (value as (previous: T) => T)(current) : value
}

/** Initial state can be a blank composition or an existing post. No API or recovery effects. */
export function usePostComposition(
    initial: PostCompositionInitialState | (() => PostCompositionInitialState)
) {
    const [state, setState] = useState(() =>
        initialPostComposition(typeof initial === 'function' ? initial() : initial)
    )
    const dispatch = useCallback(
        (action: PostCompositionAction) =>
            setState(current => reducePostComposition(current, action)),
        []
    )
    const onPostTitleChange = useCallback(
        (value: SetStateAction<string>) =>
            setState(current => ({
                ...current,
                postTitle: resolveUpdate(value, current.postTitle),
            })),
        []
    )
    const onPostContentChange = useCallback(
        (value: SetStateAction<string>) =>
            setState(current => ({
                ...current,
                postContent: resolveUpdate(value, current.postContent),
            })),
        []
    )
    const onSourceMediaChange = useCallback(
        (value: SetStateAction<MediaSelection[]>) =>
            setState(current => ({
                ...current,
                sourceMedia: resolveUpdate(value, current.sourceMedia),
            })),
        []
    )
    const onSourceGifChange = useCallback(
        (gif: PostGif | null) => setState(current => ({ ...current, sourceGif: gif })),
        []
    )
    const onPublicationTagIdsChange = useCallback(
        (value: SetStateAction<string[]>) =>
            setState(current => ({
                ...current,
                publicationTagIds: resolveUpdate(value, current.publicationTagIds),
            })),
        []
    )
    const onPublicationTargetsChange = useCallback(
        (value: SetStateAction<PublicationTargetDraft[]>) =>
            setState(current =>
                reducePostComposition(current, {
                    type: 'changeTargets',
                    targets: resolveUpdate(value, current.publicationTargets),
                })
            ),
        []
    )
    const previousTargetIds = useRef(new Set(state.publicationTargets.map(t => t.id)))
    const restoreComposition = useCallback((next: PostCompositionInitialState) => {
        const restored = initialPostComposition(next)
        // Restored channels already have a shared schedule and their own overrides.
        previousTargetIds.current = new Set(restored.publicationTargets.map(target => target.id))
        setState(restored)
    }, [])
    const customizedContentTargetIds = useMemo(
        () => new Set(state.publicationTargets.filter(t => t.customized).map(t => t.id)),
        [state.publicationTargets]
    )
    const activeContentTarget = state.publicationTargets.find(
        t => t.id === state.activeContentScopeId
    )
    const activeTarget = state.publicationTargets.find(t => t.id === state.activePublicationTabId)
    const resolvedActiveContentScopeId = activeContentTarget?.id ?? postSharedScopeId
    const activeContentTargetUsesSharedContent =
        activeContentTarget === undefined ||
        (!activeContentTarget.customized && !activeContentTarget.locked)
    const activeText = postScopeText(state, resolvedActiveContentScopeId)
    useEffect(() => {
        const nextTargetIds = new Set(state.publicationTargets.map(t => t.id))
        const preserved = [...previousTargetIds.current].some(id => nextTargetIds.has(id))
        const first = state.publicationTargets[0]
        if (!preserved && first)
            setState(current => ({
                ...current,
                defaultDeliveryMode: first.deliveryMode,
                defaultScheduledAt: first.scheduledAt,
                publishNow: false,
                customizedTargetIds: new Set(),
            }))
        else {
            // The shared choice reads "by hand" only while nothing under it leaves by itself.
            setState(current =>
                current.defaultDeliveryMode === 'manual' &&
                current.publicationTargets.some(
                    target =>
                        target.deliveryMode === 'automatic' &&
                        !target.locked &&
                        !current.customizedTargetIds.has(target.id)
                )
                    ? { ...current, defaultDeliveryMode: 'automatic' }
                    : current
            )
        }
        previousTargetIds.current = nextTargetIds
    }, [state.publicationTargets])
    useEffect(() => {
        setState(current => {
            const valid = (id: string) =>
                id === postSharedScopeId ||
                current.publicationTargets.some(t => t.id === id && t.channelId !== '')
            if (valid(current.activeContentScopeId) && valid(current.activePublicationTabId))
                return current
            return {
                ...current,
                activeContentScopeId: valid(current.activeContentScopeId)
                    ? current.activeContentScopeId
                    : postSharedScopeId,
                activePublicationTabId: valid(current.activePublicationTabId)
                    ? current.activePublicationTabId
                    : postSharedScopeId,
            }
        })
    }, [state.publicationTargets])
    return {
        ...state,
        customizedContentTargetIds,
        activeContentTarget,
        activeTarget,
        resolvedActiveContentScopeId,
        activeContentTargetUsesSharedContent,
        activeText,
        onPostTitleChange,
        onPostContentChange,
        onSourceMediaChange,
        onSourceGifChange,
        onPublicationTagIdsChange,
        onPublicationTargetsChange,
        restoreComposition,
        setTargetDocument: (
            targetId: string,
            document: Readonly<Record<string, unknown>>,
            content: string,
            customized = true
        ) => dispatch({ type: 'targetDocument', targetId, document, content, customized }),
        selectContentScope: (scopeId: string) => dispatch({ type: 'selectScope', scopeId }),
        editScopeText: (scopeId: string, content: string) =>
            dispatch({ type: 'editText', scopeId, content }),
        editActiveText: (content: string) =>
            dispatch({ type: 'editText', scopeId: resolvedActiveContentScopeId, content }),
        useSharedTargetContent: (targetId: string) => dispatch({ type: 'resetText', targetId }),
        removeTarget: (targetId: string) => dispatch({ type: 'removeTarget', targetId }),
        addTarget: (target: PostCompositionTarget) => dispatch({ type: 'addTarget', target }),
        handleDefaultDeliveryModeChange: (deliveryMode: DeliveryMode) =>
            dispatch({ type: 'defaultDelivery', deliveryMode }),
        handleDefaultScheduledAtChange: (scheduledAt: string) =>
            dispatch({ type: 'defaultSchedule', scheduledAt }),
        handleTargetCustomizationChange: (targetId: string, customized: boolean) =>
            dispatch({ type: 'customizeDelivery', targetId, customized }),
    }
}

export type PostComposition = ReturnType<typeof usePostComposition>

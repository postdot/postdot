import { toast } from '@postdot/ui/components/toast'
import { useCallback, useEffect, useRef, useState } from 'react'

import type { PublicationEditorSaveState } from '@/components/publication-editor-status'
import { api, ApiError, formatApiError, type PublicationEditorState } from '@/lib/api'
import { parseDateTimeLocal, toDateTimeLocal, dateTimeLocalErrorMessage } from '@/lib/date-time'
import { useLanguage } from '@/lib/i18n'
import type { ProjectAccessStatus } from '@/lib/project-access-verification'
import { getTargetPreviewBody } from '@/lib/publication-preview'
import { isActiveChannelProfilePromotionError } from '@/lib/publication-promotion'
import * as m from '@/paraglide/messages.js'

import {
    applyCompositionChannels,
    discardCompositionChanges,
    type ChannelApplyResult,
} from './apply-post-composition'
import {
    compositionChannelContent,
    compositionFromPost,
    compositionSource,
    channelHasPendingChanges,
    isCompositionChannelLocked,
    sourceHasContent,
} from './existing-post-composition'
import { loadExistingPost, type ExistingPostData } from './load-existing-post'
import {
    postCompositionRecoveryKey,
    readPostRecoveries,
    serializePostRecovery,
    recoveryMatchesProfiles,
    restorePostRecovery,
} from './post-composition-recovery'
import { usePostComposition, type PostCompositionState } from './use-post-composition'

export { loadExistingPost, type ExistingPostData }

/** JSON with sorted keys: the server stores channel content canonically, so key order differs. */
function stableJson(value: unknown): string {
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

export function compositionFingerprint(state: PostCompositionState, data: ExistingPostData) {
    return stableJson({
        source: compositionSource(state, data.post.sourceContent),
        targets: data.editors
            .filter(
                editor =>
                    !state.publicationTargets.find(target => target.id === editor.publication.id)
                        ?.locked
            )
            .map(editor => [editor.publication.id, compositionChannelContent(state, editor)]),
    })
}

function serverFingerprint(data: ExistingPostData, readOnly: boolean, timeZone: string) {
    return compositionFingerprint(
        compositionFromPost(data.post, data.editors, timeZone, { readOnly }),
        data
    )
}

export function useExistingPostComposition({
    initialData,
    userId,
    projectId,
    timeZone,
    activePublicationId,
    readOnly,
    accessStatus,
    accessEpoch,
    onAccessRefused,
    onAccessReconciled,
    getAccessEpoch,
}: {
    readonly userId?: string
    readonly initialData: ExistingPostData
    readonly projectId: string
    readonly timeZone: string
    readonly activePublicationId?: string
    readonly readOnly: boolean
    readonly accessStatus: ProjectAccessStatus
    readonly accessEpoch: number
    readonly onAccessRefused: () => void
    readonly getAccessEpoch: () => number
    readonly onAccessReconciled: (succeeded: boolean) => void
}) {
    const { locale } = useLanguage()
    const [data, setData] = useState(initialData)
    const composition = usePostComposition(() =>
        compositionFromPost(initialData.post, initialData.editors, timeZone, {
            activePublicationId,
            readOnly,
        })
    )
    // The route names the channel to show. After a move or a duplicate the new publication
    // arrives with the next data load, so its tab is selected once it exists.
    const selectedRoutePublication = useRef<string | null>(null)
    const routeTargetLoaded = composition.publicationTargets.some(
        target => target.id === activePublicationId
    )
    useEffect(() => {
        if (!activePublicationId || !routeTargetLoaded) return
        if (selectedRoutePublication.current === activePublicationId) return
        selectedRoutePublication.current = activePublicationId
        composition.selectContentScope(activePublicationId)
    }, [activePublicationId, routeTargetLoaded])
    const [saveState, setSaveState] = useState<PublicationEditorSaveState>('saved')
    const [message, setMessage] = useState<string | null>(null)
    const [sourceRequired, setSourceRequired] = useState(false)
    const [passive, setPassive] = useState(false)
    const [saving, setSaving] = useState(false)
    // A write that failed for a passing reason (network, server unavailable) is tried again;
    // each failure bumps the tick so the retry timer restarts.
    const [retryTick, setRetryTick] = useState(0)
    const retryable = useRef(false)
    const [applying, setApplying] = useState(false)
    const applyingRef = useRef(false)
    const [applyResults, setApplyResults] = useState<Record<string, ChannelApplyResult>>({})
    const uncertain = useRef(new Set<string>())
    const recoveryKey = postCompositionRecoveryKey(projectId, initialData.post.id, userId ?? '')
    const lastRecoveryWrite = useRef<string | null>(null)
    const [recovery] = useState(() =>
        userId && !readOnly
            ? readPostRecoveries(localStorage, recoveryKey, timeZone).find(candidate => {
                  const latest = Math.max(
                      initialData.post.updatedAt,
                      ...initialData.editors.map(editor => editor.draft.updatedAt)
                  )
                  return (
                      candidate.savedAt >= latest &&
                      recoveryMatchesProfiles(candidate, initialData.editors) &&
                      compositionFingerprint(candidate.state, initialData) !==
                          serverFingerprint(initialData, readOnly, timeZone)
                  )
              })
            : undefined
    )
    const restoredRecovery = useRef(false)
    const [sessionEnded, setSessionEnded] = useState<'session' | 'account' | null>(null)
    const paused = useRef(false)
    const [conflictData, setConflictData] = useState<ExistingPostData | null>(null)
    const acknowledgedEpoch = useRef<number | null>(null)
    const current = useRef({
        data,
        composition,
        readOnly,
        accessStatus,
        accessEpoch,
        saveState,
    })
    current.current = {
        data,
        composition,
        readOnly,
        accessStatus,
        accessEpoch,
        saveState,
    }
    const settingsBusy = useRef(false)
    const [changingSettings, setChangingSettings] = useState(false)
    const unacknowledgedSave = useRef<{
        readonly sourceRevision: number
        readonly sourceContent: unknown
        readonly targets: readonly {
            publicationId: string
            expectedRevision: number
            targetContent: unknown
        }[]
    } | null>(null)
    const request = useRef<Promise<boolean> | null>(null)
    const dirty =
        compositionFingerprint(composition, data) !== serverFingerprint(data, readOnly, timeZone)
    const pendingIds = pendingChannelIds(composition, data)
    const draftIds = changedDraftIds(composition, data)
    const dirtyRef = useRef(dirty || pendingIds.size > 0)
    dirtyRef.current = dirty || pendingIds.size > 0
    const mounted = useRef(true)
    useEffect(() => {
        mounted.current = true
        return () => {
            mounted.current = false
        }
    }, [])
    const validEpoch = (epoch: number) =>
        mounted.current && current.current.accessEpoch === epoch && getAccessEpoch() === epoch
    function reportError(error: unknown) {
        if (
            error instanceof ApiError &&
            (error.status === 401 || error.code === 'account_changed')
        ) {
            paused.current = true
            setSessionEnded(error.status === 401 ? 'session' : 'account')
            return true
        }
        if (error instanceof ApiError && (error.status === 403 || error.status === 404))
            onAccessRefused()
        return false
    }
    function persistRecovery(state: PostCompositionState) {
        if (!userId || paused.current) return
        try {
            const serialized = serializePostRecovery(state, current.current.data.editors, timeZone)
            localStorage.setItem(recoveryKey, serialized)
            lastRecoveryWrite.current = serialized
        } catch {
            /* Storage can be unavailable. */
        }
    }
    function adopt(next: ExistingPostData) {
        current.current = { ...current.current, data: next }
        setData(next)
        composition.restoreComposition(
            compositionFromPost(next.post, next.editors, timeZone, {
                activePublicationId: current.current.composition.activeContentScopeId,
                readOnly: current.current.readOnly,
            })
        )
        setSaveState('saved')
    }
    function clearRecovery() {
        try {
            if (
                lastRecoveryWrite.current !== null &&
                localStorage.getItem(recoveryKey) === lastRecoveryWrite.current
            )
                localStorage.removeItem(recoveryKey)
        } catch {
            /* Storage can be unavailable. */
        }
    }
    useEffect(() => {
        if (!recovery || restoredRecovery.current || accessStatus !== 'confirmed' || readOnly)
            return
        restoredRecovery.current = true
        const epoch = accessEpoch
        const before = current.current.composition
        const restored = restorePostRecovery(before, recovery)
        persistRecovery(restored)
        composition.restoreComposition(restored)
        const notice = toast.add({
            title: m.editor_restored_unsaved(),
            type: 'info',
            timeout: 10_000,
            actionProps: {
                children: m.common_undo(),
                onClick: () => {
                    if (
                        !validEpoch(epoch) ||
                        paused.current ||
                        current.current.accessStatus !== 'confirmed'
                    )
                        return
                    const latest = current.current
                    if (
                        compositionFingerprint(latest.composition, latest.data) !==
                        compositionFingerprint(restored, latest.data)
                    )
                        return
                    toast.close(notice)
                    clearRecovery()
                    composition.restoreComposition({
                        ...before,
                        activeContentScopeId: latest.composition.activeContentScopeId,
                        activePublicationTabId: latest.composition.activePublicationTabId,
                    })
                },
            },
        })
    }, [recovery, accessStatus, readOnly, accessEpoch])

    const flush = useCallback(
        async (
            includePending = false,
            replacement?: PostCompositionState,
            background = false
        ): Promise<boolean> => {
            if (request.current) {
                if (!(await request.current)) return false
                if (!includePending && !dirtyRef.current) return true
            }
            const before = replacement
                ? { ...current.current, composition: replacement }
                : current.current
            if (
                settingsBusy.current ||
                !validEpoch(before.accessEpoch) ||
                before.readOnly ||
                before.accessStatus !== 'confirmed' ||
                before.saveState === 'conflict' ||
                paused.current ||
                !userId
            )
                return false
            if (
                compositionFingerprint(before.composition, before.data) ===
                    serverFingerprint(before.data, before.readOnly, timeZone) &&
                !includePending
            )
                return true
            const ids = includePending
                ? new Set([
                      ...changedDraftIds(before.composition, before.data),
                      ...pendingChannelIds(before.composition, before.data),
                  ])
                : changedDraftIds(before.composition, before.data)
            const saveSource =
                includePending || pendingChannelIds(before.composition, before.data).size === 0
            const sourceContent = compositionSource(
                before.composition,
                before.data.post.sourceContent
            )
            const sourceChanged =
                saveSource &&
                stableJson(sourceContent) !== stableJson(before.data.post.sourceContent)
            if (sourceChanged && !sourceHasContent(sourceContent)) {
                // An empty post is a normal state while writing. It is kept here, unsaved, and only
                // refused inline when the person asks to save or schedule, never while typing.
                if (!background) setSourceRequired(true)
                return false
            }
            setSourceRequired(false)
            if (sourceChanged) {
                // Keep unaffected channel drafts aligned with an intentionally saved shared source.
                for (const target of before.composition.publicationTargets)
                    if (!target.locked) ids.add(target.id)
            }
            if (!sourceChanged && ids.size === 0) return true
            const epoch = before.accessEpoch
            setSaving(true)
            setSaveState('saving')
            const targets = before.data.editors
                .filter(editor => ids.has(editor.publication.id))
                .map(editor => ({
                    publicationId: editor.publication.id,
                    expectedRevision: editor.draft.revision,
                    targetContent: compositionChannelContent(before.composition, editor),
                }))
            const operation = (async () => {
                try {
                    const response = await api.savePostComposition(projectId, before.data.post.id, {
                        expectedUserId: userId,
                        includeSiblingEditors: sourceChanged,
                        expectedSourceRevision: before.data.post.sourceRevision,
                        ...(sourceChanged ? { sourceContent } : {}),
                        publications: targets,
                    })
                    if (!validEpoch(epoch)) return false
                    unacknowledgedSave.current = null
                    const next = {
                        ...before.data,
                        post: response.post,
                        publications: before.data.publications.map(publication => {
                            const editor = response.publications.find(
                                editor => editor.publication.id === publication.id
                            )
                            return editor
                                ? {
                                      ...publication,
                                      ...editor.publication,
                                      draftRevision: editor.draft.revision,
                                      draftSourceRevision: editor.draft.sourceRevision,
                                      draftReviewState: editor.draft.reviewState,
                                  }
                                : publication
                        }),
                        editors: before.data.editors.map(
                            editor =>
                                response.publications.find(
                                    next => next.publication.id === editor.publication.id
                                ) ?? { ...editor, post: response.post }
                        ),
                    }
                    // Keep edits typed after dispatch. Only the acknowledged base advances.
                    current.current = { ...current.current, data: next }
                    setData(next)
                    acknowledgedEpoch.current = epoch
                    setSaveState('saved')
                    setMessage(null)
                    setPassive(false)
                    return true
                } catch (error) {
                    if (!validEpoch(epoch)) return false
                    reportError(error)
                    retryable.current =
                        !(error instanceof ApiError) || error.status >= 500 || error.status === 429
                    if (retryable.current) {
                        unacknowledgedSave.current ??= {
                            sourceRevision: before.data.post.sourceRevision + Number(sourceChanged),
                            sourceContent: sourceChanged
                                ? sourceContent
                                : before.data.post.sourceContent,
                            targets,
                        }
                        setRetryTick(tick => tick + 1)
                    }
                    if (error instanceof ApiError && error.code === 'write_conflict') {
                        await checkConflict(before.data, epoch)
                        return false
                    }
                    setSaveState('error')
                    setMessage(formatApiError(error))
                    setPassive(false)
                    return false
                } finally {
                    request.current = null
                    if (mounted.current) setSaving(false)
                }
            })()
            request.current = operation
            return operation
        },
        [projectId, timeZone, onAccessRefused, userId, getAccessEpoch]
    )
    useEffect(() => {
        if (
            !dirty ||
            (pendingIds.size > 0 && draftIds.size === 0) ||
            readOnly ||
            accessStatus !== 'confirmed' ||
            sessionEnded ||
            saveState === 'conflict' ||
            (saveState === 'error' && !retryable.current) ||
            saving ||
            changingSettings ||
            applying
        )
            return
        const timer = window.setTimeout(
            () => void flush(false, undefined, true),
            saveState === 'error' ? 5000 : 650
        )
        return () => window.clearTimeout(timer)
    }, [
        retryTick,
        dirty,
        readOnly,
        accessStatus,
        saveState,
        saving,
        changingSettings,
        applying,
        sessionEnded,
        draftIds.size,
        pendingIds.size,
        flush,
        composition.sourceFormat,
        composition.sourceLanguage,
        composition.postContent,
        composition.postTitle,
        composition.sourceMedia,
        composition.publicationTargets,
    ])
    useEffect(() => {
        if (dirty && accessStatus === 'confirmed' && validEpoch(accessEpoch))
            persistRecovery(composition)
        // A confirmed epoch is required even for recovery cleanup.
    }, [
        dirty,
        data,
        accessStatus,
        accessEpoch,
        composition.sourceFormat,
        composition.sourceLanguage,
        composition.postContent,
        composition.postTitle,
        composition.sourceMedia,
        composition.publicationTargets,
    ])
    useEffect(() => {
        const state = current.current.composition
        const targets = state.publicationTargets.map(target => {
            const editor = current.current.data.editors.find(
                editor => editor.publication.id === target.id
            )
            return editor
                ? {
                      ...target,
                      locked: isCompositionChannelLocked(editor, readOnly),
                      scheduledAt: toDateTimeLocal(editor.publication.scheduledAt, timeZone),
                      deliveryMode: editor.publication.deliveryMode,
                  }
                : target
        })
        if (
            targets.some((target, index) => {
                const previous = state.publicationTargets[index]
                return (
                    target.locked !== previous?.locked ||
                    target.scheduledAt !== previous?.scheduledAt ||
                    target.deliveryMode !== previous?.deliveryMode
                )
            })
        )
            composition.restoreComposition({ ...state, publicationTargets: targets })
    }, [readOnly, data.editors])
    const contentStamp = compositionFingerprint(composition, data)
    const previousContent = useRef(contentStamp)
    useEffect(() => {
        if (previousContent.current !== contentStamp && saveState === 'error')
            setSaveState('local_only')
        previousContent.current = contentStamp
    }, [contentStamp, saveState])
    useEffect(() => {
        if (
            dirty ||
            paused.current ||
            accessStatus !== 'confirmed' ||
            acknowledgedEpoch.current !== accessEpoch ||
            getAccessEpoch() !== accessEpoch
        )
            return
        clearRecovery()
    }, [dirty, accessStatus, accessEpoch, data, recoveryKey, getAccessEpoch])
    const incomingStamp = JSON.stringify(initialData)
    const lastIncoming = useRef(incomingStamp)
    useEffect(() => {
        if (
            incomingStamp === lastIncoming.current ||
            saving ||
            changingSettings ||
            applying ||
            uncertain.current.size > 0 ||
            accessStatus !== 'confirmed'
        )
            return
        const base = current.current.data
        // A refetch that started before our own write can land after it. It is older than what
        // is acknowledged (a lower revision, or an application older than the one just made) and
        // must not replace it: adopting it would make the next fresh refetch look like a change
        // made elsewhere.
        if (
            initialData.post.sourceRevision < base.post.sourceRevision ||
            initialData.editors.some(incoming => {
                const known = base.editors.find(
                    editor => editor.publication.id === incoming.publication.id
                )
                return (
                    incoming.publication.updatedAt < (known?.publication.updatedAt ?? 0) ||
                    incoming.draft.revision < (known?.draft.revision ?? 0) ||
                    (incoming.selectedTarget?.sequence ?? 0) <
                        (known?.selectedTarget?.sequence ?? 0)
                )
            })
        )
            return
        lastIncoming.current = incomingStamp
        if (JSON.stringify(base) === incomingStamp) return
        if (paused.current) return
        // Our own save refreshes the list summaries (excerpt, last edit) after the editors it
        // acknowledged. That is not someone else's change: take it without a notice.
        if (
            JSON.stringify({ post: base.post, editors: base.editors }) ===
            JSON.stringify({ post: initialData.post, editors: initialData.editors })
        ) {
            current.current = { ...current.current, data: initialData }
            setData(initialData)
            return
        }
        if (dirtyRef.current) {
            if (revisionMoved(base, initialData) && !acknowledgeLostSave(base, initialData))
                showConflict(initialData)
            else {
                current.current = { ...current.current, data: initialData }
                setData(initialData)
            }
        } else {
            adopt(initialData)
            setMessage(m.editor_background_update())
            setPassive(true)
        }
    }, [incomingStamp, saving, changingSettings, applying, applyResults, accessStatus, initialData])

    function acknowledgeLostSave(base: ExistingPostData, next: ExistingPostData) {
        const attempt = unacknowledgedSave.current
        if (
            !attempt ||
            next.post.sourceRevision !== attempt.sourceRevision ||
            stableJson(next.post.sourceContent) !== stableJson(attempt.sourceContent) ||
            !attempt.targets.every(target => {
                const editor = next.editors.find(
                    item => item.publication.id === target.publicationId
                )
                return (
                    editor &&
                    editor.draft.revision === target.expectedRevision + 1 &&
                    stableJson(editor.draft.content) === stableJson(target.targetContent)
                )
            }) ||
            next.editors.some(editor => {
                const known = base.editors.find(
                    item => item.publication.id === editor.publication.id
                )
                if (!known) return false
                const included = attempt.targets.some(
                    target => target.publicationId === editor.publication.id
                )
                return (
                    editor.selectedTarget?.sequence !== known.selectedTarget?.sequence ||
                    (!included &&
                        editor.draft.revision !== known.draft.revision &&
                        (editor.draft.revision !== known.draft.revision + 1 ||
                            editor.draft.sourceRevision !== attempt.sourceRevision ||
                            stableJson(editor.draft.content) !== stableJson(known.draft.content)))
                )
            })
        )
            return false
        unacknowledgedSave.current = null
        current.current = { ...current.current, data: next }
        setData(next)
        acknowledgedEpoch.current = current.current.accessEpoch
        setSaveState('saved')
        setMessage(null)
        setPassive(false)
        return true
    }

    function showConflict(next: ExistingPostData) {
        unacknowledgedSave.current = null
        setConflictData(next)
        setSaveState('conflict')
    }

    async function checkConflict(base: ExistingPostData, epoch: number) {
        try {
            const fresh = await loadExistingPost(projectId, base.post.id, undefined, userId)
            if (!validEpoch(epoch)) return
            if (revisionMoved(base, fresh)) {
                if (!acknowledgeLostSave(base, fresh)) showConflict(fresh)
                return
            }
        } catch (error) {
            if (!validEpoch(epoch)) return
            reportError(error)
        }
        setSaveState('error')
        setMessage(m.editor_save_failed())
    }

    function resolveConflict(keepLocal: boolean) {
        if (!conflictData || current.current.accessStatus !== 'confirmed' || paused.current) return
        const before = current.current
        const server = compositionFromPost(conflictData.post, conflictData.editors, timeZone, {
            readOnly: before.readOnly,
            activePublicationId: before.composition.activeContentScopeId,
        })
        adopt(conflictData)
        if (keepLocal) {
            const changed = new Set([
                ...changedDraftIds(before.composition, before.data),
                ...pendingChannelIds(before.composition, before.data),
            ])
            const local = restorePostRecovery(server, {
                key: recoveryKey,
                savedAt: Date.now(),
                profileVersionIds: {},
                state: {
                    ...(stableJson(
                        compositionSource(before.composition, before.data.post.sourceContent)
                    ) === stableJson(before.data.post.sourceContent)
                        ? server
                        : before.composition),
                    publicationTargets: before.composition.publicationTargets.filter(
                        target =>
                            changed.has(target.id) &&
                            before.data.editors.find(editor => editor.publication.id === target.id)
                                ?.draft.profileVersionId ===
                                conflictData.editors.find(
                                    editor => editor.publication.id === target.id
                                )?.draft.profileVersionId
                    ),
                },
            })
            composition.restoreComposition(local)
        } else {
            clearRecovery()
        }
        setConflictData(null)
        setMessage(null)
    }
    const reconciledEpoch = useRef<number | null>(null)
    useEffect(() => {
        if (
            accessStatus !== 'reconciling' ||
            paused.current ||
            reconciledEpoch.current === accessEpoch
        )
            return
        reconciledEpoch.current = accessEpoch
        if (uncertain.current.size > 0) {
            onAccessReconciled(true)
            return
        }
        void (async () => {
            try {
                const fresh = await loadExistingPost(
                    projectId,
                    initialData.post.id,
                    undefined,
                    userId
                )
                if (!validEpoch(accessEpoch)) return
                const before = current.current.data
                if (!dirtyRef.current) {
                    adopt(fresh)
                    // The server state is confirmed for this epoch: nothing local is left.
                    acknowledgedEpoch.current = accessEpoch
                    setSaveState('saved')
                } else if (revisionMoved(before, fresh)) {
                    if (!acknowledgeLostSave(before, fresh)) showConflict(fresh)
                } else {
                    // A write refused during the suspension left an error; the server did not
                    // move, so the local work resumes and autosave writes it.
                    setSaveState('local_only')
                    setMessage(null)
                }
                onAccessReconciled(true)
            } catch {
                if (validEpoch(accessEpoch)) onAccessReconciled(false)
            }
        })()
    }, [accessStatus, accessEpoch, projectId, initialData.post.id, onAccessReconciled])
    async function reload() {
        if (current.current.accessStatus !== 'confirmed' || request.current || paused.current)
            return
        const epoch = current.current.accessEpoch
        const before = current.current.data
        setSaving(true)
        try {
            const fresh = await loadExistingPost(projectId, before.post.id, undefined, userId)
            if (!validEpoch(epoch)) return
            if (dirtyRef.current) {
                if (revisionMoved(before, fresh) && !acknowledgeLostSave(before, fresh))
                    showConflict(fresh)
            } else {
                adopt(fresh)
            }
        } catch (error) {
            if (validEpoch(epoch)) {
                reportError(error)
                setSaveState('error')
                setMessage(formatApiError(error))
            }
        } finally {
            if (mounted.current) setSaving(false)
        }
    }

    function acknowledgeEditor(next: PublicationEditorState) {
        const before = current.current.data
        const updated = {
            ...before,
            editors: before.editors.map(editor =>
                editor.publication.id === next.publication.id ? next : editor
            ),
            publications: before.publications.map(publication =>
                publication.id === next.publication.id
                    ? {
                          ...publication,
                          ...next.publication,
                          draftRevision: next.draft.revision,
                          draftSourceRevision: next.draft.sourceRevision,
                          draftReviewState: next.draft.reviewState,
                      }
                    : publication
            ),
        }
        current.current = { ...current.current, data: updated }
        setData(updated)
    }
    async function save(publicationId?: string) {
        if (
            applyingRef.current ||
            settingsBusy.current ||
            paused.current ||
            uncertain.current.size > 0 ||
            current.current.accessStatus !== 'confirmed' ||
            current.current.readOnly
        )
            return
        applyingRef.current = true
        setApplying(true)
        const epoch = current.current.accessEpoch
        try {
            // Wait for the active save, then flush the latest keystrokes before applying.
            if (!(await flush(true)) || !validEpoch(epoch)) return
            const before = current.current
            await applyCompositionChannels({
                editors: before.data.editors.filter(
                    editor =>
                        editor.publication.state !== 'draft' &&
                        (!publicationId || editor.publication.id === publicationId) &&
                        !uncertain.current.has(editor.publication.id)
                ),
                state: before.composition,
                timeZone,
                canContinue: () =>
                    validEpoch(epoch) &&
                    !paused.current &&
                    current.current.accessStatus === 'confirmed',
                apply: async editor =>
                    (
                        await api.promotePublicationDraft(
                            projectId,
                            editor.publication.id,
                            editor.draft.revision,
                            undefined,
                            userId
                        )
                    ).editor,
                onApplied: next => {
                    acknowledgeEditor(next)
                    setApplyResults(previous => ({
                        ...previous,
                        [next.publication.id]: { state: 'applied' },
                    }))
                },
                onFailure: (editor, error) => {
                    reportError(error)
                    if (error instanceof ApiError && error.code === 'write_conflict')
                        void checkConflict(before.data, epoch)
                    const unknown = !(error instanceof ApiError) || error.status >= 500
                    if (unknown) uncertain.current.add(editor.publication.id)
                    setApplyResults(previous => ({
                        ...previous,
                        [editor.publication.id]: {
                            state: unknown ? 'unconfirmed' : 'failed',
                            message: unknown
                                ? m.editor_application_unconfirmed()
                                : isActiveChannelProfilePromotionError(error)
                                  ? m.editor_promotion_active_profile_mismatch()
                                  : formatApiError(error),
                        },
                    }))
                },
            })
        } finally {
            applyingRef.current = false
            if (mounted.current) setApplying(false)
        }
    }
    async function checkApplication(publicationId: string) {
        const epoch = current.current.accessEpoch
        if (current.current.accessStatus !== 'confirmed' || paused.current) return
        try {
            const { editor } = await api.getPublicationEditor(projectId, publicationId, userId)
            if (!validEpoch(epoch)) return
            acknowledgeEditor(editor)
            uncertain.current.delete(publicationId)
            setApplyResults(previous => {
                const next = { ...previous }
                delete next[publicationId]
                return next
            })
        } catch (error) {
            if (validEpoch(epoch)) {
                reportError(error)
                setMessage(formatApiError(error))
            }
        }
    }
    async function discard() {
        const { composition: before, data: base, accessEpoch: epoch } = current.current
        if (
            !validEpoch(epoch) ||
            current.current.accessStatus !== 'confirmed' ||
            current.current.readOnly ||
            request.current ||
            applyingRef.current ||
            settingsBusy.current ||
            paused.current ||
            uncertain.current.size > 0
        )
            return

        const scheduled = base.editors.filter(editor => editor.publication.state !== 'draft')
        const draftContent = new Map(
            base.editors
                .filter(editor => editor.publication.state === 'draft')
                .map(editor => [editor.publication.id, compositionChannelContent(before, editor)])
        )
        const reset = discardCompositionChanges(before, scheduled, timeZone)
        const next = {
            ...reset,
            publicationTargets: reset.publicationTargets.map(target => {
                const content = draftContent.get(target.id)
                if (!content || target.locked) return target
                const editor = base.editors.find(item => item.publication.id === target.id)!
                if (stableJson(content) === stableJson(compositionChannelContent(reset, editor)))
                    return target
                return {
                    ...target,
                    content: getTargetPreviewBody(editor.profile.profile, content),
                    contentDocument: content,
                    customized: true,
                }
            }),
        }
        // A failed Apply may already have saved working text. Reset that text durably.
        if (
            scheduled.some(
                editor =>
                    editor.selectedTarget !== null &&
                    channelHasPendingChanges(editor) &&
                    !before.publicationTargets.find(target => target.id === editor.publication.id)
                        ?.locked
            )
        ) {
            if (!(await flush(true, next)) || !validEpoch(epoch)) return
        }
        composition.restoreComposition(next)
        acknowledgedEpoch.current = epoch
        setApplyResults({})
        setSaveState('saved')
        toast.add({
            title: m.editor_changes_discarded(),
            type: 'info',
        })
    }
    async function changeSettings(
        publicationId: string,
        patch: {
            readonly scheduledAt?: number | null
            readonly deliveryMode?: 'manual' | 'automatic'
        },
        undoFrom?: number
    ) {
        if (
            settingsBusy.current ||
            request.current ||
            applyingRef.current ||
            paused.current ||
            current.current.accessStatus !== 'confirmed' ||
            !validEpoch(current.current.accessEpoch) ||
            current.current.readOnly ||
            uncertain.current.has(publicationId) ||
            !userId
        )
            return
        const editor = current.current.data.editors.find(
            item => item.publication.id === publicationId
        )
        if (!editor || !['draft', 'scheduled'].includes(editor.publication.state)) return
        const previous = editor.publication
        if (undoFrom !== undefined && previous.updatedAt !== undoFrom) return
        if (
            Object.entries(patch).every(
                ([key, value]) => previous[key as keyof typeof patch] === value
            )
        )
            return
        const epoch = current.current.accessEpoch
        if (previous.state === 'draft' && patch.scheduledAt != null) {
            if (!(await flush()) || !validEpoch(epoch)) return
        }
        try {
            settingsBusy.current = true
            setChangingSettings(true)
            let next: PublicationEditorState
            if (
                previous.state === 'scheduled' &&
                patch.scheduledAt != null &&
                !patch.deliveryMode
            ) {
                const { publications } = await api.reschedulePublications(
                    projectId,
                    [publicationId],
                    patch.scheduledAt,
                    undefined,
                    userId,
                    previous.updatedAt
                )
                const publication = publications.find(item => item.id === publicationId)
                if (!publication) return
                next = { ...editor, publication }
            } else {
                const response = await api.promotePublicationDraft(
                    projectId,
                    publicationId,
                    current.current.data.editors.find(item => item.publication.id === publicationId)
                        ?.draft.revision ?? editor.draft.revision,
                    patch.scheduledAt,
                    userId,
                    {
                        expectedPublicationUpdatedAt: previous.updatedAt,
                        deliveryMode: patch.deliveryMode,
                    }
                )
                next = response.editor
            }
            if (!validEpoch(epoch)) return
            acknowledgeEditor(next)
            composition.onPublicationTargetsChange(targets =>
                targets.map(target =>
                    target.id === publicationId
                        ? {
                              ...target,
                              scheduledAt: toDateTimeLocal(next.publication.scheduledAt, timeZone),
                              deliveryMode: next.publication.deliveryMode,
                          }
                        : target
                )
            )
            if (undoFrom === undefined) {
                const at = next.publication.scheduledAt
                const notice = toast.add({
                    title:
                        patch.scheduledAt === null
                            ? m.publication_unscheduled()
                            : at === null
                              ? next.publication.deliveryMode === 'automatic'
                                  ? m.publication_new_automatic_publication()
                                  : m.publication_new_manual_publication()
                              : m.editor_scheduled_for({
                                    date: new Intl.DateTimeFormat(locale, {
                                        weekday: 'short',
                                        day: 'numeric',
                                        month: 'short',
                                        hour: '2-digit',
                                        minute: '2-digit',
                                        timeZone,
                                    }).format(at),
                                }),
                    type: 'success',
                    timeout: 10_000,
                    actionProps: {
                        children: m.common_undo(),
                        onClick: () => {
                            if (!validEpoch(epoch)) return
                            toast.close(notice)
                            const undo = patch.deliveryMode
                                ? { deliveryMode: previous.deliveryMode }
                                : { scheduledAt: previous.scheduledAt }
                            void changeSettings(publicationId, undo, next.publication.updatedAt)
                        },
                    },
                })
            }
        } catch (error) {
            if (!validEpoch(epoch)) return
            reportError(error)
            if (error instanceof ApiError && error.code === 'write_conflict') void reload()
            toast.add({ title: formatApiError(error), type: 'error' })
        } finally {
            settingsBusy.current = false
            if (mounted.current) setChangingSettings(false)
        }
    }
    function changeSchedule(publicationId: string, value: string) {
        try {
            const scheduledAt = scheduleTime(value, timeZone)
            void changeSettings(publicationId, { scheduledAt })
        } catch (error) {
            toast.add({ title: formatApiError(error), type: 'error' })
        }
    }

    return {
        data,
        composition,
        dirty,
        pendingIds,
        hasDrafts: data.editors.some(editor => editor.publication.state === 'draft'),
        draftSaving: draftIds.size > 0 || (dirty && pendingIds.size === 0) || saving,
        sessionEnded,
        reportError,
        conflictAt: conflictData ? changedRevisionTime(data, conflictData) : null,
        resolveConflict,
        changeSchedule,
        changeDeliveryMode: (id: string, deliveryMode: 'manual' | 'automatic') =>
            void changeSettings(id, { deliveryMode }),
        changingSettings,
        applyResults,
        applying,
        save,
        discard,
        checkApplication,
        saveState,
        message,
        /** The person tried to save an empty post; shown inline until the post has content. */
        sourceRequired:
            sourceRequired &&
            !sourceHasContent(compositionSource(composition, data.post.sourceContent)),
        passive,
        saving,
        flush,
        reload,
        setMessage,
        setData,
    }
}

function scheduleTime(value: string, timeZone: string): number | null {
    const parsed = parseDateTimeLocal(value, timeZone)
    if (typeof parsed === 'string') throw new Error(dateTimeLocalErrorMessage(parsed))
    if (parsed !== null && parsed < Date.now()) throw new Error(dateTimeLocalErrorMessage('past'))
    return parsed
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

function changedDraftIds(state: PostCompositionState, data: ExistingPostData) {
    return new Set(
        data.editors
            .filter(editor => {
                const target = state.publicationTargets.find(
                    item => item.id === editor.publication.id
                )
                return (
                    target &&
                    !target.locked &&
                    editor.publication.state === 'draft' &&
                    stableJson(compositionChannelContent(state, editor)) !==
                        stableJson(editor.draft.content)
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

function changedRevisionTime(base: ExistingPostData, next: ExistingPostData) {
    const times = next.post.sourceRevision > base.post.sourceRevision ? [next.post.updatedAt] : []
    for (const editor of next.editors) {
        const known = base.editors.find(item => item.publication.id === editor.publication.id)
        if (!known) continue
        if (editor.draft.revision > known.draft.revision) times.push(editor.draft.updatedAt)
        if (
            editor.selectedTarget &&
            editor.selectedTarget.sequence > (known.selectedTarget?.sequence ?? 0)
        )
            times.push(editor.selectedTarget.createdAt)
    }
    return times.length > 0 ? Math.max(...times) : next.post.updatedAt
}

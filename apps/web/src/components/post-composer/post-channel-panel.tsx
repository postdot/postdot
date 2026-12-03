import { Button } from '@postdot/ui/components/button'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@postdot/ui/components/dropdown-menu'
import { IconButton } from '@postdot/ui/components/icon-button'
import { toast } from '@postdot/ui/components/toast'
import { MenuDotsIcon } from '@solar-icons/react/linear/menu-dots'
import { Link, useNavigate } from '@tanstack/react-router'
import { useEffect, useState } from 'react'

import { PublicationActivityTimeline } from '@/components/publication-activity-timeline'
import { PublicationAdoptionHistory } from '@/components/publication-adoption-history'
import { PublicationCadenceStatus } from '@/components/publication-cadence-status'
import { PublicationCancellationDialog } from '@/components/publication-cancellation-dialog'
import { PublicationCommentsPanel } from '@/components/publication-comments-panel'
import { PublicationDestination } from '@/components/publication-destination'
import { PublicationEditorTargetSection } from '@/components/publication-editor-target-section'
import { PublicationFirstCommentPanel } from '@/components/publication-first-comment-panel'
import { PublicationLifecyclePanel } from '@/components/publication-lifecycle-panel'
import { PublicationMoveDialog } from '@/components/publication-move-dialog'
import {
    PublicationOutcomePanel,
    type PublicationOutcomeResolutionInput,
} from '@/components/publication-outcome-panel'
import { PublicationProfileAdoption } from '@/components/publication-profile-adoption'
import { PublicationRemoteEditDialog } from '@/components/publication-remote-edit-dialog'
import { PublicationRemoteRemovalDialog } from '@/components/publication-remote-removal-dialog'
import { PublicationThreadProgress } from '@/components/publication-thread-progress'
import { api, ApiError, formatApiError, type PublicationEditorState } from '@/lib/api'
import { useProjectDashboard } from '@/lib/dashboard-context'
import { formatDateTime } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import { useProjectPublicationActions } from '@/lib/project-publication-actions'
import type { PublicationCalendarView } from '@/lib/publication-calendar-events'
import * as m from '@/paraglide/messages.js'
import { providerForProfile } from '@/providers/registry'

import { ManualPublicationKit } from './manual-publication-kit'
import { usePublicationEngagement } from './publication-engagement'
import { PublicationPinDialog } from './publication-pin-dialog'
import { usePublicationPin } from './use-publication-pin'

export function PostChannelPanel({
    part,
    editor,
    backToCalendar,
    canRemovePublished = false,
    content,
    locked,
    blocked,
    pendingChanges,
    onContentChange,
    onRefresh,
    onAccessRefused,
    getAccessEpoch,
    timeZone,
}: {
    /**
     * "status" is the channel's state strip and its actions, shown above the editor where they
     * act; "details" is everything about this channel version under the editor.
     */
    readonly part: 'status' | 'details'
    readonly backToCalendar?: { readonly date?: string; readonly view?: PublicationCalendarView }
    readonly canRemovePublished?: boolean
    readonly editor: PublicationEditorState
    readonly content: Record<string, unknown>
    readonly locked: boolean
    readonly blocked: boolean
    readonly pendingChanges: boolean
    readonly onContentChange: (content: Record<string, unknown>) => void
    readonly onRefresh: () => Promise<unknown>
    readonly onAccessRefused: () => void
    readonly getAccessEpoch: () => number
    readonly timeZone: string
}) {
    const { locale } = useLanguage()
    const { channels, connections } = useProjectDashboard()
    const navigate = useNavigate()
    const actions = useProjectPublicationActions()
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [notice, setNotice] = useState<'retry' | 'cancelled' | null>(null)
    const [cancelOpen, setCancelOpen] = useState(false)
    const [moveOpen, setMoveOpen] = useState(false)
    const [editRemoteOpen, setEditRemoteOpen] = useState(false)
    const [removeRemoteOpen, setRemoveRemoteOpen] = useState(false)
    const [removeRemotePending, setRemoveRemotePending] = useState(false)
    const [removeRemoteError, setRemoveRemoteError] = useState<string | null>(null)
    const [removeRemoteReconnect, setRemoveRemoteReconnect] = useState(false)
    const [adoptionOpen, setAdoptionOpen] = useState(false)
    const [optionsOpen, setOptionsOpen] = useState(editor.draft.reviewState !== 'compatible')
    const { publication } = editor
    const provider = providerForProfile(editor.profile.profile)
    const disabled = blocked || pending
    const lifecycleBlocked = disabled || pendingChanges
    async function run(action: () => Promise<boolean>): Promise<boolean> {
        if (disabled) return false
        const epoch = getAccessEpoch()
        setPending(true)
        setError(null)
        try {
            const success = await action()
            if (getAccessEpoch() !== epoch) return false
            if (success) await onRefresh()
            return success
        } catch (caught) {
            if (getAccessEpoch() !== epoch) return false
            if (caught instanceof ApiError && [403, 404].includes(caught.status)) onAccessRefused()
            setError(formatApiError(caught))
            return false
        } finally {
            setPending(false)
        }
    }
    // The outcome panel shows its own refusal and re-enables its choices only when this throws.
    async function reconcile(input: PublicationOutcomeResolutionInput) {
        if (blocked) return
        const epoch = getAccessEpoch()
        try {
            await api.reconcileAmbiguousPublication(publication.projectId, publication.id, input)
        } catch (caught) {
            if (getAccessEpoch() !== epoch) return
            if (caught instanceof ApiError && [403, 404].includes(caught.status)) onAccessRefused()
            throw caught
        }
        if (getAccessEpoch() !== epoch) return
        await onRefresh()
    }
    const execution = editor.profile.profile.execution
    const hasCustomRetraction =
        execution.kind === 'declarative_http' && execution.retraction !== undefined
    const removalPlatform =
        provider?.name ??
        (hasCustomRetraction ? m.publication_remote_removal_custom_http() : undefined)
    const unpublish = provider?.unpublishesOnRemoteRemoval === true
    const channelConnection =
        connections.find(connection => connection.channelId === editor.channel.id) ?? null
    const unsupportedRemoval = provider?.remoteRemovalUnsupported?.(channelConnection)

    const canRemoveOnPlatform =
        !blocked &&
        canRemovePublished &&
        publication.state === 'published' &&
        publication.deliveryMode === 'automatic' &&
        (provider?.supportsRemoteRemoval === true || hasCustomRetraction) &&
        publication.remoteRemoval?.state !== 'removed'

    const removalWindow = provider?.remoteRemovalWindow
    const removalDeadline =
        removalWindow && publication.publishedAt !== null
            ? publication.publishedAt + removalWindow.durationMs
            : null
    const [, refreshRemovalWindow] = useState(0)
    useEffect(() => {
        if (!canRemoveOnPlatform || removalDeadline === null || part !== 'status') return
        const remaining = removalDeadline - Date.now()
        if (remaining <= 0) return
        const timer = setTimeout(() => refreshRemovalWindow(value => value + 1), remaining)
        return () => clearTimeout(timer)
    }, [canRemoveOnPlatform, part, removalDeadline])

    function removalWindowReason() {
        return removalWindow &&
            (publication.remoteRemoval?.errorCode === 'removal_window_expired' ||
                removalDeadline === null ||
                Date.now() >= removalDeadline)
            ? removalWindow.unavailable()
            : undefined
    }
    const removalUnavailable = canRemoveOnPlatform
        ? (unsupportedRemoval ?? removalWindowReason())
        : undefined

    async function confirmRemoteRemoval() {
        if (!removalPlatform || !canRemoveOnPlatform || removeRemotePending) return
        const unavailable = unsupportedRemoval ?? removalWindowReason()
        if (unavailable) {
            setRemoveRemoteError(unavailable)
            return
        }
        const epoch = getAccessEpoch()
        setRemoveRemotePending(true)
        setRemoveRemoteError(null)
        setRemoveRemoteReconnect(false)
        try {
            const response = await api.removePublicationFromPlatform(
                publication.projectId,
                publication.id,
                publication.externalId ? { expectedExternalId: publication.externalId } : undefined
            )
            if (getAccessEpoch() !== epoch) return
            await onRefresh()
            if (getAccessEpoch() !== epoch) return
            if (response.remoteRemoval.state === 'removed') {
                setRemoveRemoteOpen(false)
                toast.add({
                    title: unpublish
                        ? m.publication_remote_removal_dev_unpublished()
                        : hasCustomRetraction
                          ? m.publication_remote_removal_custom_completed()
                          : m.publication_remote_removal_toast_removed({
                                platform: removalPlatform,
                            }),
                    type: 'success',
                })
            } else {
                const removal = response.remoteRemoval
                let message: string = unpublish
                    ? m.publication_remote_removal_dev_failed()
                    : hasCustomRetraction
                      ? m.publication_remote_removal_custom_failed()
                      : m.publication_remote_removal_failed({ platform: removalPlatform })
                if (removal.errorCode === 'removal_window_expired' && removalWindow) {
                    message = removalWindow.unavailable()
                } else if (removal.requiresReconnect) {
                    message =
                        removal.errorCode === 'delete_permission_required'
                            ? m.publication_remote_removal_reconnect({ platform: removalPlatform })
                            : m.publication_remote_removal_reconnect_continue()
                } else if (removal.state === 'ambiguous') {
                    message = unpublish
                        ? m.publication_remote_removal_dev_ambiguous()
                        : hasCustomRetraction
                          ? m.publication_remote_removal_custom_ambiguous()
                          : m.publication_remote_removal_ambiguous({ platform: removalPlatform })
                }
                setRemoveRemoteError(message)
                setRemoveRemoteReconnect(response.remoteRemoval.requiresReconnect)
            }
        } catch (caught) {
            if (getAccessEpoch() !== epoch) return
            if (caught instanceof ApiError && [403, 404].includes(caught.status)) onAccessRefused()
            setRemoveRemoteError(formatApiError(caught))
        } finally {
            setRemoveRemotePending(false)
        }
    }

    const publishedOnPlatform =
        publication.state === 'published' && publication.remoteRemoval?.state !== 'removed'
    const editProvider = providerForProfile(
        (editor.selectedTargetProfile ?? editor.profile).profile
    )
    const editUnavailable = publishedOnPlatform
        ? publication.deliveryMode === 'manual'
            ? m.publication_edit_manual()
            : editProvider?.supportsRemoteEdit
              ? editProvider.remoteEditUnavailable?.(editor.selectedTarget?.content ?? content)
              : m.publication_edit_unsupported()
        : undefined
    const canEditOnPlatform =
        publishedOnPlatform &&
        publication.deliveryMode === 'automatic' &&
        editProvider?.supportsRemoteEdit &&
        !blocked &&
        !editUnavailable &&
        Boolean(publication.externalId)

    const pin = usePublicationPin({
        projectId: publication.projectId,
        publicationId: publication.id,
        platform: editProvider?.name ?? m.publication_pin_platform_fallback(),
        visible: part === 'status' && publishedOnPlatform,
        supported:
            publication.deliveryMode === 'automatic' && editProvider?.supportsRemotePin === true,
        blocked: lifecycleBlocked || removeRemotePending,
        onRefresh,
        onAccessRefused,
        getAccessEpoch,
    })

    const engagement = usePublicationEngagement({
        projectId: publication.projectId,
        publicationId: publication.id,
        platform: editProvider?.name ?? m.publication_pin_platform_fallback(),
        label: editProvider?.engagementLabel,
        blocked: lifecycleBlocked || removeRemotePending,
        onRefresh,
        onAccessRefused,
        getAccessEpoch,
    })

    if (part === 'status') {
        const channelAccountLabel =
            provider && channelConnection
                ? `${editor.channel.name} (${provider.accountLabel(channelConnection)})`
                : hasCustomRetraction && channelConnection
                  ? `${editor.channel.name} (${channelConnection.externalAccountName ?? channelConnection.externalAccountId})`
                  : editor.channel.name
        return (
            <div className="min-w-0 space-y-3" data-post-channel-status={publication.id}>
                <PublicationLifecyclePanel
                    publication={publication}
                    timeZone={timeZone}
                    connection={channelConnection}
                    readOnly={blocked}
                    pending={lifecycleBlocked || removeRemotePending || pin.pending}
                    cancelDisabled={lifecycleBlocked}
                    retryDisabled={lifecycleBlocked}
                    remoteRemovalPlatform={removalPlatform}
                    remoteRemovalUnpublish={unpublish}
                    remoteRemovalRetraction={hasCustomRetraction}
                    remoteRemovalDisabled={lifecycleBlocked || removeRemotePending || pin.pending}
                    remoteRemovalUnavailable={removalUnavailable}
                    onRemoveRemote={
                        canRemoveOnPlatform && !unsupportedRemoval
                            ? () => {
                                  if (removalWindowReason()) {
                                      refreshRemovalWindow(value => value + 1)
                                      return
                                  }
                                  setRemoveRemoteError(null)
                                  setRemoveRemoteReconnect(false)
                                  setRemoveRemoteOpen(true)
                              }
                            : undefined
                    }
                    onPublish={
                        blocked ? undefined : () => run(() => actions.onPublish(publication.id))
                    }
                    onUndoPublish={
                        blocked
                            ? undefined
                            : () => void run(() => actions.onUndoPublish(publication.id))
                    }
                    onCancel={blocked ? undefined : () => setCancelOpen(true)}
                    onRetry={
                        blocked
                            ? undefined
                            : () =>
                                  run(() => actions.onRetryPublication(publication.id)).then(
                                      retried => {
                                          if (retried) setNotice('retry')
                                          return retried
                                      }
                                  )
                    }
                    otherActions={
                        publishedOnPlatform &&
                        !blocked &&
                        publication.deliveryMode === 'automatic' ? (
                            <DropdownMenu
                                onOpenChange={open => {
                                    engagement.setOpened(open)
                                    if (open) void pin.check()
                                }}>
                                <DropdownMenuTrigger
                                    render={
                                        <IconButton
                                            type="button"
                                            variant="ghost"
                                            size="icon-sm"
                                            label={m.publication_edit_channel_menu()}
                                            disabled={
                                                lifecycleBlocked ||
                                                removeRemotePending ||
                                                pin.pending ||
                                                engagement.pending
                                            }
                                        />
                                    }>
                                    <MenuDotsIcon aria-hidden="true" className="rotate-90" />
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end">
                                    {canEditOnPlatform && editProvider ? (
                                        <DropdownMenuItem
                                            data-publication-action="edit-remote"
                                            onClick={() => setEditRemoteOpen(true)}>
                                            {m.publication_edit_action({
                                                platform: editProvider.name,
                                            })}
                                        </DropdownMenuItem>
                                    ) : null}
                                    <DropdownMenuItem
                                        data-publication-action="pin-remote"
                                        disabled={pin.disabled}
                                        onClick={pin.choose}
                                        className="flex-col items-start">
                                        <span>{pin.label}</span>
                                        {pin.reason ? (
                                            <span className="max-w-52 text-xs">{pin.reason}</span>
                                        ) : null}
                                    </DropdownMenuItem>
                                    {engagement.items}
                                </DropdownMenuContent>
                            </DropdownMenu>
                        ) : !blocked && editor.movement?.canMove ? (
                            <Button
                                variant="ghost"
                                size="sm"
                                disabled={lifecycleBlocked}
                                onClick={() => setMoveOpen(true)}>
                                {m.publication_move_action()}
                            </Button>
                        ) : undefined
                    }
                />
                {pin.pinned && publishedOnPlatform ? (
                    <p className="text-xs text-muted-foreground">
                        {m.publication_pin_pinned({ platform: pin.platform })}
                    </p>
                ) : null}
                {engagement.dialog(channelAccountLabel, (editor.threadMessages?.length ?? 0) > 1)}
                <PublicationPinDialog
                    pin={pin}
                    channel={channelAccountLabel}
                    thread={(editor.threadMessages?.length ?? 0) > 1}
                />
                {editUnavailable ? (
                    <p className="text-sm text-muted-foreground">{editUnavailable}</p>
                ) : null}
                {editRemoteOpen && canEditOnPlatform && editProvider ? (
                    <PublicationRemoteEditDialog
                        projectId={publication.projectId}
                        publicationId={publication.id}
                        platform={editProvider.name}
                        channel={channelAccountLabel}
                        thread={(editor.threadMessages?.length ?? 0) > 1}
                        onClose={() => setEditRemoteOpen(false)}
                        onUpdated={onRefresh}
                        onAccessRefused={onAccessRefused}
                    />
                ) : null}
                {publication.deliveryMode === 'manual' &&
                ['draft', 'scheduled', 'ready'].includes(publication.state) ? (
                    <ManualPublicationKit editor={editor} content={content} locked={locked} />
                ) : null}
                <PublicationCancellationDialog
                    open={cancelOpen}
                    onOpenChange={setCancelOpen}
                    pending={pending}
                    onCancel={() =>
                        run(() => actions.onCancelPublications([publication.id])).then(
                            cancelled => {
                                if (cancelled) setNotice('cancelled')
                                return cancelled
                            }
                        )
                    }
                />
                {removalPlatform && (provider?.supportsRemoteRemoval || hasCustomRetraction) ? (
                    <PublicationRemoteRemovalDialog
                        open={removeRemoteOpen}
                        onOpenChange={nextOpen => {
                            if (removeRemotePending) return
                            setRemoveRemoteOpen(nextOpen)
                            if (!nextOpen) {
                                setRemoveRemoteError(null)
                                setRemoveRemoteReconnect(false)
                            }
                        }}
                        pending={removeRemotePending}
                        platformName={removalPlatform}
                        unpublish={unpublish}
                        retraction={hasCustomRetraction}
                        platformNote={
                            removalUnavailable ? undefined : provider?.remoteRemovalNote?.()
                        }
                        channelId={editor.channel.id}
                        channelLabel={channelAccountLabel}
                        projectId={publication.projectId}
                        isThread={(editor.threadMessages?.length ?? 0) > 1}
                        error={removalUnavailable ?? removeRemoteError}
                        confirmDisabled={Boolean(removalUnavailable)}
                        requiresReconnect={!removalUnavailable && removeRemoteReconnect}
                        onConfirm={confirmRemoteRemoval}
                    />
                ) : null}
                {moveOpen ? (
                    <PublicationMoveDialog
                        editor={editor}
                        channels={channels}
                        disabled={disabled}
                        onError={onAccessRefused}
                        onClose={() => setMoveOpen(false)}
                        onMoved={async publicationId => {
                            const epoch = getAccessEpoch()
                            await onRefresh()
                            if (epoch !== getAccessEpoch()) return
                            await navigate({
                                to: '/dashboard/projects/$projectId/publications/$publicationId',
                                params: { projectId: publication.projectId, publicationId },
                                search: backToCalendar
                                    ? { ...backToCalendar, from: 'calendar' }
                                    : undefined,
                            })
                        }}
                    />
                ) : null}
                {editor.movement?.fromPublicationId ? (
                    <Link
                        className="text-sm text-link hover:underline"
                        to="/dashboard/projects/$projectId/publications/$publicationId"
                        params={{
                            projectId: publication.projectId,
                            publicationId: editor.movement.fromPublicationId,
                        }}>
                        {m.publication_move_original()}
                    </Link>
                ) : null}
                {editor.movement?.toPublicationId ? (
                    <Link
                        className="text-sm text-link hover:underline"
                        to="/dashboard/projects/$projectId/publications/$publicationId"
                        params={{
                            projectId: publication.projectId,
                            publicationId: editor.movement.toPublicationId,
                        }}>
                        {m.publication_move_replacement()}
                    </Link>
                ) : null}
                {publication.state === 'draft' && editor.movement?.requestedScheduledAt != null ? (
                    <p className="text-sm">
                        {m.publication_move_requested({
                            time: formatDateTime(
                                editor.movement.requestedScheduledAt,
                                timeZone,
                                locale
                            ),
                        })}
                    </p>
                ) : null}
                {/* A retry notice tells what the action started; once the delivery settled,
                    the state strip says how it ended and the notice would contradict it. */}
                {notice === 'cancelled' ||
                (notice === 'retry' &&
                    ['scheduled', 'ready', 'publishing'].includes(publication.state)) ? (
                    <p role="status" className="text-sm text-muted-foreground">
                        {notice === 'retry'
                            ? m.publication_retry_scheduled()
                            : m.editor_cancelled()}
                    </p>
                ) : null}
                {error ? (
                    <p role="alert" className="text-sm text-state-failed">
                        {error}
                    </p>
                ) : null}
            </div>
        )
    }
    return (
        <div className="mt-5 min-w-0 space-y-4" data-post-channel-panel={publication.id}>
            {error ? (
                <p role="alert" className="text-sm text-state-failed">
                    {error}
                </p>
            ) : null}
            <PublicationEditorTargetSection
                projectId={publication.projectId}
                publicationId={publication.id}
                profile={editor.profile.profile}
                target={content}
                reviewState={editor.draft.reviewState}
                validationIssues={editor.draft.validationIssues}
                disabled={locked || disabled}
                readOnly={locked || blocked}
                open={optionsOpen}
                onOpenChange={setOptionsOpen}
                onTargetChange={onContentChange}
                targetError={null}
                issueCode={issue =>
                    typeof issue.code === 'string' ? issue.code : 'validation_issue'
                }
                issueMessage={() => m.editor_target_validation_issue()}
                summaryTitle={m.editor_content_options()}
                composer
            />
            {!locked && editor.channel.profileVersionId !== editor.draft.profileVersionId ? (
                <Button
                    variant="secondary"
                    disabled={disabled || pendingChanges}
                    onClick={() => setAdoptionOpen(true)}>
                    {m.profile_adoption_title()}
                </Button>
            ) : null}
            {(editor.adoptionCount ?? 0) > 0 ? (
                <PublicationAdoptionHistory
                    projectId={publication.projectId}
                    publicationId={publication.id}
                    revision={editor.draft.revision}
                />
            ) : null}
            {adoptionOpen ? (
                <PublicationProfileAdoption
                    projectId={publication.projectId}
                    editor={editor}
                    localContent={pendingChanges ? content : null}
                    blocked={disabled || locked}
                    onCancel={() => setAdoptionOpen(false)}
                    onError={onAccessRefused}
                    onAdopted={() => {
                        setAdoptionOpen(false)
                        void onRefresh()
                    }}
                />
            ) : null}
            <PublicationThreadProgress messages={editor.threadMessages} />
            {publication.deliveryMode === 'automatic' &&
            ['scheduled', 'ready'].includes(publication.state) ? (
                <PublicationCadenceStatus
                    projectId={publication.projectId}
                    publicationId={publication.id}
                    timeZone={timeZone}
                    locale={locale}
                    readOnly={blocked}
                />
            ) : null}
            <PublicationDestination
                projectId={publication.projectId}
                publicationId={publication.id}
                targetRevisionId={publication.targetRevisionId}
                automatic={publication.deliveryMode === 'automatic'}
                editable={
                    !blocked &&
                    ['draft', 'scheduled', 'ready', 'failed'].includes(publication.state)
                }
                disabled={lifecycleBlocked}
                selectedContent={editor.selectedTarget?.content ?? null}
                selectedProfile={editor.selectedTargetProfile?.profile ?? editor.profile.profile}
                onReviewCurrent={async () => {
                    await onRefresh()
                }}
            />
            <PublicationOutcomePanel
                publication={publication}
                onResolve={reconcile}
                threadMessage={(() => {
                    const uncertain = editor.threadMessages?.find(message =>
                        ['sending', 'ambiguous'].includes(message.state)
                    )
                    return uncertain
                        ? {
                              position: uncertain.position,
                              needsCid:
                                  editor.profile.profile.execution.kind === 'built_in' &&
                                  editor.profile.profile.execution.contractId === 'bluesky',
                          }
                        : undefined
                })()}
            />
            {publication.state === 'published' &&
            publication.externalId &&
            editor.profile.profile.execution.kind === 'built_in' &&
            provider?.comments?.inspectable(publication.externalId, publication.externalUrl) ? (
                <PublicationCommentsPanel
                    provider={editor.profile.profile.execution.contractId}
                    projectId={publication.projectId}
                    publicationId={publication.id}
                    canRefresh={!blocked}
                    timeZone={timeZone}
                    onAccessRefused={onAccessRefused}
                />
            ) : null}
            {editor.profile.profile.execution.kind === 'built_in' &&
            provider?.comments !== undefined &&
            provider.comments.readOnly !== true &&
            publication.deliveryMode === 'automatic' ? (
                <PublicationFirstCommentPanel
                    projectId={publication.projectId}
                    publicationId={publication.id}
                    publicationState={publication.state}
                    disabled={blocked}
                    timeZone={timeZone}
                    onAccessRefused={onAccessRefused}
                />
            ) : null}
            <details className="group rounded-lg border border-border bg-surface-raised px-3">
                <summary className="cursor-pointer py-3 text-sm font-medium">
                    {m.editor_activity_details()}
                </summary>
                <PublicationActivityTimeline
                    projectId={publication.projectId}
                    publicationId={publication.id}
                    refreshKey={publication.updatedAt}
                    timeZone={timeZone}
                />
            </details>
        </div>
    )
}

import { Button } from '@postdot/ui/components/button'
import { Disclosure } from '@postdot/ui/components/disclosure'
import { EyeIcon } from '@solar-icons/react/linear/eye'
import { PenIcon } from '@solar-icons/react/linear/pen'
import { Link } from '@tanstack/react-router'
import { useState } from 'react'

import { PublicationActivityTimeline } from '@/components/publication-activity-timeline'
import { PublicationAdoptionHistory } from '@/components/publication-adoption-history'
import { PublicationCadenceStatus } from '@/components/publication-cadence-status'
import { PublicationClientReviewLine } from '@/components/publication-client-review'
import { PublicationCommentsPanel } from '@/components/publication-comments-panel'
import { PublicationDestination } from '@/components/publication-destination'
import { PublicationEditorTargetSection } from '@/components/publication-editor-target-section'
import { PublicationFirstCommentPanel } from '@/components/publication-first-comment-panel'
import { PublicationLifecyclePanel } from '@/components/publication-lifecycle-panel'
import {
    PublicationOutcomePanel,
    type PublicationOutcomeResolutionInput,
} from '@/components/publication-outcome-panel'
import { PublicationProfileAdoption } from '@/components/publication-profile-adoption'
import { PublicationRecurrencePanel } from '@/components/publication-recurrence-panel'
import {
    publicationRemovalTraits,
    publicationRemovalUnavailable,
} from '@/components/publication-remote-removal-dialog'
import { PublicationThreadProgress } from '@/components/publication-thread-progress'
import {
    api,
    ApiError,
    formatApiError,
    type PublicationClientReview,
    type PublicationEditorState,
} from '@/lib/api'
import { useProjectDashboard } from '@/lib/dashboard-context'
import { formatProjectDateTime } from '@/lib/date-time'
import { useLanguage } from '@/lib/i18n'
import { useProjectPublicationActions } from '@/lib/project-publication-actions'
import * as m from '@/paraglide/messages.js'
import { providerForProfile } from '@/providers/registry'

import { PublicationPlatformReview } from './publication-platform-review'
import { usePublicationPin } from './use-publication-pin'

export function PostChannelPanel({
    part,
    editor,
    content,
    locked,
    blocked,
    pendingChanges,
    onContentChange,
    onRefresh,
    onAccessRefused,
    getAccessEpoch,
    timeZone,
    clientReview,
    reading = false,
    onReadingChange,
}: {
    /**
     * "status" is the channel's state strip and its actions, shown above the editor where they
     * act; "details" is everything about this channel version under the editor.
     */
    readonly part: 'status' | 'details'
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
    /** What a reviewer outside the project last decided about this destination. */
    readonly clientReview?: PublicationClientReview | null
    /** The channel is shown as the platform shows it, not as an editor (UX-774). */
    readonly reading?: boolean
    /** Offered when the channel can switch between reading and editing. */
    readonly onReadingChange?: (reading: boolean) => void
}) {
    const { locale } = useLanguage()
    const { connections } = useProjectDashboard()
    const actions = useProjectPublicationActions({ showsErrors: true })
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [notice, setNotice] = useState<'retry' | null>(null)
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
    const publishedOnPlatform =
        publication.state === 'published' && publication.remoteRemoval?.state !== 'removed'
    const quoteNeedsReview =
        publication.state === 'ambiguous' &&
        typeof (editor.selectedTarget?.content ?? content).quoteUrl === 'string' &&
        !editor.threadMessages?.some(message => ['sending', 'ambiguous'].includes(message.state))
    const editProvider = providerForProfile(
        (editor.selectedTargetProfile ?? editor.profile).profile
    )
    // The pin itself is chosen in the channel menu; the status line says it holds.
    const pin = usePublicationPin({
        projectId: publication.projectId,
        publicationId: publication.id,
        platform: editProvider?.name ?? m.publication_pin_platform_fallback(),
        visible: part === 'status' && publishedOnPlatform,
        supported:
            publication.deliveryMode === 'automatic' && editProvider?.supportsRemotePin === true,
        blocked: lifecycleBlocked,
        onRefresh,
        onAccessRefused,
        getAccessEpoch,
    })
    if (part === 'status') {
        const channelConnection =
            connections.find(connection => connection.channelId === editor.channel.id) ?? null
        const removal = publicationRemovalTraits(editor, channelConnection)
        return (
            <div className="min-w-0" data-post-channel-status={publication.id}>
                {clientReview ? (
                    <PublicationClientReviewLine
                        key={`${clientReview.decidedAt}:${clientReview.decision}`}
                        review={clientReview}
                        timeZone={timeZone}
                        locale={locale}
                    />
                ) : null}
                <PublicationLifecyclePanel
                    publication={publication}
                    timeZone={timeZone}
                    error={error ?? actions.error}
                    connection={channelConnection}
                    note={
                        pin.pinned && publishedOnPlatform ? (
                            <p className="text-sm text-muted-foreground" data-publication-pinned>
                                {m.publication_pin_pinned({ platform: pin.platform })}
                            </p>
                        ) : undefined
                    }
                    readOnly={blocked}
                    pending={lifecycleBlocked}
                    retryDisabled={lifecycleBlocked}
                    remoteRemovalPlatform={removal.platformName}
                    remoteRemovalUnpublish={removal.unpublish}
                    remoteRemovalRetraction={removal.retraction}
                    remoteRemovalUnavailable={
                        removal.supported
                            ? publicationRemovalUnavailable(removal, publication)
                            : undefined
                    }
                    onPublish={
                        blocked
                            ? undefined
                            : externalUrl =>
                                  run(() => actions.onPublish(publication.id, externalUrl))
                    }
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
                    trailing={
                        <div className="flex flex-wrap items-center gap-2">
                            {(publishedOnPlatform || quoteNeedsReview) &&
                            publication.deliveryMode === 'automatic' &&
                            !blocked ? (
                                <PublicationPlatformReview
                                    key={publication.id}
                                    projectId={publication.projectId}
                                    publicationId={publication.id}
                                    externalUrl={publication.externalUrl}
                                    refreshKey={`${publication.updatedAt}:${publication.remoteRemoval?.state ?? ''}`}
                                    onRefresh={onRefresh}
                                />
                            ) : null}
                            {onReadingChange ? (
                                reading ? (
                                    <Button
                                        variant="secondary"
                                        size="sm"
                                        data-channel-edit
                                        disabled={disabled}
                                        onClick={() => onReadingChange(false)}>
                                        <PenIcon aria-hidden="true" />
                                        {m.common_edit()}
                                    </Button>
                                ) : (
                                    <Button
                                        variant="ghost"
                                        size="sm"
                                        data-channel-read
                                        disabled={pendingChanges}
                                        onClick={() => onReadingChange(true)}>
                                        <EyeIcon aria-hidden="true" />
                                        {m.common_done()}
                                    </Button>
                                )
                            ) : null}
                        </div>
                    }
                />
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
                            time: formatProjectDateTime(
                                editor.movement.requestedScheduledAt,
                                timeZone,
                                locale
                            ),
                        })}
                    </p>
                ) : null}
                {/* A retry notice tells what the action started; once the delivery settled,
                    the chip says how it ended and the notice would contradict it. */}
                {notice === 'retry' &&
                ['scheduled', 'ready', 'publishing'].includes(publication.state) ? (
                    <p role="status" className="text-sm text-muted-foreground">
                        {m.publication_retry_scheduled()}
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
            {locked ? (
                <p className="text-sm text-muted-foreground">
                    {publication.importedAt == null ? null : `${m.past_posts_imported_label()}. `}
                    {m.post_channel_finished_notice()}
                </p>
            ) : null}
            {reading ? null : (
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
            )}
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
            <PublicationRecurrencePanel
                publication={publication}
                readOnly={blocked || locked}
                onRefresh={onRefresh}
            />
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
            {quoteNeedsReview ? null : (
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
                                  needsCid: provider?.threadReceiptNeedsCid === true,
                              }
                            : undefined
                    })()}
                />
            )}
            {publication.state === 'published' &&
            publication.externalId &&
            // A channel published by hand has no account to read comments with (GH #146).
            editor.channel.executionMode !== 'manual' &&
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
            provider.comments.firstComment !== false &&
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
            <Disclosure
                className="group rounded-lg border border-border bg-surface-raised px-3"
                summary={<>{m.editor_activity_details()}</>}
                summaryClassName="cursor-pointer py-3 text-sm font-medium">
                <PublicationActivityTimeline
                    projectId={publication.projectId}
                    publicationId={publication.id}
                    channelName={editor.channel.name}
                    refreshKey={publication.updatedAt}
                    timeZone={timeZone}
                />
            </Disclosure>
        </div>
    )
}

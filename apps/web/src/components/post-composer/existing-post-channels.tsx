import { isLatePost } from '@postdot/core'
import { Button } from '@postdot/ui/components/button'
import { Field, FieldLabel } from '@postdot/ui/components/field'
import { IconButton } from '@postdot/ui/components/icon-button'
import { Popover, PopoverContent, PopoverTrigger } from '@postdot/ui/components/popover'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@postdot/ui/components/select'
import { Tooltip, TooltipContent, TooltipTrigger } from '@postdot/ui/components/tooltip'
import { CalendarMinimalisticIcon } from '@solar-icons/react/linear/calendar-minimalistic'
import { PenIcon } from '@solar-icons/react/linear/pen'
import { useState } from 'react'

import { AddPostDestination } from '@/components/add-post-destination'
import {
    PublicationStatus,
    formatSchedule,
    publicationMoment,
} from '@/components/dashboard-publication-parts'
import { DateTimePicker } from '@/components/date-time-picker'
import { ChannelAvatar } from '@/components/identity-visuals'
import { PublicationDraftDeletionDialog } from '@/components/publication-draft-deletion-dialog'
import { PublicationMoveDialog } from '@/components/publication-move-dialog'
import { PublicationReviewNotice } from '@/components/publication-review-notice'
import { StatusText } from '@/components/status-text'
import { useProjectDashboard } from '@/lib/dashboard-context'
import { useLanguage } from '@/lib/i18n'
import { useProjectPublicationActions } from '@/lib/project-publication-actions'
import { isManualPublicationDue } from '@/lib/publication-lifecycle'
import { confirmedChannelProgress, showsConfirmProgress } from '@/lib/publication-queue'
import * as m from '@/paraglide/messages.js'

import { ChannelMenu } from './channel-menu'
import { compositionChannelContent, isCompositionChannelLocked } from './existing-post-composition'
import type { useExistingPostComposition } from './use-existing-post-composition'

export function ExistingPostChannels({
    session,
    blocked,
    getAccessEpoch,
    onAccessRefused,
    onSelect,
}: {
    readonly session: ReturnType<typeof useExistingPostComposition>
    readonly blocked: boolean
    readonly getAccessEpoch: () => number
    readonly onAccessRefused: () => void
    readonly onSelect: (id: string) => void
}) {
    const { locale } = useLanguage()
    const { project, channels, activeChannels, connections } = useProjectDashboard()
    const actions = useProjectPublicationActions({ showsErrors: true })
    const [deleteId, setDeleteId] = useState<string | null>(null)
    const [moveId, setMoveId] = useState<string | null>(null)
    const { composition, data } = session
    const moveEditor = data.editors.find(editor => editor.publication.id === moveId)
    // One post, one state: a post is Planned while any channel waits, and the count says how
    // much is left instead of a second state word beside the first (QA N3).
    const progress = confirmedChannelProgress(data.publications)
    const waiting = progress.total - progress.confirmed
    const confirmAllDisabled =
        blocked ||
        session.changingSettings ||
        session.saving ||
        session.applying ||
        data.editors.some(editor => isCompositionChannelLocked(editor))
    const disabled =
        blocked ||
        session.dirty ||
        session.pendingIds.size > 0 ||
        session.changingSettings ||
        session.saving ||
        session.applying ||
        actions.pending
    async function refreshAndSelect(id: string) {
        const epoch = getAccessEpoch()
        await session.reload()
        if (epoch === getAccessEpoch()) onSelect(id)
    }
    return (
        <div className="min-w-0 space-y-2" data-publication-channel-selection="true">
            <div
                className="flex min-w-0 flex-wrap items-center gap-2"
                role="group"
                aria-label={m.publication_new_editing_scope()}>
                <Button
                    variant="ghost"
                    className={
                        composition.activeContentScopeId === 'shared'
                            ? 'rounded-full bg-surface-control shadow-control'
                            : 'rounded-full'
                    }
                    aria-pressed={composition.activeContentScopeId === 'shared'}
                    onClick={() => onSelect('shared')}>
                    {m.publication_new_common_tab()}
                </Button>
                {composition.publicationTargets.map(target => {
                    const editor = data.editors.find(editor => editor.publication.id === target.id)
                    const publication = data.publications.find(
                        publication => publication.id === target.id
                    )
                    if (!editor || !publication) return null
                    const settingsDisabled =
                        blocked ||
                        target.locked ||
                        !['draft', 'planned', 'scheduled'].includes(editor.publication.state) ||
                        session.saving ||
                        session.changingSettings ||
                        session.applying ||
                        session.applyResults[target.id]?.state === 'unconfirmed'
                    // A finished channel version keeps its schedule controls on screen only as
                    // a record; the popover says why they cannot move (QA2A-4).
                    const scheduleFinished =
                        target.locked ||
                        !['draft', 'planned', 'scheduled'].includes(editor.publication.state)
                    const automaticAvailable =
                        editor.channel.executionMode === 'automatic' &&
                        connections.some(
                            connection =>
                                connection.channelId === target.channelId &&
                                connection.state === 'active'
                        )
                    const result = session.applyResults[target.id]
                    // A chip is a tab: mark, name and state. The selected one also carries its
                    // time and its menu, so the row stays one line with several channels (UX-774).
                    const active = composition.activeContentScopeId === target.id
                    // A draft's next step is scheduling it, so its pill names that action in
                    // words even on the shared scope: after Save as draft the controls must
                    // not shrink to a bare calendar glyph (PUB-11).
                    const scheduleLabelled =
                        active ||
                        editor.publication.state === 'draft' ||
                        editor.publication.state === 'planned'
                    return (
                        <div
                            key={target.id}
                            data-channel-selected
                            data-channel-active={
                                composition.activeContentScopeId === target.id ? 'true' : undefined
                            }
                            data-publication-id={target.id}
                            className={`flex min-w-0 max-w-full items-center gap-1 rounded-full px-1 ${composition.activeContentScopeId === target.id ? 'bg-surface-raised ring-2 ring-primary/70' : 'bg-surface-control shadow-control'}`}>
                            <Button
                                variant="ghost"
                                className="min-w-0 max-w-56 shrink gap-2 rounded-full ps-1"
                                data-channel-selected-button
                                data-channel-id={target.channelId}
                                aria-pressed={composition.activeContentScopeId === target.id}
                                onClick={() => onSelect(target.id)}>
                                <ChannelAvatar channel={editor.channel} size="sm" />
                                <span className="truncate" dir="auto">
                                    {editor.channel.name}
                                </span>
                            </Button>
                            {/* The chip keeps the channel's state (Scheduled, Cancelled...): a
                                successful save is told under the editor, a failed one here.
                                The mark is the state vocabulary, not a page-error sentence:
                                the sentence belongs to the notice under the editor, and a
                                sentence this long pushed the chip past a phone's width
                                (audit D2). */}
                            {result && result.state !== 'applied' ? (
                                <StatusText tone="attention">
                                    {m.publication_state_needs_review()}
                                </StatusText>
                            ) : (
                                <PublicationStatus
                                    due={isManualPublicationDue(editor.publication)}
                                    late={isLatePost(editor.publication)}
                                    state={editor.publication.state}
                                />
                            )}
                            {/* Audit D5: a mark on the chip says what it is, here "not saved yet",
                                on hover and focus as well as to a screen reader. It sits after
                                the state it qualifies, beside the chip's other marks. */}
                            {session.pendingIds.has(target.id) ? (
                                <Tooltip>
                                    <TooltipTrigger
                                        render={
                                            <span
                                                role="img"
                                                tabIndex={0}
                                                aria-label={m.editor_channel_unsaved_tip()}
                                                className="inline-flex size-4 shrink-0 items-center justify-center rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                                                data-channel-pending>
                                                <span className="size-2 rounded-full bg-primary" />
                                            </span>
                                        }
                                    />
                                    <TooltipContent>
                                        {m.editor_channel_unsaved_tip()}
                                    </TooltipContent>
                                </Tooltip>
                            ) : null}
                            {target.customized && !target.locked ? (
                                // A state, not a sentence: the reset lives in the channel menu.
                                <Tooltip>
                                    <TooltipTrigger
                                        render={
                                            <span
                                                role="img"
                                                tabIndex={0}
                                                aria-label={m.editor_channel_customized()}
                                                className="hidden size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50 page-sm:inline-flex"
                                                data-channel-own-text>
                                                <PenIcon aria-hidden="true" className="size-3.5" />
                                            </span>
                                        }
                                    />
                                    <TooltipContent>{m.editor_channel_customized()}</TooltipContent>
                                </Tooltip>
                            ) : null}
                            {active && publicationMoment(editor.publication) !== null ? (
                                <span
                                    data-channel-time
                                    className="hidden shrink-0 ps-1 text-xs tabular-nums text-muted-foreground page-sm:inline">
                                    {formatSchedule(
                                        publicationMoment(editor.publication),
                                        project.timeZone,
                                        locale
                                    )}
                                </span>
                            ) : null}
                            <Popover>
                                {/* The active channel names its schedule action in words: a bare
                                    calendar glyph at the pill's end reads as a status mark (PUB-11). */}
                                <PopoverTrigger
                                    render={
                                        scheduleLabelled ? (
                                            <Button
                                                size="sm"
                                                variant="ghost"
                                                aria-label={`${editor.channel.name}: ${m.publication_new_schedule_settings()}`}
                                            />
                                        ) : (
                                            <IconButton
                                                size="icon-sm"
                                                variant="ghost"
                                                label={`${editor.channel.name}: ${m.publication_new_schedule_settings()}`}
                                            />
                                        )
                                    }>
                                    <CalendarMinimalisticIcon aria-hidden="true" />
                                    {scheduleLabelled
                                        ? m.publication_new_schedule_settings()
                                        : null}
                                </PopoverTrigger>
                                <PopoverContent
                                    align="start"
                                    className="w-80 max-w-[calc(100vw-2rem)]">
                                    <div className="space-y-4">
                                        <p className="text-sm font-medium">{editor.channel.name}</p>
                                        {scheduleFinished ? (
                                            <p className="text-sm text-muted-foreground">
                                                {m.post_channel_schedule_finished_message()}
                                            </p>
                                        ) : null}
                                        <Field>
                                            <FieldLabel htmlFor={`delivery-mode-${target.id}`}>
                                                {m.publication_new_delivery_mode()}
                                            </FieldLabel>
                                            <Select
                                                items={{
                                                    manual: m.publication_new_manual_publication(),
                                                    automatic:
                                                        m.publication_new_automatic_publication(),
                                                }}
                                                value={target.deliveryMode}
                                                onValueChange={mode => {
                                                    if (mode === 'manual' || mode === 'automatic')
                                                        session.changeDeliveryMode(target.id, mode)
                                                }}>
                                                <SelectTrigger
                                                    id={`delivery-mode-${target.id}`}
                                                    disabled={
                                                        settingsDisabled ||
                                                        (!automaticAvailable &&
                                                            target.deliveryMode === 'manual')
                                                    }>
                                                    <SelectValue />
                                                </SelectTrigger>
                                                <SelectContent>
                                                    <SelectItem value="manual">
                                                        {m.publication_new_manual_publication()}
                                                    </SelectItem>
                                                    <SelectItem
                                                        value="automatic"
                                                        disabled={!automaticAvailable}>
                                                        {m.publication_new_automatic_publication()}
                                                    </SelectItem>
                                                </SelectContent>
                                            </Select>
                                        </Field>
                                        <Field>
                                            <FieldLabel htmlFor={`deliver-at-${target.id}`}>
                                                {m.editor_deliver_at()}
                                            </FieldLabel>
                                            <DateTimePicker
                                                id={`deliver-at-${target.id}`}
                                                commitTimeOnBlur
                                                clearLabel={m.common_clear()}
                                                value={target.scheduledAt}
                                                onChange={scheduledAt =>
                                                    void session.changeSchedule(
                                                        target.id,
                                                        scheduledAt
                                                    )
                                                }
                                                disabled={settingsDisabled}
                                                timeZone={project.timeZone}
                                                locale={locale}
                                                dateLabel={m.date_time_picker_date()}
                                                timeLabel={m.date_time_picker_time()}
                                                placeholder={m.date_time_picker_placeholder()}
                                            />
                                        </Field>
                                        {editor.publication.state === 'planned' ? (
                                            <div className="flex flex-col gap-2">
                                                <p className="text-xs text-muted-foreground">
                                                    {m.publication_planned_hint()}
                                                </p>
                                                <Button
                                                    type="button"
                                                    size="sm"
                                                    disabled={settingsDisabled}
                                                    onClick={() =>
                                                        session.confirmPlanned(target.id)
                                                    }>
                                                    {m.publication_confirm_schedule()}
                                                </Button>
                                            </div>
                                        ) : null}
                                    </div>
                                </PopoverContent>
                            </Popover>
                            {active ? (
                                <ChannelMenu
                                    blocked={blocked}
                                    content={compositionChannelContent(composition, editor)}
                                    customized={target.customized === true}
                                    disabled={disabled}
                                    editor={editor}
                                    getAccessEpoch={getAccessEpoch}
                                    locked={target.locked === true}
                                    onAccessRefused={onAccessRefused}
                                    onRefresh={() => session.reload()}
                                    onResetText={() =>
                                        composition.useSharedTargetContent(target.id)
                                    }
                                    publication={publication}
                                    pending={actions.pending || session.saving || session.applying}
                                    onDuplicateDraft={
                                        !blocked && !target.locked
                                            ? id => {
                                                  const epoch = getAccessEpoch()
                                                  void session.flush().then(async saved => {
                                                      if (!saved || epoch !== getAccessEpoch())
                                                          return
                                                      const copy =
                                                          await actions.onDuplicateDraftPublication(
                                                              id
                                                          )
                                                      if (copy && epoch === getAccessEpoch())
                                                          await refreshAndSelect(copy.id)
                                                  })
                                              }
                                            : undefined
                                    }
                                    onDeleteDraft={
                                        !blocked && !target.locked
                                            ? publication => {
                                                  actions.clearError()
                                                  setDeleteId(publication.id)
                                              }
                                            : undefined
                                    }
                                    onMove={
                                        !blocked && editor.movement?.canMove
                                            ? () => setMoveId(target.id)
                                            : undefined
                                    }
                                />
                            ) : null}
                        </div>
                    )
                })}
                <PublicationReviewNotice editors={data.editors} projectId={project.id} />
                {waiting > 0 ? (
                    <div
                        className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1"
                        data-confirm-progress={waiting}>
                        {showsConfirmProgress(progress) ? (
                            <span className="text-xs tabular-nums text-muted-foreground">
                                {m.publication_confirm_progress({
                                    confirmed: progress.confirmed,
                                    total: progress.total,
                                })}
                            </span>
                        ) : null}
                        {/* One channel or all of them: the same choice, said once beside the
                            chips it applies to (QA N3). */}
                        <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            disabled={confirmAllDisabled}
                            onClick={() => void session.confirmAllPlanned()}>
                            {m.publication_confirm_all()}
                        </Button>
                    </div>
                ) : null}
                {!blocked ? (
                    <span inert={disabled}>
                        <AddPostDestination
                            projectId={project.id}
                            postId={data.post.id}
                            channels={activeChannels}
                            onAdded={refreshAndSelect}
                        />
                    </span>
                ) : null}
            </div>
            {actions.error && deleteId === null ? (
                <p role="alert" className="text-sm text-state-failed">
                    {actions.error}
                </p>
            ) : null}
            <PublicationDraftDeletionDialog
                error={actions.error}
                open={deleteId !== null}
                onOpenChange={open => {
                    if (!open) setDeleteId(null)
                }}
                pending={actions.pending || blocked}
                onDelete={async () => {
                    const epoch = getAccessEpoch()
                    if (!deleteId || blocked) return false
                    const deleted = await actions.onDeleteDraftPublication(deleteId)
                    if (epoch !== getAccessEpoch()) return false
                    if (deleted) await refreshAndSelect('shared')
                    return deleted
                }}
            />
            {moveEditor ? (
                <PublicationMoveDialog
                    editor={moveEditor}
                    channels={channels}
                    takenChannelIds={data.publications.map(publication => publication.channelId)}
                    disabled={disabled}
                    onError={onAccessRefused}
                    onClose={() => setMoveId(null)}
                    onMoved={async id => {
                        setMoveId(null)
                        await refreshAndSelect(id)
                    }}
                />
            ) : null}
        </div>
    )
}

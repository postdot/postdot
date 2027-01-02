import { Button } from '@postdot/ui/components/button'
import { Checkbox } from '@postdot/ui/components/checkbox'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { Input } from '@postdot/ui/components/input'
import { Textarea } from '@postdot/ui/components/textarea'
import { toast } from '@postdot/ui/components/toast'
import { cn } from '@postdot/ui/lib/utils'
import { AddIcon } from '@solar-icons/react/linear/add'
import { AltArrowDownIcon } from '@solar-icons/react/linear/alt-arrow-down'
import { Pen2Icon } from '@solar-icons/react/linear/pen-2'
import { PlayIcon } from '@solar-icons/react/linear/play'
import { TrashBinMinimalisticIcon } from '@solar-icons/react/linear/trash-bin-minimalistic'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

import { EmptyState } from '@/components/empty-state'
import { SettingsErrorState, SettingsLoadingState } from '@/components/settings-layout'
import { StatusText } from '@/components/status-text'
import { api, ApiError, formatApiError } from '@/lib/api'
import {
    automationQueryKeys,
    createProjectAutomation,
    deleteProjectAutomation,
    listProjectAutomationRuns,
    listProjectAutomations,
    runProjectAutomation,
    updateProjectAutomation,
    type AutomationAction,
    type AutomationEventKind,
    type AutomationSchedule,
    type AutomationTriggerKind,
    type CreateAutomationInput,
    type ProjectAutomation,
    type ProjectAutomationRun,
    type UpdateAutomationInput,
} from '@/lib/automations-api'
import { useProjectDashboard } from '@/lib/dashboard-context'
import { formatList } from '@/lib/format'
import {
    clockHourStyle,
    formatDateTime,
    formatWeekdayName,
    createDateTimeFormatter,
} from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import { formatMessageNumber } from '@/lib/message-number'
import { projectQueryKeys } from '@/lib/project-query-keys'
import * as m from '@/paraglide/messages.js'
import { getLocale } from '@/paraglide/runtime.js'

/**
 * A project's agentic automations (issue 573 step 3): each automation is a
 * plain-language mission with the actions its owner granted at setup. Reading
 * is open to every project role; creating, editing, pausing, deleting and
 * running need an editor, because a run acts as its owner. The server answers
 * `canManage`; the client also asks the project access helper, so a stale
 * membership cannot show controls the API would refuse.
 */

export interface AutomationChannelOption {
    readonly id: string
    readonly name: string
}

export interface ProjectAutomationsData {
    readonly automations: readonly ProjectAutomation[]
    readonly canManage: boolean
    readonly channels: readonly AutomationChannelOption[]
}

const ACTION_LABELS: Record<AutomationAction, () => string> = {
    draft: () => m.automations_action_draft_label(),
    schedule: () => m.automations_action_schedule_label(),
    publish: () => m.automations_action_publish_label(),
    reply_comments: () => m.automations_action_reply_label(),
}

const ALL_ACTIONS: readonly AutomationAction[] = ['draft', 'schedule', 'publish', 'reply_comments']

const EVENT_LABELS: Record<AutomationEventKind, () => string> = {
    comment_received: () => m.automations_event_comment_label(),
    publication_failed: () => m.automations_event_publication_failed_label(),
    feed_item: () => m.automations_event_feed_item_label(),
}

const ALL_EVENT_KINDS: readonly AutomationEventKind[] = [
    'comment_received',
    'publication_failed',
    'feed_item',
]

/** Weekdays in the order a picker reads them: Monday first, Sunday last. */
const WEEKDAY_ORDER: readonly number[] = [1, 2, 3, 4, 5, 6, 0]

/** A schedule wall time in the reader's hour style ("9:00 AM" or "09:00"). */
export function formatScheduleTime(hour: number, minute: number, locale: string): string {
    const formatter = createDateTimeFormatter(locale, {
        hour: clockHourStyle(locale),
        minute: '2-digit',
        timeZone: 'UTC',
    })
    return formatter.format(Date.UTC(2024, 0, 7, hour, minute))
}

function sortedWeekdays(daysOfWeek: readonly number[]): readonly number[] {
    return WEEKDAY_ORDER.filter(day => daysOfWeek.includes(day))
}

/** The one-line trigger summary: manual, an event, or weekdays with their time and zone. */
export function automationTriggerSummary(automation: ProjectAutomation, locale: string): string {
    const { schedule } = automation
    if (automation.triggerKind === 'event' && automation.eventKind !== null) {
        return EVENT_LABELS[automation.eventKind]()
    }
    if (automation.triggerKind !== 'schedule' || schedule === null) {
        return m.automations_trigger_manual_label()
    }
    const days = formatList(
        sortedWeekdays(schedule.daysOfWeek).map(day => formatWeekdayName(day, locale)),
        locale,
        'unit'
    )
    return m.automations_schedule_summary_message({
        days,
        time: formatScheduleTime(schedule.hour, schedule.minute, locale),
        timeZone: schedule.timeZone,
    })
}

/** The granted actions as one readable line, or the words for an empty grant. */
export function automationAllowedActionsSummary(automation: ProjectAutomation): string {
    if (automation.allowedActions.length === 0) return m.automations_actions_none_label()
    return formatList(
        automation.allowedActions.map(action => ACTION_LABELS[action]()),
        getLocale(),
        'unit'
    )
}

function automationChannelsSummary(
    automation: ProjectAutomation,
    channels: readonly AutomationChannelOption[]
): string {
    if (automation.channelIds === null) return m.automations_channels_all_label()
    const nameById = new Map(channels.map(channel => [channel.id, channel.name]))
    return formatList(
        automation.channelIds.map(channelId => nameById.get(channelId) ?? channelId),
        getLocale(),
        'unit'
    )
}

/**
 * The plain message for a refused "run now". The API answers 429 when the
 * kill switch or a budget refused the run before any spend, and 409 while
 * the automation is paused; both deserve words, not the raw server line.
 */
export function automationRunErrorMessage(error: unknown): string {
    if (error instanceof ApiError) {
        if (error.status === 429 && error.code === 'budget_exceeded') {
            return m.automations_run_budget_message()
        }
        if (
            error.status === 409 ||
            error.code === 'automation_paused' ||
            error.code === 'automations_paused'
        ) {
            return m.automations_run_paused_message()
        }
        if (error.status === 429) return m.automations_run_refused_message()
    }
    return formatApiError(error)
}

export function ProjectAutomationsPage({
    headerAction = null,
}: {
    readonly headerAction?: HTMLDivElement | null
} = {}) {
    const { locale } = useLanguage()
    const queryClient = useQueryClient()
    const { access, project } = useProjectDashboard()
    const queryKey = automationQueryKeys.list(project.id)

    const query = useQuery({
        queryKey,
        queryFn: () => listProjectAutomations(project.id),
    })
    const channelsQuery = useQuery({
        queryKey: projectQueryKeys.channels(project.id),
        queryFn: () => api.listChannels(project.id),
    })

    async function invalidate() {
        await queryClient.invalidateQueries({ queryKey })
    }

    if (query.isPending) {
        return <SettingsLoadingState label={m.common_loading()} rows={3} />
    }
    if (query.isError) {
        return (
            <SettingsErrorState
                message={formatApiError(query.error)}
                onRetry={() => void query.refetch()}
                retryLabel={m.common_retry()}
            />
        )
    }
    const data = query.data
    if (!data) return null

    return (
        <ProjectAutomationsView
            data={{
                automations: data.automations,
                canManage: data.canManage && access.canWrite(),
                channels: (channelsQuery.data?.channels ?? []).map(channel => ({
                    id: channel.id,
                    name: channel.name,
                })),
            }}
            headerAction={headerAction}
            locale={locale}
            timeZone={project.timeZone}
            onRefusal={caught => access.reportRefusal(caught)}
            onCreate={async input => {
                await createProjectAutomation(project.id, input)
                await invalidate()
            }}
            onUpdate={async (automationId, input) => {
                await updateProjectAutomation(project.id, automationId, input)
                await invalidate()
            }}
            onDelete={async automationId => {
                await deleteProjectAutomation(project.id, automationId)
                await invalidate()
            }}
            onRunNow={async automationId => {
                const run = await runProjectAutomation(project.id, automationId)
                await invalidate()
                return run
            }}
            onListRuns={async automationId => {
                const result = await listProjectAutomationRuns(project.id, automationId, 20)
                return result.runs
            }}
        />
    )
}

type FormTarget =
    | { readonly kind: 'create' }
    | { readonly kind: 'edit'; readonly automation: ProjectAutomation }
    | null

interface RunsState {
    readonly pending: boolean
    readonly error: string | null
    readonly runs: readonly ProjectAutomationRun[]
}

export function ProjectAutomationsView({
    data,
    headerAction = null,
    locale,
    timeZone,
    onRefusal,
    onCreate,
    onUpdate,
    onDelete,
    onRunNow,
    onListRuns,
}: {
    readonly data: ProjectAutomationsData
    readonly headerAction?: HTMLDivElement | null
    readonly locale: string
    readonly timeZone: string
    readonly onRefusal: (caught: unknown) => void
    readonly onCreate: (input: CreateAutomationInput) => Promise<unknown>
    readonly onUpdate: (automationId: string, input: UpdateAutomationInput) => Promise<unknown>
    readonly onDelete: (automationId: string) => Promise<unknown>
    readonly onRunNow: (automationId: string) => Promise<ProjectAutomationRun>
    readonly onListRuns: (automationId: string) => Promise<readonly ProjectAutomationRun[]>
}) {
    const [busyKey, setBusyKey] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [formTarget, setFormTarget] = useState<FormTarget>(null)
    const [removeTarget, setRemoveTarget] = useState<ProjectAutomation | null>(null)
    const [runsTarget, setRunsTarget] = useState<ProjectAutomation | null>(null)
    const [runsState, setRunsState] = useState<RunsState>({
        pending: false,
        error: null,
        runs: [],
    })

    async function guarded(key: string, action: () => Promise<void>) {
        if (busyKey !== null) return
        setBusyKey(key)
        setError(null)
        try {
            await action()
        } catch (caught) {
            onRefusal(caught)
            setError(formatApiError(caught))
        } finally {
            setBusyKey(null)
        }
    }

    async function runNow(automation: ProjectAutomation) {
        if (busyKey !== null) return
        setBusyKey(`run:${automation.id}`)
        setError(null)
        try {
            const run = await onRunNow(automation.id)
            if (run.status === 'completed') {
                toast.add({ title: m.automations_run_done_message(), type: 'success' })
            } else if (run.status === 'failed') {
                toast.add({ title: m.automations_run_failed_message(), type: 'error' })
            } else if (run.status === 'budget_exceeded') {
                setError(m.automations_run_budget_message())
            } else if (run.status === 'paused') {
                setError(m.automations_run_paused_message())
            }
        } catch (caught) {
            onRefusal(caught)
            setError(automationRunErrorMessage(caught))
        } finally {
            setBusyKey(null)
        }
    }

    function openRuns(automation: ProjectAutomation) {
        setRunsTarget(automation)
        setRunsState({ pending: true, error: null, runs: [] })
        void onListRuns(automation.id)
            .then(runs => setRunsState({ pending: false, error: null, runs }))
            .catch((caught: unknown) => {
                onRefusal(caught)
                setRunsState({
                    pending: false,
                    error: formatApiError(caught),
                    runs: [],
                })
            })
    }

    const formBusy = busyKey === 'save'
    const removeBusy = removeTarget !== null && busyKey === `delete:${removeTarget.id}`
    const createButton = data.canManage ? (
        <Button
            disabled={busyKey !== null}
            onClick={() => {
                setError(null)
                setFormTarget({ kind: 'create' })
            }}
            type="button">
            <AddIcon aria-hidden="true" />
            {m.automations_create_button()}
        </Button>
    ) : null

    return (
        <div className="w-full">
            {data.automations.length > 0 && createButton !== null ? (
                headerAction !== null ? (
                    createPortal(createButton, headerAction)
                ) : (
                    <div className="mb-4 flex justify-end">{createButton}</div>
                )
            ) : null}
            {!data.canManage ? (
                <p className="mb-4 text-sm text-muted-foreground">{m.automations_viewer_note()}</p>
            ) : null}
            {error !== null ? (
                <p className="mb-4 text-sm text-state-failed" role="alert">
                    {error}
                </p>
            ) : null}

            {data.automations.length === 0 ? (
                <EmptyState
                    action={createButton ?? undefined}
                    illustration="task"
                    title={m.automations_empty()}
                />
            ) : (
                <ul className="rounded-lg bg-surface-raised shadow-surface">
                    {data.automations.map(automation => (
                        <AutomationRowItem
                            key={automation.id}
                            automation={automation}
                            busy={
                                busyKey === `run:${automation.id}` ||
                                busyKey === `status:${automation.id}` ||
                                busyKey === `delete:${automation.id}`
                            }
                            canManage={data.canManage}
                            channels={data.channels}
                            locale={locale}
                            timeZone={timeZone}
                            onDelete={() => setRemoveTarget(automation)}
                            onEdit={() => {
                                setError(null)
                                setFormTarget({ kind: 'edit', automation })
                            }}
                            onPauseToggle={() =>
                                void guarded(`status:${automation.id}`, async () => {
                                    const next =
                                        automation.status === 'active' ? 'paused' : 'active'
                                    await onUpdate(automation.id, { status: next })
                                    toast.add({
                                        title:
                                            next === 'paused'
                                                ? m.automations_paused_message()
                                                : m.automations_resumed_message(),
                                        type: 'success',
                                    })
                                })
                            }
                            onRunNow={() => void runNow(automation)}
                            onViewRuns={() => openRuns(automation)}
                        />
                    ))}
                </ul>
            )}

            <Dialog
                open={formTarget !== null}
                onOpenChange={open => {
                    if (!open) setFormTarget(null)
                }}>
                <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
                    {formTarget !== null ? (
                        <AutomationFormContent
                            channels={data.channels}
                            initial={formTarget.kind === 'edit' ? formTarget.automation : null}
                            locale={locale}
                            pending={formBusy}
                            timeZone={timeZone}
                            onCancel={() => setFormTarget(null)}
                            onSubmit={values =>
                                void guarded('save', async () => {
                                    if (formTarget.kind === 'edit') {
                                        await onUpdate(formTarget.automation.id, values)
                                        toast.add({
                                            title: m.automations_updated_message(),
                                            type: 'success',
                                        })
                                    } else {
                                        await onCreate(values)
                                        toast.add({
                                            title: m.automations_created_message(),
                                            type: 'success',
                                        })
                                    }
                                    setFormTarget(null)
                                })
                            }
                        />
                    ) : null}
                </DialogContent>
            </Dialog>

            <Dialog
                open={removeTarget !== null}
                onOpenChange={open => {
                    if (!open) setRemoveTarget(null)
                }}>
                <DialogContent>
                    {removeTarget !== null ? (
                        <RemoveAutomationDialogContent
                            automationName={removeTarget.name}
                            error={error}
                            pending={removeBusy}
                            onCancel={() => {
                                setRemoveTarget(null)
                                setError(null)
                            }}
                            onConfirm={() =>
                                void guarded(`delete:${removeTarget.id}`, async () => {
                                    await onDelete(removeTarget.id)
                                    toast.add({
                                        title: m.automations_deleted_message(),
                                        type: 'success',
                                    })
                                    setRemoveTarget(null)
                                })
                            }
                        />
                    ) : null}
                </DialogContent>
            </Dialog>

            <Dialog
                open={runsTarget !== null}
                onOpenChange={open => {
                    if (!open) setRunsTarget(null)
                }}>
                <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
                    <DialogHeader>
                        <DialogTitle>{m.automations_runs_title()}</DialogTitle>
                        {runsTarget !== null ? (
                            <DialogDescription className="break-words" dir="auto">
                                {runsTarget.name}
                            </DialogDescription>
                        ) : null}
                    </DialogHeader>
                    <AutomationRunsContent
                        error={runsState.error}
                        locale={locale}
                        pending={runsState.pending}
                        runs={runsState.runs}
                        timeZone={timeZone}
                    />
                </DialogContent>
            </Dialog>
        </div>
    )
}

export function AutomationRowItem({
    automation,
    busy,
    canManage,
    channels,
    locale,
    timeZone,
    onDelete,
    onEdit,
    onPauseToggle,
    onRunNow,
    onViewRuns,
}: {
    readonly automation: ProjectAutomation
    readonly busy: boolean
    readonly canManage: boolean
    readonly channels: readonly AutomationChannelOption[]
    readonly locale: string
    readonly timeZone: string
    readonly onDelete: () => void
    readonly onEdit: () => void
    readonly onPauseToggle: () => void
    readonly onRunNow: () => void
    readonly onViewRuns: () => void
}) {
    const paused = automation.status === 'paused'
    return (
        <li className="px-4 py-4 wrap-anywhere">
            <div className="flex flex-wrap items-center gap-2">
                <p className="min-w-0 font-medium" dir="auto">
                    {automation.name}
                </p>
                <StatusText tone={paused ? 'attention' : 'neutral'}>
                    {paused ? m.automations_status_paused_label() : m.common_active()}
                </StatusText>
            </div>
            {paused && automation.pausedReason !== null ? (
                <p className="mt-1 text-sm text-muted-foreground" dir="auto">
                    {m.automations_paused_reason_label({ reason: automation.pausedReason })}
                </p>
            ) : null}
            <p className="mt-1 text-sm text-muted-foreground">
                {automationTriggerSummary(automation, locale)}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
                {automationAllowedActionsSummary(automation)}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
                {m.automations_channels_label()}: {automationChannelsSummary(automation, channels)}
            </p>
            <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                {automation.nextRunAt !== null ? (
                    <span>
                        {m.automations_next_run_label()}:{' '}
                        {formatDateTime(automation.nextRunAt, timeZone, locale)}
                    </span>
                ) : null}
                {automation.lastRunAt !== null ? (
                    <span>
                        {m.automations_last_run_label()}:{' '}
                        {formatDateTime(automation.lastRunAt, timeZone, locale)}
                    </span>
                ) : null}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
                <Button onClick={onViewRuns} size="sm" type="button" variant="secondary">
                    {m.automations_runs_button()}
                </Button>
                {canManage ? (
                    <>
                        <Button
                            aria-busy={busy}
                            disabled={busy || paused}
                            onClick={onRunNow}
                            size="sm"
                            type="button">
                            <PlayIcon aria-hidden="true" />
                            {m.automations_run_button()}
                        </Button>
                        <Button
                            disabled={busy}
                            onClick={onPauseToggle}
                            size="sm"
                            type="button"
                            variant="secondary">
                            {paused ? m.automations_resume_button() : m.automations_pause_button()}
                        </Button>
                        <Button onClick={onEdit} size="sm" type="button" variant="secondary">
                            <Pen2Icon aria-hidden="true" />
                            {m.common_edit()}
                        </Button>
                        <Button onClick={onDelete} size="sm" type="button" variant="ghost">
                            <TrashBinMinimalisticIcon aria-hidden="true" />
                            {m.common_delete()}
                        </Button>
                    </>
                ) : null}
            </div>
        </li>
    )
}

function FieldLabel({
    children,
    htmlFor,
}: {
    readonly children: ReactNode
    readonly htmlFor: string
}) {
    return (
        <label className="text-sm font-medium" htmlFor={htmlFor}>
            {children}
        </label>
    )
}

export interface AutomationFormValues {
    readonly name: string
    readonly instructions: string
    readonly triggerKind: AutomationTriggerKind
    readonly eventKind: AutomationEventKind | null
    readonly schedule: AutomationSchedule | null
    readonly allowedActions: readonly AutomationAction[]
    readonly channelIds: readonly string[] | null
    readonly maxActionsPerRun: number
    readonly perRunTokenCap: number | null
}

export interface AutomationFormFields {
    readonly name: string
    readonly instructions: string
    readonly triggerKind: AutomationTriggerKind
    readonly eventKind?: AutomationEventKind | null
    readonly daysOfWeek: readonly number[]
    readonly time: string
    readonly maxActions: string
    readonly tokenCap: string
}

export type AutomationFormValidation =
    | {
          readonly ok: true
          readonly scheduleTime: {
              readonly hour: number
              readonly minute: number
          } | null
          readonly maxActionsPerRun: number
          readonly perRunTokenCap: number | null
      }
    | { readonly ok: false; readonly problems: readonly string[] }

/**
 * The submit checks for the form, with the parsed numbers beside them. An
 * invalid field blocks the submit instead of falling back silently: a
 * cleared time never becomes midnight, an invalid token cap never becomes
 * unlimited, and max actions outside 1 to 1000 never become the default.
 */
export function validateAutomationForm(fields: AutomationFormFields): AutomationFormValidation {
    const problems: string[] = []
    if (fields.name.trim().length === 0) problems.push(m.common_name_required())
    if (fields.instructions.trim().length === 0) {
        problems.push(m.automations_mission_required_message())
    }
    let scheduleTime: { readonly hour: number; readonly minute: number } | null = null
    if (fields.triggerKind === 'schedule') {
        if (fields.daysOfWeek.length === 0) {
            problems.push(m.automations_days_required_message())
        }
        const match = /^(\d{2}):(\d{2})$/.exec(fields.time.trim())
        const hour = Number(match?.[1] ?? '')
        const minute = Number(match?.[2] ?? '')
        if (match === null || hour > 23 || minute > 59) {
            problems.push(m.automations_time_required_message())
        } else {
            scheduleTime = { hour, minute }
        }
    }
    if (fields.triggerKind === 'event' && (fields.eventKind ?? null) === null) {
        problems.push(m.automations_event_required_message())
    }
    const maxText = fields.maxActions.trim()
    const maxActionsPerRun = /^\d+$/.test(maxText) ? Number(maxText) : Number.NaN
    if (
        !Number.isSafeInteger(maxActionsPerRun) ||
        maxActionsPerRun < 1 ||
        maxActionsPerRun > 1000
    ) {
        problems.push(m.automations_max_actions_invalid_message())
    }
    let perRunTokenCap: number | null = null
    const capText = fields.tokenCap.trim()
    if (capText !== '') {
        const parsed = /^\d+$/.test(capText) ? Number(capText) : Number.NaN
        if (!Number.isSafeInteger(parsed) || parsed < 1) {
            problems.push(m.assistant_budgets_invalid_message())
        } else {
            perRunTokenCap = parsed
        }
    }
    if (problems.length > 0) return { ok: false, problems }
    return { ok: true, scheduleTime, maxActionsPerRun, perRunTokenCap }
}

function pad2(value: number): string {
    return String(value).padStart(2, '0')
}

/**
 * The create and edit form body on its own, so its defaults render without a
 * portal. The `publish` grant starts unchecked for a new automation: posting
 * without review is the one permission an owner must choose on purpose, and
 * the caution beside it appears only once it is on.
 */
export function AutomationFormContent({
    channels,
    initial,
    locale,
    pending,
    timeZone,
    onCancel,
    onSubmit,
}: {
    readonly channels: readonly AutomationChannelOption[]
    readonly initial: ProjectAutomation | null
    readonly locale: string
    readonly pending: boolean
    readonly timeZone: string
    readonly onCancel: () => void
    readonly onSubmit: (values: AutomationFormValues) => void
}) {
    const editing = initial !== null
    const [name, setName] = useState(initial?.name ?? '')
    const [instructions, setInstructions] = useState(initial?.instructions ?? '')
    const [triggerKind, setTriggerKind] = useState<AutomationTriggerKind>(
        initial?.triggerKind ?? 'manual'
    )
    const [eventKind, setEventKind] = useState<AutomationEventKind>(
        initial?.eventKind ?? 'comment_received'
    )
    const [daysOfWeek, setDaysOfWeek] = useState<readonly number[]>(
        initial?.schedule?.daysOfWeek ?? []
    )
    const [time, setTime] = useState(
        initial?.schedule
            ? `${pad2(initial.schedule.hour)}:${pad2(initial.schedule.minute)}`
            : '09:00'
    )
    const [allowedActions, setAllowedActions] = useState<readonly AutomationAction[]>(
        initial?.allowedActions ?? []
    )
    const [allChannels, setAllChannels] = useState(initial === null || initial.channelIds === null)
    const [selectedChannels, setSelectedChannels] = useState<readonly string[]>(
        initial?.channelIds ?? []
    )
    const [maxActions, setMaxActions] = useState(String(initial?.maxActionsPerRun ?? 5))
    const [tokenCap, setTokenCap] = useState(
        initial?.perRunTokenCap === null || initial?.perRunTokenCap === undefined
            ? ''
            : String(initial.perRunTokenCap)
    )
    const [errors, setErrors] = useState<readonly string[]>([])

    const publishAllowed = allowedActions.includes('publish')

    function toggleAction(action: AutomationAction, checked: boolean) {
        setAllowedActions(current =>
            checked ? [...current, action] : current.filter(item => item !== action)
        )
    }

    function toggleDay(day: number, checked: boolean) {
        setDaysOfWeek(current =>
            checked ? [...current, day] : current.filter(item => item !== day)
        )
    }

    function handleSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        if (pending) return
        const result = validateAutomationForm({
            name,
            instructions,
            triggerKind,
            eventKind,
            daysOfWeek,
            time,
            maxActions,
            tokenCap,
        })
        if (!result.ok) {
            setErrors([...result.problems])
            return
        }
        setErrors([])
        onSubmit({
            name: name.trim(),
            instructions: instructions.trim(),
            triggerKind,
            eventKind: triggerKind === 'event' ? eventKind : null,
            schedule:
                result.scheduleTime === null
                    ? null
                    : {
                          daysOfWeek: sortedWeekdays(daysOfWeek),
                          hour: result.scheduleTime.hour,
                          minute: result.scheduleTime.minute,
                          timeZone,
                      },
            allowedActions: ALL_ACTIONS.filter(action => allowedActions.includes(action)),
            channelIds: allChannels ? null : [...selectedChannels],
            maxActionsPerRun: result.maxActionsPerRun,
            perRunTokenCap: result.perRunTokenCap,
        })
    }

    return (
        <form className="flex flex-col gap-5" noValidate onSubmit={handleSubmit}>
            <DialogHeader>
                <DialogTitle>
                    {editing ? m.automations_edit_title() : m.automations_create_title()}
                </DialogTitle>
                <DialogDescription className="sr-only">
                    {m.automations_description()}
                </DialogDescription>
            </DialogHeader>

            {errors.length > 0 ? (
                <div
                    className="flex flex-col gap-1 rounded-lg border border-state-failed/30 bg-state-failed/5 px-3 py-2.5"
                    role="alert">
                    {errors.map(message => (
                        <p className="text-sm text-state-failed" key={message}>
                            {message}
                        </p>
                    ))}
                </div>
            ) : null}

            <div className="flex flex-col gap-1.5">
                <FieldLabel htmlFor="automation-name">{m.automations_name_label()}</FieldLabel>
                <Input
                    autoComplete="off"
                    disabled={pending}
                    id="automation-name"
                    maxLength={200}
                    onChange={event => setName(event.target.value)}
                    placeholder={m.automations_name_placeholder()}
                    value={name}
                />
            </div>

            <div className="flex flex-col gap-1.5">
                <FieldLabel htmlFor="automation-mission">
                    {m.automations_mission_label()}
                </FieldLabel>
                <Textarea
                    disabled={pending}
                    id="automation-mission"
                    maxLength={8000}
                    onChange={event => setInstructions(event.target.value)}
                    placeholder={m.automations_mission_placeholder()}
                    rows={3}
                    value={instructions}
                />
            </div>

            <fieldset className="flex flex-col gap-2.5">
                <legend className="text-sm font-medium">{m.automations_trigger_label()}</legend>
                <div className="grid grid-cols-3 gap-1 rounded-lg border border-border/70 bg-surface-inset p-1">
                    {(
                        [
                            ['manual', m.automations_trigger_manual_label()],
                            ['schedule', m.automations_trigger_schedule_label()],
                            ['event', m.automations_trigger_event_label()],
                        ] as const
                    ).map(([kind, label]) => {
                        const selected = triggerKind === kind
                        return (
                            <label
                                key={kind}
                                className={cn(
                                    'flex cursor-pointer items-center justify-center rounded-md px-2.5 py-1.5 text-center text-xs font-medium transition-colors duration-(--duration-fast) ease-(--ease-standard) focus-within:ring-2 focus-within:ring-ring/50',
                                    selected
                                        ? 'bg-surface-raised text-foreground shadow-surface'
                                        : 'text-muted-foreground hover:text-foreground',
                                    pending && 'pointer-events-none opacity-60'
                                )}>
                                <input
                                    checked={selected}
                                    className="sr-only"
                                    disabled={pending}
                                    name="automation-trigger"
                                    onChange={() => setTriggerKind(kind)}
                                    type="radio"
                                    value={kind}
                                />
                                {label}
                            </label>
                        )
                    })}
                </div>
                {triggerKind === 'event' ? (
                    <div className="flex flex-col gap-1.5 rounded-lg border border-border/60 bg-surface-inset/45 p-2">
                        {ALL_EVENT_KINDS.map(kind => {
                            const selected = eventKind === kind
                            return (
                                <label
                                    key={kind}
                                    className={cn(
                                        'flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-sm transition-colors duration-(--duration-fast)',
                                        selected
                                            ? 'bg-surface-raised font-medium text-foreground shadow-surface'
                                            : 'text-muted-foreground hover:bg-surface-hover hover:text-foreground'
                                    )}>
                                    <input
                                        checked={selected}
                                        className="sr-only"
                                        disabled={pending}
                                        name="automation-event-kind"
                                        onChange={() => setEventKind(kind)}
                                        type="radio"
                                        value={kind}
                                    />
                                    <span
                                        aria-hidden="true"
                                        className={cn(
                                            'flex size-3.5 shrink-0 items-center justify-center rounded-full border',
                                            selected
                                                ? 'border-primary bg-primary'
                                                : 'border-muted-foreground/45'
                                        )}>
                                        {selected ? (
                                            <span className="size-1.5 rounded-full bg-primary-foreground" />
                                        ) : null}
                                    </span>
                                    {EVENT_LABELS[kind]()}
                                </label>
                            )
                        })}
                    </div>
                ) : null}
                {triggerKind === 'schedule' ? (
                    <div className="flex flex-col gap-3 rounded-lg border border-border/60 bg-surface-inset/45 p-3">
                        <div className="flex flex-wrap gap-1.5">
                            {WEEKDAY_ORDER.map(day => {
                                const checked = daysOfWeek.includes(day)
                                return (
                                    <label
                                        className={cn(
                                            'flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors duration-(--duration-fast)',
                                            checked
                                                ? 'border-primary/60 bg-surface-selected text-foreground'
                                                : 'border-border/70 bg-surface-raised text-muted-foreground hover:text-foreground'
                                        )}
                                        key={day}
                                        htmlFor={`automation-day-${day}`}>
                                        <Checkbox
                                            checked={checked}
                                            className="sr-only"
                                            disabled={pending}
                                            id={`automation-day-${day}`}
                                            onCheckedChange={next => toggleDay(day, next)}
                                        />
                                        {formatWeekdayName(day, locale)}
                                    </label>
                                )
                            })}
                        </div>
                        <div className="flex flex-wrap items-center gap-3">
                            <FieldLabel htmlFor="automation-time">
                                {m.automations_time_label()}
                            </FieldLabel>
                            <Input
                                className="w-32"
                                disabled={pending}
                                id="automation-time"
                                onChange={event => setTime(event.target.value)}
                                type="time"
                                value={time}
                            />
                            <span className="text-xs text-muted-foreground">
                                {m.automations_timezone_note({ timeZone })}
                            </span>
                        </div>
                    </div>
                ) : null}
            </fieldset>

            <fieldset className="flex flex-col gap-2">
                <legend className="text-sm font-medium">{m.automations_permissions_label()}</legend>
                <div className="grid gap-2 sm:grid-cols-2">
                    {ALL_ACTIONS.map(action => {
                        const checked = allowedActions.includes(action)
                        return (
                            <label
                                key={action}
                                className={cn(
                                    'flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 text-sm transition-colors duration-(--duration-fast)',
                                    checked
                                        ? 'border-primary/50 bg-surface-selected/70 text-foreground'
                                        : 'border-border/70 bg-surface-inset/35 text-foreground hover:bg-surface-hover'
                                )}
                                htmlFor={`automation-action-${action}`}>
                                <Checkbox
                                    checked={checked}
                                    className="mt-0.5 shrink-0"
                                    disabled={pending}
                                    id={`automation-action-${action}`}
                                    onCheckedChange={next => toggleAction(action, next)}
                                />
                                <span className="min-w-0 leading-snug">
                                    {ACTION_LABELS[action]()}
                                </span>
                            </label>
                        )
                    })}
                </div>
                {publishAllowed ? (
                    <p
                        className="rounded-md border border-state-attention/35 bg-state-attention/10 px-3 py-2 text-xs text-foreground"
                        role="note">
                        {m.automations_publish_warning()}
                    </p>
                ) : null}
            </fieldset>

            <fieldset className="flex flex-col gap-2">
                <legend className="text-sm font-medium">{m.automations_channels_label()}</legend>
                <div className="rounded-lg border border-border/70 bg-surface-inset/35 px-3 py-2.5">
                    <label
                        className="flex cursor-pointer items-center gap-2.5 text-sm"
                        htmlFor="automation-channels-all">
                        <Checkbox
                            checked={allChannels}
                            disabled={pending}
                            id="automation-channels-all"
                            onCheckedChange={checked => setAllChannels(checked)}
                        />
                        {m.automations_channels_all_label()}
                    </label>
                    {!allChannels && channels.length > 0 ? (
                        <div className="mt-2.5 flex flex-wrap gap-2 pt-2.5">
                            {channels.map(channel => (
                                <label
                                    className="flex cursor-pointer items-center gap-2 rounded-md border border-border/70 bg-surface-raised px-2.5 py-1.5 text-xs"
                                    key={channel.id}
                                    htmlFor={`automation-channel-${channel.id}`}>
                                    <Checkbox
                                        checked={selectedChannels.includes(channel.id)}
                                        disabled={pending}
                                        id={`automation-channel-${channel.id}`}
                                        onCheckedChange={checked =>
                                            setSelectedChannels(current =>
                                                checked
                                                    ? [...current, channel.id]
                                                    : current.filter(id => id !== channel.id)
                                            )
                                        }
                                    />
                                    <span dir="auto">{channel.name}</span>
                                </label>
                            ))}
                        </div>
                    ) : null}
                </div>
            </fieldset>

            <details
                className="group rounded-lg border border-border/70 bg-surface-inset/30"
                open={
                    (initial !== null &&
                        (initial.maxActionsPerRun !== 5 || initial.perRunTokenCap !== null)) ||
                    undefined
                }>
                <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2.5 text-xs font-medium text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
                    <span>
                        {m.automations_max_actions_label()} / {m.automations_token_cap_label()}
                    </span>
                    <AltArrowDownIcon
                        aria-hidden="true"
                        className="size-3.5 transition-transform duration-(--duration-fast) group-open:rotate-180"
                    />
                </summary>
                <div className="grid gap-3 px-3 py-3 sm:grid-cols-2">
                    <div className="flex flex-col gap-1.5">
                        <FieldLabel htmlFor="automation-max-actions">
                            {m.automations_max_actions_label()}
                        </FieldLabel>
                        <Input
                            disabled={pending}
                            id="automation-max-actions"
                            inputMode="numeric"
                            max={1000}
                            min={1}
                            onChange={event => setMaxActions(event.target.value)}
                            type="number"
                            value={maxActions}
                        />
                    </div>
                    <div className="flex flex-col gap-1.5">
                        <FieldLabel htmlFor="automation-token-cap">
                            {m.automations_token_cap_label()}
                        </FieldLabel>
                        <Input
                            disabled={pending}
                            id="automation-token-cap"
                            inputMode="numeric"
                            min={1}
                            onChange={event => setTokenCap(event.target.value)}
                            placeholder={m.automations_token_cap_hint()}
                            type="number"
                            value={tokenCap}
                        />
                    </div>
                </div>
            </details>

            <DialogFooter>
                <Button disabled={pending} onClick={onCancel} type="button" variant="ghost">
                    {m.common_cancel()}
                </Button>
                <Button aria-busy={pending} disabled={pending} type="submit">
                    {editing ? m.common_save() : m.automations_create_submit_button()}
                </Button>
            </DialogFooter>
        </form>
    )
}

function automationRunStatusLabel(status: ProjectAutomationRun['status']): string {
    switch (status) {
        case 'completed':
            return m.automations_run_completed_label()
        case 'failed':
            return m.automations_run_failed_label()
        case 'running':
            return m.automations_run_running_label()
        case 'budget_exceeded':
            return m.automations_run_budget_label()
        case 'paused':
            return m.automations_run_paused_label()
    }
}

/** The run history body on its own, so settled runs render without a fetch. */
export function AutomationRunsContent({
    error,
    locale,
    pending,
    runs,
    timeZone,
}: {
    readonly error: string | null
    readonly locale: string
    readonly pending: boolean
    readonly runs: readonly ProjectAutomationRun[]
    readonly timeZone: string
}) {
    if (pending) return <SettingsLoadingState label={m.common_loading()} rows={2} />
    if (error !== null) {
        return (
            <p className="text-sm text-state-failed" role="alert">
                {error}
            </p>
        )
    }
    if (runs.length === 0) {
        return <p className="text-sm text-muted-foreground">{m.automations_runs_empty()}</p>
    }
    return (
        <ul className="flex flex-col gap-4">
            {runs.map(run => (
                <li key={run.id}>
                    <div className="flex flex-wrap items-center gap-2">
                        <StatusText
                            tone={
                                run.status === 'failed' || run.status === 'budget_exceeded'
                                    ? 'critical'
                                    : 'neutral'
                            }>
                            {automationRunStatusLabel(run.status)}
                        </StatusText>
                        <span className="text-sm text-muted-foreground">
                            {run.triggeredBy === 'manual'
                                ? m.automations_run_manual_label()
                                : run.triggeredBy === 'event'
                                  ? m.automations_run_event_label()
                                  : m.automations_run_scheduled_label()}
                        </span>
                        <span className="text-sm text-muted-foreground">
                            {formatDateTime(run.startedAt, timeZone, locale)}
                        </span>
                        <span className="text-sm text-muted-foreground">
                            {m.automations_run_tokens_label()}:{' '}
                            {formatMessageNumber(run.totalTokens, locale)}
                        </span>
                    </div>
                    {run.summary !== null && run.summary.trim().length > 0 ? (
                        <div className="mt-2">
                            <p className="text-xs font-medium text-muted-foreground">
                                {m.automations_run_summary_label()}
                            </p>
                            <p className="mt-0.5 text-sm" dir="auto">
                                {run.summary}
                            </p>
                        </div>
                    ) : null}
                    <div className="mt-2">
                        <p className="text-xs font-medium text-muted-foreground">
                            {m.automations_run_actions_label()}
                        </p>
                        {run.actionsTaken.length > 0 ? (
                            <ul className="mt-0.5 list-disc ps-5 text-sm">
                                {run.actionsTaken.map((action, index) => (
                                    <li dir="auto" key={`${run.id}:${index}`}>
                                        {action}
                                    </li>
                                ))}
                            </ul>
                        ) : (
                            <p className="mt-0.5 text-sm text-muted-foreground">
                                {m.automations_run_no_actions_label()}
                            </p>
                        )}
                    </div>
                    {run.errorMessage !== null && run.errorMessage.trim().length > 0 ? (
                        <div className="mt-2">
                            <p className="text-xs font-medium text-muted-foreground">
                                {m.automations_run_error_label()}
                            </p>
                            <p className="mt-0.5 text-sm text-state-failed" dir="auto">
                                {run.errorMessage}
                            </p>
                        </div>
                    ) : null}
                </li>
            ))}
        </ul>
    )
}

/** The delete confirmation body on its own, so its copy renders without a portal. */
export function RemoveAutomationDialogContent({
    automationName,
    error,
    pending,
    onCancel,
    onConfirm,
}: {
    readonly automationName: string
    readonly error: string | null
    readonly pending: boolean
    readonly onCancel: () => void
    readonly onConfirm: () => void
}) {
    return (
        <>
            <DialogHeader>
                <DialogTitle>{m.automations_delete_title()}</DialogTitle>
                <DialogDescription className="break-words" dir="auto">
                    {automationName}
                </DialogDescription>
            </DialogHeader>
            <p className="text-sm text-muted-foreground">{m.automations_delete_description()}</p>
            {error ? (
                <p className="text-sm text-state-failed" role="alert">
                    {error}
                </p>
            ) : null}
            <DialogFooter>
                <Button disabled={pending} onClick={onCancel} type="button" variant="ghost">
                    {m.common_cancel()}
                </Button>
                <Button
                    aria-busy={pending}
                    disabled={pending}
                    onClick={onConfirm}
                    type="button"
                    variant="destructive">
                    <TrashBinMinimalisticIcon aria-hidden="true" />
                    {m.automations_delete_button()}
                </Button>
            </DialogFooter>
        </>
    )
}

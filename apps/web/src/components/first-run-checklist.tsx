import { Button } from '@postdot/ui/components/button'
import { IconButton } from '@postdot/ui/components/icon-button'
import { CheckIcon } from '@solar-icons/react/linear/check'
import { CloseIcon } from '@solar-icons/react/linear/close'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useEffect, useRef } from 'react'

import { useAgentConnect } from '@/components/agent-connect'
import { api, formatApiError, type OnboardingChecklist } from '@/lib/api'
import { useDashboardGlobal } from '@/lib/dashboard-context'
import {
    firstRunChecklistStepIds,
    isChecklistVisible,
    nextChecklistStep,
    type FirstRunChecklistStepId,
} from '@/lib/first-run-checklist'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

function checklistQueryKey(workspaceId: string | null) {
    return ['onboarding-checklist', workspaceId] as const
}

/**
 * The non-modal first-run checklist, kept compact: every step stays
 * listed, done steps checked and muted so the header count matches the
 * visible rows, the waiting step carries its one action at the row's
 * right edge, and future steps stay muted. Steps tick
 * themselves off from real server data (the query refetches on mount and on
 * focus), and the list disappears for good once the user dismisses it or
 * finishes it. Dismissal is stored per user on the server. Viewers get no
 * guide: they cannot act on any step.
 */
export function FirstRunChecklist({
    interactive = true,
    onCreateProject,
    state: stateProp,
    workspaceId: workspaceIdProp,
}: {
    readonly interactive?: boolean
    readonly onCreateProject?: () => void
    /** Shared state from the host page query, so guidance and bars flip together. */
    readonly state?: OnboardingChecklist
    readonly workspaceId?: string | null
}) {
    useLanguage()
    const queryClient = useQueryClient()
    const { projects, selectedWorkspaceId } = useDashboardGlobal()
    const { openAgentConnect } = useAgentConnect()
    const targetProjectId = projects[0]?.id ?? null
    const autoDismissed = useRef(false)

    const effectiveWorkspaceId =
        workspaceIdProp !== undefined ? workspaceIdProp : selectedWorkspaceId
    const query = useQuery({
        queryKey: checklistQueryKey(effectiveWorkspaceId),
        queryFn: () => api.getOnboardingChecklist(effectiveWorkspaceId),
        enabled: stateProp === undefined,
    })
    const dismissal = useMutation({
        mutationFn: (dismissed: boolean) =>
            api.setOnboardingChecklistDismissal(dismissed, effectiveWorkspaceId),
        onSuccess: state => {
            queryClient.setQueryData(checklistQueryKey(effectiveWorkspaceId), state)
        },
    })

    const state = stateProp ?? query.data
    // Finishing the last step dismisses the checklist for good, on every device.
    useEffect(() => {
        if (state?.complete === true && !state.dismissed && !autoDismissed.current) {
            autoDismissed.current = true
            dismissal.mutate(true)
        }
        // Only the transition into complete matters here.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [state?.complete, state?.dismissed])

    if (!interactive || state === undefined || !isChecklistVisible(state)) return null

    const steps = state.steps
    const doneCount = firstRunChecklistStepIds.filter(id => steps[id]).length
    const next = nextChecklistStep(steps)
    const labels: Record<FirstRunChecklistStepId, string> = {
        project: m.checklist_step_project(),
        channel: m.checklist_step_channel(),
        draft: m.checklist_step_draft(),
        scheduled: m.checklist_step_scheduled(),
        agent: m.agent_connect_title(),
    }

    function stepAction(id: FirstRunChecklistStepId) {
        if (id !== next) return null
        if (id === 'agent') {
            return (
                <Button size="sm" type="button" onClick={openAgentConnect}>
                    {m.checklist_action_connect()}
                </Button>
            )
        }
        if (id === 'project') {
            return onCreateProject === undefined ? null : (
                <Button size="sm" type="button" onClick={onCreateProject}>
                    {labels.project}
                </Button>
            )
        }
        if (targetProjectId === null) return null
        if (id === 'channel') {
            return (
                <Button
                    nativeButton={false}
                    render={
                        <Link
                            params={{ projectId: targetProjectId }}
                            search={{ add: true }}
                            to="/dashboard/projects/$projectId/channels"
                        />
                    }
                    size="sm">
                    {m.channel_add()}
                </Button>
            )
        }
        if (id === 'draft') {
            return (
                <Button
                    nativeButton={false}
                    render={
                        <Link
                            params={{ projectId: targetProjectId }}
                            search={{ date: undefined }}
                            to="/dashboard/projects/$projectId/publications/new"
                        />
                    }
                    size="sm">
                    {m.checklist_action_draft()}
                </Button>
            )
        }
        return (
            <Button
                nativeButton={false}
                render={
                    <Link
                        params={{ projectId: targetProjectId }}
                        search={{ filter: 'draft', sort: undefined, tagIds: undefined }}
                        to="/dashboard/projects/$projectId/queue"
                    />
                }
                size="sm">
                {m.checklist_action_schedule()}
            </Button>
        )
    }

    return (
        <section
            aria-label={m.checklist_title()}
            className="mb-4 rounded-lg border border-border bg-surface-raised px-4 py-3 shadow-surface page-sm:px-5">
            <div className="flex items-center gap-3">
                <h2 className="text-sm font-medium">{m.checklist_title()}</h2>
                <span className="ml-auto flex items-center gap-2">
                    <span className="text-xs text-muted-foreground">
                        {m.checklist_progress_done({
                            done: doneCount,
                            total: firstRunChecklistStepIds.length,
                        })}
                    </span>
                    <span
                        aria-hidden="true"
                        className="h-1 w-16 overflow-hidden rounded-full bg-border">
                        <span
                            className="block h-full bg-foreground"
                            style={{
                                width: `${(doneCount / firstRunChecklistStepIds.length) * 100}%`,
                            }}
                        />
                    </span>
                    <IconButton
                        label={m.checklist_dismiss()}
                        onClick={() => dismissal.mutate(true)}
                        size="icon-sm"
                        variant="ghost">
                        <CloseIcon aria-hidden="true" className="size-4" />
                    </IconButton>
                </span>
            </div>
            <ol className="mt-1">
                {firstRunChecklistStepIds.map(id => {
                    const done = steps[id]
                    const isNext = id === next
                    const action = stepAction(id)
                    return (
                        <li key={id} className="flex items-center gap-2 py-1.5">
                            {done ? (
                                <CheckIcon
                                    aria-hidden="true"
                                    className="size-4 shrink-0 text-muted-foreground"
                                />
                            ) : (
                                <span
                                    aria-hidden="true"
                                    className="size-4 shrink-0 rounded-full border border-border"
                                />
                            )}
                            <span
                                className={
                                    isNext && !done
                                        ? 'text-sm font-medium'
                                        : 'text-sm text-muted-foreground'
                                }>
                                {labels[id]}
                            </span>
                            {action !== null ? (
                                <span className="ml-auto shrink-0">{action}</span>
                            ) : null}
                        </li>
                    )
                })}
            </ol>
            {dismissal.isError ? (
                <p role="alert" className="mt-2 text-sm text-state-failed">
                    {formatApiError(dismissal.error)}
                </p>
            ) : null}
        </section>
    )
}

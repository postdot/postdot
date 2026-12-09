import { Button } from '@postdot/ui/components/button'
import { IconButton } from '@postdot/ui/components/icon-button'
import { CheckIcon } from '@solar-icons/react/linear/check'
import { CloseIcon } from '@solar-icons/react/linear/close'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useEffect, useRef } from 'react'

import { useAgentConnect } from '@/components/agent-connect'
import { api, formatApiError } from '@/lib/api'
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
 * The non-modal first-run checklist. Steps tick themselves off from real
 * server data (the query refetches on mount and on focus), the one waiting
 * step carries its action, and the list disappears for good once the user
 * dismisses it or finishes it. Dismissal is stored per user on the server.
 */
export function FirstRunChecklist({ onCreateProject }: { readonly onCreateProject?: () => void }) {
    useLanguage()
    const queryClient = useQueryClient()
    const { projects, selectedWorkspaceId } = useDashboardGlobal()
    const { openAgentConnect } = useAgentConnect()
    const targetProjectId = projects[0]?.id ?? null
    const autoDismissed = useRef(false)

    const query = useQuery({
        queryKey: checklistQueryKey(selectedWorkspaceId),
        queryFn: () => api.getOnboardingChecklist(selectedWorkspaceId),
    })
    const dismissal = useMutation({
        mutationFn: (dismissed: boolean) =>
            api.setOnboardingChecklistDismissal(dismissed, selectedWorkspaceId),
        onSuccess: state => {
            queryClient.setQueryData(checklistQueryKey(selectedWorkspaceId), state)
        },
    })

    const state = query.data
    // Finishing the last step dismisses the checklist for good, on every device.
    useEffect(() => {
        if (state?.complete === true && !state.dismissed && !autoDismissed.current) {
            autoDismissed.current = true
            dismissal.mutate(true)
        }
        // Only the transition into complete matters here.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [state?.complete, state?.dismissed])

    if (state === undefined || !isChecklistVisible(state)) return null

    const next = nextChecklistStep(state.steps)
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
                    {m.nav_create_project()}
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
                    {m.overview_new_publication()}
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
            <div className="flex items-center justify-between gap-3">
                <h2 className="text-sm font-medium">{m.checklist_title()}</h2>
                <IconButton
                    label={m.checklist_dismiss()}
                    onClick={() => dismissal.mutate(true)}
                    size="icon-sm"
                    variant="ghost">
                    <CloseIcon aria-hidden="true" className="size-4" />
                </IconButton>
            </div>
            <ol className="mt-1">
                {firstRunChecklistStepIds.map(id => {
                    const done = state.steps[id]
                    return (
                        <li key={id} className="flex items-center gap-3 py-1.5">
                            {done ? (
                                <CheckIcon
                                    aria-hidden="true"
                                    className="size-4 shrink-0 text-state-success"
                                />
                            ) : (
                                <span
                                    aria-hidden="true"
                                    className="size-4 shrink-0 rounded-full border border-border"
                                />
                            )}
                            <span
                                className={
                                    done ? 'text-sm text-muted-foreground' : 'text-sm font-medium'
                                }>
                                {labels[id]}
                            </span>
                            <span className="ml-auto shrink-0">{stepAction(id)}</span>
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

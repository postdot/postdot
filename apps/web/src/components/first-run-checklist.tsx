import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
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
import { cn } from '@postdot/ui/lib/utils'
import { CheckIcon } from '@solar-icons/react/linear/check'
import { CloseIcon } from '@solar-icons/react/linear/close'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useLocation, useNavigate } from '@tanstack/react-router'
import {
    createContext,
    useContext,
    useEffect,
    useMemo,
    useRef,
    useState,
    type ReactNode,
} from 'react'

import { useAgentConnect } from '@/components/agent-connect'
import { api, formatApiError, type OnboardingChecklist } from '@/lib/api'
import { useDashboardGlobal } from '@/lib/dashboard-context'
import {
    firstRunChecklistStepIds,
    isChecklistVisible,
    nextChecklistStep,
    onboardingChecklistQueryKey,
    resolveChecklistTargetProjectId,
    type FirstRunChecklistStepId,
} from '@/lib/first-run-checklist'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

/** Window event the account menu and command palette use to reopen the guide. */
export const gettingStartedOpenEvent = 'postdot:getting-started-open'

const GettingStartedOpenContext = createContext<{
    readonly open: boolean
    readonly setOpen: (open: boolean) => void
} | null>(null)

/**
 * Holds the launcher popover's open state above the dashboard shells.
 * The shells swap (empty, selection, project) on navigation and remount
 * the header with them; without this, a popover opened just before the
 * swap would close under the person who opened it.
 */
export function GettingStartedProvider({ children }: { readonly children: ReactNode }) {
    const [open, setOpen] = useState(false)
    const value = useMemo(() => ({ open, setOpen }), [open])
    return (
        <GettingStartedOpenContext.Provider value={value}>
            {children}
        </GettingStartedOpenContext.Provider>
    )
}

/**
 * Restores a dismissed guide on the server, then asks the shell launcher to
 * open it. Works from the account menu and the command palette, wherever
 * they are mounted.
 */
export async function reopenFirstRunChecklist(
    queryClient: ReturnType<typeof useQueryClient>,
    workspaceId: string | null
) {
    try {
        const state = await api.setOnboardingChecklistDismissal(false, workspaceId)
        queryClient.setQueryData(onboardingChecklistQueryKey(workspaceId), state)
        // Dismissal is per user on the server, so every workspace entry
        // must refresh, not only the one that was restored.
        void queryClient.invalidateQueries({ queryKey: ['onboarding-checklist'] })
    } catch {
        // The launcher still opens with the last known state below.
    }
    window.dispatchEvent(new Event(gettingStartedOpenEvent))
}

interface ChecklistModel {
    readonly state: OnboardingChecklist
    readonly workspaceId: string | null
    readonly workspaceName: string | null
    readonly workspaceProjects: readonly { readonly id: string; readonly name: string }[]
    /** The visible-context project a step may act in; null means ask which project. */
    readonly targetProjectId: string | null
    readonly dismiss: () => void
    readonly dismissError: string | null
}

function useChecklistModel(args: {
    readonly selectedProjectId?: string | null
    readonly state?: OnboardingChecklist
    readonly workspaceId?: string | null
}): ChecklistModel | null {
    useLanguage()
    const queryClient = useQueryClient()
    const { pathname } = useLocation()
    const global = useDashboardGlobal()
    const effectiveWorkspaceId =
        args.workspaceId !== undefined ? args.workspaceId : global.selectedWorkspaceId
    const query = useQuery({
        queryKey: onboardingChecklistQueryKey(effectiveWorkspaceId),
        queryFn: () => api.getOnboardingChecklist(effectiveWorkspaceId),
        enabled: args.state === undefined,
    })
    const dismissal = useMutation({
        mutationFn: (dismissed: boolean) =>
            api.setOnboardingChecklistDismissal(dismissed, effectiveWorkspaceId),
        onSuccess: state => {
            queryClient.setQueryData(onboardingChecklistQueryKey(effectiveWorkspaceId), state)
            // The server dismissal is per user, not per workspace: refresh
            // every workspace's cached entry so the guide hides everywhere.
            void queryClient.invalidateQueries({ queryKey: ['onboarding-checklist'] })
        },
    })
    const state = args.state ?? query.data
    if (state === undefined) return null

    const routeProjectId = pathname.match(/^\/dashboard\/projects\/([^/]+)/)?.[1] ?? null
    const selectedProjectId =
        args.selectedProjectId !== undefined ? args.selectedProjectId : routeProjectId
    // An unknown workspace (no id resolved) yields no projects at all:
    // never every project the user can see anywhere.
    const workspaceProjects = global.projects.filter(
        project => project.workspaceId === effectiveWorkspaceId
    )
    return {
        state,
        workspaceId: effectiveWorkspaceId,
        workspaceName:
            global.workspaces.find(workspace => workspace.id === effectiveWorkspaceId)?.name ??
            null,
        workspaceProjects,
        targetProjectId: resolveChecklistTargetProjectId({
            workspaceProjectIds: workspaceProjects.map(project => project.id),
            selectedProjectId,
        }),
        dismiss: () => dismissal.mutate(true),
        dismissError: dismissal.isError ? formatApiError(dismissal.error) : null,
    }
}

function stepLabels(): Record<FirstRunChecklistStepId, string> {
    return {
        project: m.checklist_step_project(),
        channel: m.checklist_step_channel(),
        draft: m.checklist_step_draft(),
        scheduled: m.checklist_step_scheduled(),
        agent: m.agent_connect_title(),
    }
}

function stepActionLabel(id: FirstRunChecklistStepId): string {
    switch (id) {
        case 'channel':
            return m.channel_add()
        case 'draft':
            return m.checklist_action_draft()
        case 'scheduled':
            return m.checklist_action_schedule()
        case 'agent':
            return m.checklist_action_connect()
        case 'project':
            return m.checklist_step_project()
    }
}

/**
 * The step list shared by the Projects page card and the floating launcher
 * popover. Done steps carry a check, the one waiting step is highlighted
 * with its single action, and later steps stay quiet text. Channel, draft
 * and schedule actions act in the visible project; with no project
 * selected they first ask which project of the current workspace, and
 * cancelling that question changes nothing.
 */
function ChecklistList({
    model,
    onCreateProject,
    onActionTaken,
    createProjectWorkspaceId,
}: {
    readonly model: ChecklistModel
    readonly onCreateProject?: () => void
    readonly onActionTaken?: () => void
    readonly createProjectWorkspaceId?: string | null
}) {
    const navigate = useNavigate()
    const { openAgentConnect } = useAgentConnect()
    const [pickerStep, setPickerStep] = useState<FirstRunChecklistStepId | null>(null)
    const [pickerProjectId, setPickerProjectId] = useState<string | null>(null)
    const { state } = model
    const labels = stepLabels()
    const doneCount = firstRunChecklistStepIds.filter(id => state.steps[id]).length
    const next = nextChecklistStep(state.steps)

    function closePicker() {
        setPickerStep(null)
        setPickerProjectId(null)
    }

    function goToStep(id: FirstRunChecklistStepId, projectId: string) {
        onActionTaken?.()
        if (id === 'channel') {
            void navigate({
                to: '/dashboard/projects/$projectId/channels',
                params: { projectId },
                search: { add: true },
            })
        } else if (id === 'draft') {
            void navigate({
                to: '/dashboard/projects/$projectId/publications/new',
                params: { projectId },
                search: { date: undefined },
            })
        } else if (id === 'scheduled') {
            void navigate({
                to: '/dashboard/projects/$projectId/queue',
                params: { projectId },
                search: { filter: 'draft', sort: undefined, tagIds: undefined },
            })
        }
    }

    function stepAction(id: FirstRunChecklistStepId) {
        if (id !== next) return null
        if (id === 'agent') {
            return (
                <Button
                    size="sm"
                    type="button"
                    onClick={() => {
                        onActionTaken?.()
                        openAgentConnect()
                    }}>
                    {m.checklist_action_connect()}
                </Button>
            )
        }
        if (id === 'project') {
            if (onCreateProject !== undefined) {
                return (
                    <Button size="sm" type="button" onClick={onCreateProject}>
                        {labels.project}
                    </Button>
                )
            }
            return createProjectWorkspaceId === undefined ? null : (
                <Button
                    nativeButton={false}
                    render={
                        <Link
                            search={{
                                workspaceId: createProjectWorkspaceId ?? undefined,
                                projectId: 'none',
                            }}
                            to="/dashboard"
                        />
                    }
                    size="sm">
                    {labels.project}
                </Button>
            )
        }
        if (model.targetProjectId !== null) {
            const projectId = model.targetProjectId
            if (id === 'channel') {
                return (
                    <Button
                        nativeButton={false}
                        render={
                            <Link
                                params={{ projectId }}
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
                                params={{ projectId }}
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
                            params={{ projectId }}
                            search={{ filter: 'draft', sort: undefined, tagIds: undefined }}
                            to="/dashboard/projects/$projectId/queue"
                        />
                    }
                    size="sm">
                    {m.checklist_action_schedule()}
                </Button>
            )
        }
        if (model.workspaceProjects.length === 0) return null
        return (
            <Button
                size="sm"
                type="button"
                onClick={() => {
                    setPickerProjectId(null)
                    setPickerStep(id)
                }}>
                {stepActionLabel(id)}
            </Button>
        )
    }

    return (
        <>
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
                        onClick={() => {
                            onActionTaken?.()
                            model.dismiss()
                        }}
                        size="icon-sm"
                        variant="ghost">
                        <CloseIcon aria-hidden="true" className="size-4" />
                    </IconButton>
                </span>
            </div>
            <ol className="mt-1">
                {firstRunChecklistStepIds.map(id => {
                    const done = state.steps[id]
                    const isNext = id === next && !done
                    const action = stepAction(id)
                    return (
                        <li
                            key={id}
                            aria-current={isNext ? 'step' : undefined}
                            className={cn(
                                'flex items-center gap-2 rounded-md px-2 py-1.5',
                                isNext && 'bg-surface-selected'
                            )}>
                            {done ? (
                                <CheckIcon
                                    aria-hidden="true"
                                    className="size-4 shrink-0 text-muted-foreground"
                                />
                            ) : (
                                <span aria-hidden="true" className="size-4 shrink-0" />
                            )}
                            <span
                                className={
                                    isNext
                                        ? 'text-sm font-medium text-foreground'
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
            {model.dismissError !== null ? (
                <p role="alert" className="mt-2 text-sm text-state-failed">
                    {model.dismissError}
                </p>
            ) : null}
            <Dialog
                open={pickerStep !== null}
                onOpenChange={open => {
                    if (!open) closePicker()
                }}>
                <DialogContent aria-describedby={undefined} className="sm:max-w-md">
                    <DialogHeader>
                        <DialogTitle>{pickerStep === null ? '' : labels[pickerStep]}</DialogTitle>
                        {model.workspaceName !== null ? (
                            <p className="text-sm text-muted-foreground">{model.workspaceName}</p>
                        ) : null}
                    </DialogHeader>
                    <Field className="gap-1.5">
                        <FieldLabel htmlFor="checklist-project-picker">
                            {m.channel_transfer_choose()}
                        </FieldLabel>
                        <Select
                            value={pickerProjectId}
                            onValueChange={setPickerProjectId}
                            items={model.workspaceProjects.map(project => ({
                                value: project.id,
                                label: project.name,
                            }))}>
                            <SelectTrigger id="checklist-project-picker" className="w-full">
                                <SelectValue placeholder={m.channel_transfer_choose()} />
                            </SelectTrigger>
                            <SelectContent>
                                {model.workspaceProjects.map(project => (
                                    <SelectItem key={project.id} value={project.id}>
                                        {project.name}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </Field>
                    <DialogFooter>
                        <Button type="button" variant="ghost" onClick={closePicker}>
                            {m.common_cancel()}
                        </Button>
                        <Button
                            type="button"
                            disabled={pickerProjectId === null || pickerStep === null}
                            onClick={() => {
                                if (pickerStep === null || pickerProjectId === null) return
                                const step = pickerStep
                                const projectId = pickerProjectId
                                closePicker()
                                goToStep(step, projectId)
                            }}>
                            {pickerStep === null ? '' : stepActionLabel(pickerStep)}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </>
    )
}

/**
 * The inline first-run card, shown as the Projects page's primary content
 * while the guide is active. Steps derive from real server data for the
 * current workspace; finishing a step never dismisses the guide on its
 * own, and only the explicit hide action dismisses it.
 */
export function FirstRunChecklist({
    interactive = true,
    onCreateProject,
    selectedProjectId,
    state: stateProp,
    workspaceId: workspaceIdProp,
}: {
    readonly interactive?: boolean
    readonly onCreateProject?: () => void
    readonly selectedProjectId?: string | null
    /** Shared state from the host page query, so guidance and bars flip together. */
    readonly state?: OnboardingChecklist
    readonly workspaceId?: string | null
}) {
    const model = useChecklistModel({
        selectedProjectId,
        state: stateProp,
        workspaceId: workspaceIdProp,
    })
    if (!interactive || model === null || !isChecklistVisible(model.state)) return null
    return (
        <section
            aria-label={m.checklist_title()}
            className="mb-4 rounded-lg border border-border bg-surface-raised px-4 py-3 shadow-surface page-sm:px-5">
            <ChecklistList model={model} onCreateProject={onCreateProject} />
        </section>
    )
}

/**
 * The guide inside projects: a small header launcher with a progress
 * ring, in the page flow so it never covers a control. It stays mounted
 * across navigation so the account menu and the command palette can
 * reopen the guide after dismissal; opening it restores the server
 * dismissal first. Hidden while the inline card already shows on the
 * Projects page.
 */
export function FirstRunChecklistLauncher({
    interactive = true,
    selectedProjectId,
    workspaceId,
}: {
    readonly interactive?: boolean
    readonly selectedProjectId?: string | null
    readonly workspaceId?: string | null
}) {
    const externalOpen = useContext(GettingStartedOpenContext)
    const [localOpen, setLocalOpen] = useState(false)
    const open = externalOpen?.open ?? localOpen
    const setOpen = externalOpen?.setOpen ?? setLocalOpen
    const queryClient = useQueryClient()
    const { dialogOpen } = useAgentConnect()
    const model = useChecklistModel({ selectedProjectId, workspaceId })
    const wasDialogOpen = useRef(false)

    useEffect(() => {
        function onOpenRequest() {
            setOpen(true)
        }
        window.addEventListener(gettingStartedOpenEvent, onOpenRequest)
        return () => window.removeEventListener(gettingStartedOpenEvent, onOpenRequest)
    }, [])

    // Minting a key in the connect wizard ticks the agent step on the
    // server; refresh when the wizard closes so the ring and the guide's
    // completion follow without a reload.
    useEffect(() => {
        if (dialogOpen) {
            wasDialogOpen.current = true
            return
        }
        if (!wasDialogOpen.current) return
        wasDialogOpen.current = false
        void queryClient.invalidateQueries({
            queryKey: onboardingChecklistQueryKey(model?.workspaceId ?? workspaceId ?? null),
        })
    }, [dialogOpen, model?.workspaceId, queryClient, workspaceId])

    if (!interactive || model === null) return null
    const visible = isChecklistVisible(model.state)
    if (!visible && !open) return null

    const doneCount = firstRunChecklistStepIds.filter(id => model.state.steps[id]).length
    const total = firstRunChecklistStepIds.length
    const radius = 17
    const circumference = 2 * Math.PI * radius
    const progressLabel = m.checklist_progress_done({ done: doneCount, total })

    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger
                render={
                    <Button
                        type="button"
                        variant="ghost"
                        aria-label={`${m.checklist_title()}. ${progressLabel}`}
                        aria-expanded={open}
                        className="size-8 shrink-0 rounded-full bg-surface-raised p-0 text-foreground ring-1 ring-border hover:bg-surface-hover">
                        <span
                            aria-hidden="true"
                            className="relative grid size-6 place-items-center">
                            <svg
                                viewBox="0 0 40 40"
                                className="absolute inset-0 size-full -rotate-90">
                                <circle
                                    cx="20"
                                    cy="20"
                                    r={radius}
                                    fill="none"
                                    stroke="currentColor"
                                    strokeOpacity="0.18"
                                    strokeWidth="2.5"
                                />
                                <circle
                                    cx="20"
                                    cy="20"
                                    r={radius}
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="2.5"
                                    strokeLinecap="round"
                                    strokeDasharray={circumference}
                                    strokeDashoffset={circumference * (1 - doneCount / total)}
                                />
                            </svg>
                        </span>
                    </Button>
                }
            />
            <PopoverContent
                align="end"
                side="bottom"
                sideOffset={8}
                className="w-[min(22rem,calc(100vw-2rem))] p-4"
                aria-label={m.checklist_title()}>
                <ChecklistList
                    model={model}
                    createProjectWorkspaceId={model.workspaceId}
                    onActionTaken={() => setOpen(false)}
                />
            </PopoverContent>
        </Popover>
    )
}

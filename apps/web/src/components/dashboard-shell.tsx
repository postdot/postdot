import { Alert, AlertDescription, AlertTitle } from '@postdot/ui/components/alert'
import { Button } from '@postdot/ui/components/button'
import { SidebarInset, SidebarProvider } from '@postdot/ui/components/sidebar'
import { useLocation } from '@tanstack/react-router'
import {
    lazy,
    Suspense,
    useLayoutEffect,
    useRef,
    type CSSProperties,
    type FormEvent,
    type ReactNode,
} from 'react'

import { AssistantAvailability } from '@/components/assistant-availability'
import { useAssistantWorkspace } from '@/components/assistant-workspace-context'
import {
    AssistantModeSwitch,
    AssistantPaneControls,
    AssistantLauncher,
    AssistantSeparator,
    useAssistantFrameWidth,
} from '@/components/assistant-workspace-controls'
import { DashboardHeader } from '@/components/dashboard-header'
import { DashboardSidebar, workspaceSection } from '@/components/dashboard-sidebar'
import { RecoveryNotice } from '@/components/recovery-settings'
import type { Channel, Project, ProjectMemberRole, PublisherConnection, Session } from '@/lib/api'
import { clampPaneWidth } from '@/lib/assistant-layout'
import { useDashboardGlobal } from '@/lib/dashboard-context'
import { useLanguage } from '@/lib/i18n'
import { isInstallationSettingsSection } from '@/lib/installation-settings'
import * as m from '@/paraglide/messages.js'

import { CadenceConfirmationDialog } from './cadence-confirmation-dialog'

const AssistantConversation = lazy(() =>
    import('./assistant-panel').then(module => ({ default: module.AssistantConversation }))
)

interface DashboardShellProps {
    readonly children: ReactNode
    readonly channels: readonly Channel[]
    readonly error: string | null
    readonly onCreateProject: (event: FormEvent<HTMLFormElement>) => void
    readonly onProjectChange: (projectId: string | null) => void
    readonly onSignOut: () => void
    readonly pending: boolean
    readonly projectName: string
    readonly projects: readonly Project[]
    readonly publisherConnections: readonly PublisherConnection[]
    readonly projectRole: ProjectMemberRole | null
    readonly selectedProject: Project | null
    readonly session: Session
    readonly onProjectNameChange: (value: string) => void
}

export function DashboardShell({
    children,
    channels,
    error,
    onCreateProject,
    onProjectChange,
    onSignOut,
    pending,
    projectName,
    projects,
    publisherConnections,
    projectRole,
    selectedProject,
    session,
    onProjectNameChange,
}: DashboardShellProps) {
    const { pathname } = useLocation()
    useLanguage()
    const workspace = useAssistantWorkspace()
    const frame = useRef<HTMLDivElement>(null)
    const column = useRef<HTMLDivElement>(null)
    const separator = useRef<HTMLDivElement>(null)
    const launcher = useRef<HTMLButtonElement>(null)
    const conversation = useRef<HTMLDivElement>(null)
    const launchedPane = useRef(false)
    const available = useAssistantFrameWidth(frame, separator, workspace.split)
    const pageWidth = clampPaneWidth(workspace.preferences.fraction * available, available)
    const showPage = !workspace.assistant || workspace.split || workspace.phonePage
    useLayoutEffect(() => {
        const position = workspace.restoreScroll.current
        if (!showPage) {
            window.scrollTo(0, 0)
        } else if (workspace.boundedPage) {
            window.scrollTo(0, 0)
            if (column.current && position !== null) column.current.scrollTop = position
        } else if (position !== null) {
            window.scrollTo(0, position)
        }
        if (showPage) workspace.restoreScroll.current = null
    }, [pathname, showPage, workspace.boundedPage, workspace.restoreScroll])

    const showLauncher = workspace.enabled && !workspace.assistant && !workspace.showConversation
    useLayoutEffect(() => {
        if (!launchedPane.current) return
        if (workspace.showConversation) {
            conversation.current?.focus({ preventScroll: true })
        } else if (showLauncher) {
            launcher.current?.focus({ preventScroll: true })
            launchedPane.current = false
        }
    }, [showLauncher, workspace.showConversation])

    const isPublicationRoute =
        pathname.includes('/publications/') && !pathname.endsWith('/publications/new')
    const activeSection = workspaceSection(pathname)
    const isUserPreferences =
        activeSection === 'preferences' ||
        activeSection === 'preferences-api-keys' ||
        activeSection === 'preferences-account'
    const isWorkspaceSettings =
        activeSection === 'settings-workspace' || activeSection === 'settings-workspace-settings'
    const isInstanceSettings =
        activeSection === 'settings-archives' ||
        activeSection === 'settings-help' ||
        isInstallationSettingsSection(activeSection) ||
        activeSection === 'settings-access' ||
        activeSection === 'settings-provider-applications' ||
        activeSection === 'settings-diagnostics'
    const global = useDashboardGlobal()
    const selectedProjectId = selectedProject?.id ?? null
    const selectedWorkspaceId = selectedProject?.workspaceId ?? global.selectedWorkspaceId
    const shellProjects =
        selectedProject !== null && !projects.some(project => project.id === selectedProject.id)
            ? [...projects, selectedProject]
            : projects

    return (
        <SidebarProvider
            className="bg-surface-canvas"
            style={{ '--sidebar-width-icon': '3rem' } as CSSProperties}>
            <CadenceConfirmationDialog channels={channels} />
            <DashboardSidebar
                activeSection={activeSection}
                channels={channels}
                isInstanceAdmin={global.isInstanceAdmin}
                isInstanceSettings={isInstanceSettings}
                isWorkspaceSettings={isWorkspaceSettings}
                isUserPreferences={isUserPreferences}
                isPublicationRoute={isPublicationRoute}
                onProjectCategoryChange={global.onProjectCategoryChange}
                pending={pending}
                projects={shellProjects}
                categories={global.categories}
                publisherConnections={publisherConnections}
                projectRole={projectRole}
                selectedProjectId={selectedProjectId}
                selectedWorkspaceId={selectedWorkspaceId}
                workspaces={global.workspaces}
            />

            <SidebarInset className="min-w-0 overflow-visible bg-surface-canvas">
                <DashboardHeader
                    canCreateWorkspace={global.canCreateWorkspace}
                    categories={global.categories}
                    isUserPreferences={isUserPreferences}
                    onCreateProject={onCreateProject}
                    onCreateWorkspace={global.onCreateWorkspace}
                    onProjectChange={onProjectChange}
                    onProjectNameChange={onProjectNameChange}
                    onProjectTimeZoneChange={global.onProjectTimeZoneChange}
                    onWorkspaceChange={global.onWorkspaceChange}
                    onWorkspaceNameChange={global.onWorkspaceNameChange}
                    onSignOut={onSignOut}
                    pending={pending}
                    projectId={selectedProjectId}
                    projectName={projectName}
                    projectTimeZone={global.projectTimeZone}
                    projects={shellProjects}
                    session={session}
                    workspaceId={selectedWorkspaceId}
                    workspaceName={global.workspaceName}
                    workspaces={global.workspaces}
                />
                <div className="px-3 pb-2 md:hidden">
                    <AssistantModeSwitch />
                </div>
                {workspace.phonePage && (
                    <div className="bg-surface-background px-3 pt-2">
                        <Button variant="ghost" size="sm" onClick={workspace.closeBeside}>
                            {m.assistant_back_to_conversation()}
                        </Button>
                    </div>
                )}
                <div
                    ref={frame}
                    data-dashboard-panes="true"
                    data-pane-side={workspace.split ? workspace.preferences.side : undefined}
                    className={
                        'relative isolate flex bg-surface-background md:rounded-tl-xl ' +
                        (workspace.showConversation
                            ? 'h-[calc(100dvh-5.75rem)] min-h-0 flex-none overflow-clip md:h-[calc(100dvh-3.5rem)]'
                            : 'flex-1')
                    }>
                    <div
                        key={pathname}
                        ref={column}
                        id="assistant-studio-page"
                        data-dashboard-scroll="true"
                        hidden={!showPage}
                        className={
                            'min-w-0 ' +
                            (showLauncher ? 'pb-[calc(4rem+env(safe-area-inset-bottom))] ' : '') +
                            (!showPage ? 'hidden ' : '') +
                            (workspace.boundedPage ? 'overflow-auto overscroll-contain ' : '') +
                            (workspace.split
                                ? 'shrink-0 ' +
                                  (workspace.preferences.side === 'left' ? 'order-0' : 'order-2')
                                : 'flex-1')
                        }
                        style={workspace.split && available > 0 ? { width: pageWidth } : undefined}>
                        {error ? (
                            <div className="px-4 pt-4 sm:px-6 lg:px-8">
                                <Alert
                                    variant="destructive"
                                    className="rounded-md border-state-failed/35 bg-state-failed/10">
                                    <AlertTitle>{m.workspace_action_failed()}</AlertTitle>
                                    <AlertDescription>{error}</AlertDescription>
                                </Alert>
                            </div>
                        ) : null}
                        <RecoveryNotice />
                        {children}
                    </div>
                    {workspace.split && (
                        <div ref={separator} className="order-1 flex">
                            <AssistantSeparator
                                frame={frame}
                                available={available}
                                width={pageWidth}
                            />
                        </div>
                    )}
                    {workspace.visited && workspace.enabled && (
                        <div
                            ref={conversation}
                            tabIndex={-1}
                            hidden={!workspace.showConversation}
                            className={
                                'min-w-0 overflow-hidden outline-none ' +
                                (!workspace.showConversation ? 'hidden ' : '') +
                                (workspace.assistant
                                    ? 'flex-1 ' +
                                      (workspace.preferences.side === 'left'
                                          ? 'order-2'
                                          : 'order-0')
                                    : 'w-[min(26rem,44%)] shrink-0 rounded-tl-xl bg-surface-raised')
                            }>
                            <Suspense
                                fallback={
                                    <p className="p-4 text-sm" role="status">
                                        {m.assistant_title()}
                                    </p>
                                }>
                                <AssistantConversation
                                    visible={workspace.showConversation}
                                    controls={<AssistantPaneControls />}
                                    projectId={isUserPreferences ? null : selectedProjectId}
                                />
                            </Suspense>
                        </div>
                    )}
                    {workspace.assistant && !workspace.phonePage && !workspace.enabled && (
                        <AssistantAvailability
                            isAdmin={global.isInstanceAdmin}
                            projectId={selectedProjectId}
                            workspaceId={selectedWorkspaceId}
                        />
                    )}
                </div>
                {showLauncher && (
                    <AssistantLauncher
                        ref={launcher}
                        onOpen={() => {
                            launchedPane.current = true
                            if (workspace.mobile) {
                                void workspace.showAssistant()
                            } else {
                                workspace.togglePane()
                            }
                        }}
                    />
                )}
            </SidebarInset>
        </SidebarProvider>
    )
}

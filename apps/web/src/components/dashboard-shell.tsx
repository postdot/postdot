import { Alert, AlertDescription, AlertTitle } from '@postdot/ui/components/alert'
import { Button } from '@postdot/ui/components/button'
import { SidebarInset, SidebarProvider } from '@postdot/ui/components/sidebar'
import { useLocation } from '@tanstack/react-router'
import {
    lazy,
    Suspense,
    useEffect,
    useEffectEvent,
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
    AssistantPaneSeparator,
    AssistantSeparator,
    AssistantWorkspaceStatus,
    useAssistantFrameWidth,
} from '@/components/assistant-workspace-controls'
import { DashboardHeader } from '@/components/dashboard-header'
import { DashboardSidebar, workspaceSection } from '@/components/dashboard-sidebar'
import { ExtensionHandover } from '@/components/extension-handover'
import { PaneErrorBoundary } from '@/components/pane-error-boundary'
import { PaneLoadingSurface } from '@/components/pane-loading-surface'
import { RecoveryNotice } from '@/components/recovery-settings'
import type { Channel, Project, ProjectMemberRole, PublisherConnection, Session } from '@/lib/api'
import {
    clampConversationPane,
    clampPaneWidth,
    defaultConversationPaneWidth,
} from '@/lib/assistant-layout'
import { clampBrowserWidth } from '@/lib/browser-panel'
import { useDashboardGlobal, useIsLabsFeatureEnabled } from '@/lib/dashboard-context'
import { conversationDotId, useDots } from '@/lib/dots'
import { isInExtensionPanel } from '@/lib/extension-panel'
import { useLanguage } from '@/lib/i18n'
import { isInstallationSettingsSection } from '@/lib/installation-settings'
import { lazyPane } from '@/lib/lazy-pane'
import { type SharedScope } from '@/lib/shared-assistant'
import { useSectionArrival } from '@/lib/use-section-arrival'
import * as m from '@/paraglide/messages.js'

import { CadenceConfirmationDialog } from './cadence-confirmation-dialog'

// Every pane chunk loads through `lazyPane`, so a failed import is tagged as a stale
// chunk and the pane boundary can tell it apart from an ordinary render error.
const AssistantConversation = lazyPane(
    async () => (await import('./assistant-panel')).AssistantConversation
)

const DotConversationPane = lazyPane(
    async () => (await import('./dots/dot-conversation-page')).DotConversationPage
)

const SharedAssistantPanel = lazyPane(
    async () => (await import('./shared-assistant-panel')).default
)

// The assistant browser panel is the heaviest part of the shell (tab strip, screencast
// and lease handling) and it only mounts once a person opens the browser surface, so it
// stays out of the chunk every dashboard route loads.
const BrowserPanel = lazyPane(async () => (await import('./browser-panel')).BrowserPanel)

const BrowserPanelSeparator = lazyPane(
    async () => (await import('./browser-panel')).BrowserPanelSeparator
)

/** The scope a pane is showing, so a failure never survives into a different one. */
function scopeKey(scope: SharedScope): string {
    switch (scope.kind) {
        case 'private':
            return 'private'
        case 'project':
            return `project:${scope.projectId}`
        case 'channel':
            return `channel:${scope.projectId}:${scope.channelId}`
        case 'cross_project':
            return `cross-project:${scope.projectIds.join(',')}`
    }
}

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

const StudioPageTools = lazy(() => import('@/components/studio-page-tools'))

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
    const { pathname, searchStr } = useLocation()
    // The message of a dot to show, from a notification or from what it remembers.
    const line = Number(new URLSearchParams(searchStr).get('line'))
    useLanguage()
    useSectionArrival()
    const workspace = useAssistantWorkspace()
    const dotLine =
        conversationDotId(pathname) !== undefined && Number.isSafeInteger(line) && line > 0
            ? line
            : undefined
    const frame = useRef<HTMLDivElement>(null)
    const column = useRef<HTMLDivElement>(null)
    const separator = useRef<HTMLDivElement>(null)
    const browserSeparator = useRef<HTMLDivElement>(null)
    const launcher = useRef<HTMLButtonElement>(null)
    const conversation = useRef<HTMLDivElement>(null)
    const paneFocus = useRef<'open' | 'collapse' | null>(null)
    // The conversation beside a Studio page (the launcher's pane), as opposed to the split mode.
    const paneBeside = workspace.showConversation && !workspace.assistant
    const available = useAssistantFrameWidth(frame, separator, workspace.split || paneBeside)
    const pageWidth = clampPaneWidth(workspace.preferences.fraction * available, available)
    const paneWidth = clampConversationPane(
        workspace.preferences.paneWidth ?? defaultConversationPaneWidth,
        available
    )
    const browserLabsEnabled = useIsLabsFeatureEnabled('assistant-browser')
    const sharedActive =
        workspace.sharedSelection ||
        (workspace.sharedEnabled &&
            workspace.newConversation &&
            workspace.newScope.kind !== 'private')
    // The browser of a dot is its own, in the project it works in, or the first it takes care of.
    const dot = useDots(workspace.enabled).data?.dots.find(item => item.id === workspace.dotId)
    const dotProject = projects.find(
        ({ id }) =>
            id ===
            (dot?.browser.projectId ??
                (dot?.projects === 'all' || dot?.projects.includes(selectedProject?.id ?? '')
                    ? selectedProject?.id
                    : dot?.projects[0]))
    )
    const dotBrowses = dot !== undefined && dot.browser.projectId !== null
    const { openBrowser } = workspace
    const onDotBrowses = useEffectEvent(() => {
        if (workspace.browserPreferences.autoOpen && !workspace.mobile && workspace.showDot)
            openBrowser('auto')
    })
    useEffect(() => {
        if (dotBrowses) onDotBrowses()
    }, [dotBrowses, workspace.dotId])
    const browserProject = workspace.onDots ? dotProject : selectedProject
    const browserVisible =
        workspace.browserOpen &&
        browserLabsEnabled &&
        (workspace.onDots
            ? workspace.showDot && dotProject !== undefined
            : selectedProject !== null) &&
        !sharedActive
    const browserSplit =
        browserVisible &&
        !workspace.mobile &&
        !workspace.tablet &&
        !workspace.browserPreferences.maximized
    const browserFullVisible =
        browserVisible &&
        (workspace.browserPreferences.maximized ||
            workspace.mobile ||
            (workspace.tablet && (!workspace.assistant || workspace.browserSurface === 'browser')))
    const browserMounted =
        browserVisible &&
        (browserSplit ||
            browserFullVisible ||
            (workspace.tablet &&
                workspace.assistant &&
                workspace.browserSurface === 'conversation'))
    const browserFrameAvailable = useAssistantFrameWidth(frame, browserSeparator, browserSplit)
    const browserWidth = clampBrowserWidth(
        workspace.browserPreferences.width,
        browserFrameAvailable || available
    )
    const hidePageForBrowser =
        browserVisible &&
        ((workspace.assistant && browserSplit) ||
            browserFullVisible ||
            (workspace.tablet && workspace.assistant))
    const showPageBase =
        !workspace.assistant ||
        workspace.split ||
        workspace.phonePage ||
        // Without a model there is nobody to talk to: what is missing is said instead.
        (workspace.onDots && workspace.enabled && workspace.dotId === undefined)
    const showPage = showPageBase && !hidePageForBrowser
    const showConversationEffective =
        workspace.showConversation &&
        !browserFullVisible &&
        !(browserSplit && !workspace.assistant) &&
        !(
            browserVisible &&
            workspace.tablet &&
            workspace.assistant &&
            workspace.browserSurface === 'browser'
        )
    const showDot =
        workspace.showDot &&
        !browserFullVisible &&
        !(browserVisible && workspace.tablet && workspace.browserSurface === 'browser')
    const boundedEffective = workspace.boundedPage || browserSplit || browserFullVisible
    const browserSide = workspace.browserPreferences.side
    const pageOrderClass =
        browserSplit && browserSide === 'left'
            ? 'order-2'
            : workspace.split
              ? workspace.preferences.side === 'left'
                  ? 'order-0'
                  : 'order-2'
              : ''
    // The route scope applies only while it still matches the current
    // conversation; selecting another conversation (or closing the
    // panel) clears it and the panel follows the selection instead.
    const routeScope = workspace.routeBrowserConversationId
    const routeScopeApplies =
        workspace.browserOpenReason === 'route' &&
        routeScope !== undefined &&
        (routeScope === null || routeScope === workspace.conversationId)
    const browserConversationId = routeScopeApplies
        ? (routeScope ?? undefined)
        : !sharedActive && !workspace.newConversation && (workspace.assistant || paneBeside)
          ? workspace.conversationId
          : undefined
    useLayoutEffect(() => {
        const position = workspace.restoreScroll.current
        if (!showPage) {
            window.scrollTo(0, 0)
        } else if (boundedEffective) {
            window.scrollTo(0, 0)
            if (column.current && position !== null) column.current.scrollTop = position
        } else if (position !== null) {
            window.scrollTo(0, position)
        }
        if (showPage) workspace.restoreScroll.current = null
    }, [pathname, showPage, boundedEffective, workspace.restoreScroll])

    // Narrow screens already carry the mode switch in the shell header, approvals badge included,
    // so the floating launcher only opens the desktop split pane.
    const showLauncher =
        workspace.enabled &&
        !workspace.mobile &&
        !workspace.assistant &&
        !workspace.showConversation &&
        !browserVisible
    useLayoutEffect(() => {
        const requestedFocus = paneFocus.current
        paneFocus.current = null
        if (workspace.assistant) return
        if (requestedFocus === 'open' && workspace.showConversation) {
            conversation.current?.focus({ preventScroll: true })
        } else if (requestedFocus === 'collapse' && showLauncher) {
            const target = launcher.current?.getClientRects().length
                ? launcher.current
                : column.current
            target?.focus({ preventScroll: true })
        }
    }, [showLauncher, workspace.assistant, workspace.showConversation])

    const activeSection = workspaceSection(
        pathname,
        new URLSearchParams(searchStr).get('from') === 'calendar'
    )
    // Every personal settings page keeps the settings state, whatever its name
    // (QA 0.8.0 N6): one navigation lists them, so leaving one page for another
    // never drops the list that got you there.
    const isUserPreferences =
        activeSection === 'preferences' ||
        activeSection === 'preferences-api-keys' ||
        activeSection === 'preferences-account' ||
        activeSection === 'preferences-assistant-memory' ||
        activeSection === 'preferences-assistant-permissions' ||
        activeSection === 'preferences-notifications'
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
    const pageTools = useIsLabsFeatureEnabled('studio-page-tools')
    const assistantLink = useRef<string | undefined>(undefined)
    useEffect(() => {
        if (!workspace.sharedEnabled) return
        const params = new URLSearchParams(searchStr)
        const channelId = params.get('assistantChannel')
        const conversationId = params.get('assistantConversation')
        const link = pathname + searchStr
        if (
            (!conversationId && (!channelId || !selectedProjectId)) ||
            assistantLink.current === link
        )
            return
        assistantLink.current = link
        if (conversationId) {
            workspace.selectSharedConversation(
                conversationId,
                params.get('assistantMessage') ?? undefined
            )
        } else if (channelId && selectedProjectId) {
            workspace.startConversation({
                kind: 'channel',
                projectId: selectedProjectId,
                channelId,
            })
        }
        void workspace.showAssistant()
    }, [pathname, searchStr, selectedProjectId, workspace])
    const selectedWorkspaceId = selectedProject?.workspaceId ?? global.selectedWorkspaceId
    const shellProjects =
        selectedProject !== null && !projects.some(project => project.id === selectedProject.id)
            ? [...projects, selectedProject]
            : projects
    // A failed lazy pane recovers on its own once the person hides it, opens the pane
    // again, or moves to another project, conversation, scope or mode. Visibility under
    // the full-screen browser overlay is deliberately excluded: it is not the person's
    // intent, and keying on it would remount hidden panes twice.
    const conversationPaneKey = [
        isUserPreferences ? 'preferences' : (selectedProjectId ?? 'no-project'),
        selectedWorkspaceId ?? 'no-workspace',
        workspace.showConversation ? 'pane-open' : 'pane-closed',
        workspace.assistant ? 'assistant' : 'beside',
        workspace.sharedSelection
            ? `shared:${workspace.sharedSelection.id}`
            : `own:${workspace.conversationId ?? 'new'}`,
        workspace.newConversation ? `scope:${scopeKey(workspace.newScope)}` : 'scope:-',
    ].join('|')
    // The browser panel and its separator share one scope, so a failure in either clears
    // when the project or conversation behind the browser changes.
    const browserPaneKey = `${browserProject?.id}:${dot?.browser.session ?? browserConversationId ?? 'project'}`
    function closeConversationPane() {
        paneFocus.current = 'collapse'
        if (workspace.assistant) {
            void workspace.showStudio()
            return
        }
        workspace.togglePane()
    }

    return (
        <SidebarProvider
            className="bg-surface-canvas"
            style={{ '--sidebar-width-icon': '3rem' } as CSSProperties}>
            {pageTools ? (
                <Suspense fallback={null}>
                    <StudioPageTools projectId={selectedProjectId} />
                </Suspense>
            ) : null}
            <a
                href={showPage ? '#assistant-studio-page' : '#assistant-conversation-pane'}
                className="sr-only focus:not-sr-only focus:fixed focus:start-3 focus:top-3 focus:z-50 focus:rounded-md focus:bg-popover focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-popover-foreground focus:shadow-overlay focus:ring-3 focus:ring-ring/50 focus:outline-none"
                onClick={event => {
                    // The address keeps no anchor: it would sit in the history of every page.
                    event.preventDefault()
                    document.querySelector<HTMLElement>(event.currentTarget.hash)?.focus()
                }}>
                {m.nav_skip_to_content_label()}
            </a>
            {workspace.enabled && <AssistantWorkspaceStatus />}
            {isInExtensionPanel() && <ExtensionHandover />}
            <CadenceConfirmationDialog channels={channels} />
            <DashboardSidebar
                activeSection={activeSection}
                channels={channels}
                isInstanceAdmin={global.isInstanceAdmin}
                isInstanceSettings={isInstanceSettings}
                isWorkspaceSettings={isWorkspaceSettings}
                isUserPreferences={isUserPreferences}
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
                    isInstanceAdmin={global.isInstanceAdmin}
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
                    projectRole={projectRole}
                    projectTimeZone={global.projectTimeZone}
                    projects={shellProjects}
                    session={session}
                    workspaceId={selectedWorkspaceId}
                    workspaceName={global.workspaceName}
                    workspaces={global.workspaces}
                />
                {isInExtensionPanel() ? null : (
                    <div className="px-3 pb-2 md:hidden">
                        <AssistantModeSwitch />
                    </div>
                )}
                {workspace.phonePage && (
                    <div className="bg-surface-background px-3 pt-2">
                        <Button variant="ghost" size="sm" onClick={workspace.closeBeside}>
                            {m.assistant_back_to_conversation()}
                        </Button>
                    </div>
                )}
                <div
                    ref={frame}
                    role={showPage ? undefined : 'main'}
                    data-dashboard-panes="true"
                    data-launcher-present={showLauncher || undefined}
                    data-pane-side={workspace.split ? workspace.preferences.side : undefined}
                    className={
                        'relative isolate flex md:overflow-clip md:rounded-ss-2xl ' +
                        (boundedEffective && !workspace.assistant
                            ? 'bg-surface-canvas '
                            : 'bg-surface-background ') +
                        (workspace.showConversation || boundedEffective
                            ? 'min-h-0 flex-none overflow-clip md:h-[calc(100dvh-3.5rem)] ' +
                              (isInExtensionPanel()
                                  ? 'h-[calc(100dvh-3rem)]'
                                  : 'h-[calc(100dvh-6.125rem)]')
                            : 'flex-1')
                    }>
                    <div
                        key={pathname}
                        ref={column}
                        id="assistant-studio-page"
                        tabIndex={-1}
                        data-dashboard-scroll="true"
                        hidden={!showPage}
                        className={
                            'min-w-0 bg-surface-background outline-none ' +
                            (!showPage ? 'hidden ' : '') +
                            (boundedEffective ? 'overflow-auto overscroll-contain ' : '') +
                            (workspace.split ? 'shrink-0 ' : 'flex-1 ') +
                            pageOrderClass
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
                    {workspace.split && !browserVisible && (
                        <div ref={separator} className="order-1 flex">
                            <AssistantSeparator
                                frame={frame}
                                available={available}
                                width={pageWidth}
                            />
                        </div>
                    )}
                    {paneBeside && !browserVisible && (
                        <div ref={separator} className="flex">
                            <AssistantPaneSeparator
                                frame={frame}
                                available={available}
                                width={paneWidth}
                            />
                        </div>
                    )}
                    {workspace.visited && (workspace.enabled || workspace.sharedSelection) && (
                        <div
                            ref={conversation}
                            id={workspace.onDots ? undefined : 'assistant-conversation-pane'}
                            tabIndex={-1}
                            hidden={!showConversationEffective}
                            className={
                                'min-w-0 overflow-hidden outline-none ' +
                                (!showConversationEffective ? 'hidden ' : '') +
                                (workspace.assistant
                                    ? 'flex-1 ' +
                                      (workspace.preferences.side === 'left'
                                          ? 'order-2'
                                          : 'order-0')
                                    : 'w-[min(26rem,44%)] shrink-0 bg-surface-raised')
                            }
                            style={paneBeside && available > 0 ? { width: paneWidth } : undefined}>
                            <Suspense
                                fallback={
                                    <PaneLoadingSurface
                                        className={
                                            workspace.assistant
                                                ? 'bg-surface-background'
                                                : 'bg-surface-canvas'
                                        }
                                        label={m.assistant_title()}
                                    />
                                }>
                                <PaneErrorBoundary
                                    onClose={closeConversationPane}
                                    resetKey={conversationPaneKey}>
                                    {workspace.lent ? null : workspace.sharedSelection ||
                                      (workspace.sharedEnabled &&
                                          workspace.newConversation &&
                                          workspace.newScope.kind !== 'private') ? (
                                        <SharedAssistantPanel
                                            visible={showConversationEffective}
                                            projectId={isUserPreferences ? null : selectedProjectId}
                                            controls={
                                                <AssistantPaneControls
                                                    onCollapse={() => {
                                                        paneFocus.current = 'collapse'
                                                        workspace.togglePane()
                                                    }}
                                                />
                                            }
                                        />
                                    ) : (
                                        <AssistantConversation
                                            visible={showConversationEffective}
                                            controls={
                                                <AssistantPaneControls
                                                    onCollapse={() => {
                                                        paneFocus.current = 'collapse'
                                                        workspace.togglePane()
                                                    }}
                                                />
                                            }
                                            projectId={isUserPreferences ? null : selectedProjectId}
                                        />
                                    )}
                                </PaneErrorBoundary>
                            </Suspense>
                        </div>
                    )}
                    {workspace.dotId !== undefined && workspace.enabled && (
                        <div
                            id="assistant-conversation-pane"
                            tabIndex={-1}
                            hidden={!showDot}
                            className={
                                'min-w-0 flex-1 overflow-hidden outline-none ' +
                                (showDot ? '' : 'hidden ') +
                                (workspace.preferences.side === 'left' ? 'order-2' : 'order-0')
                            }>
                            <Suspense
                                fallback={
                                    <PaneLoadingSurface
                                        className="bg-surface-background"
                                        label={m.common_loading()}
                                    />
                                }>
                                <PaneErrorBoundary
                                    onClose={closeConversationPane}
                                    resetKey={workspace.dotId}>
                                    <DotConversationPane
                                        key={workspace.dotId}
                                        dotId={workspace.dotId}
                                        visible={showDot}
                                        line={dotLine}
                                    />
                                </PaneErrorBoundary>
                            </Suspense>
                        </div>
                    )}
                    {browserSplit && (
                        <div
                            ref={browserSeparator}
                            className={browserSide === 'left' ? 'order-1 flex' : 'order-2 flex'}>
                            <Suspense
                                fallback={<div aria-hidden="true" className="w-2 shrink-0" />}>
                                <PaneErrorBoundary chrome resetKey={browserPaneKey}>
                                    <BrowserPanelSeparator
                                        available={browserFrameAvailable}
                                        width={browserWidth}
                                        side={browserSide}
                                    />
                                </PaneErrorBoundary>
                            </Suspense>
                        </div>
                    )}
                    {browserMounted && browserProject != null && (
                        <div
                            hidden={!browserFullVisible && !browserSplit}
                            className={
                                workspace.mobile
                                    ? 'absolute inset-0 z-20 min-h-0 '
                                    : browserFullVisible
                                      ? 'flex min-w-0 flex-1 '
                                      : browserSplit
                                        ? browserSide === 'left'
                                            ? 'order-first min-h-0 shrink-0 '
                                            : 'order-last min-h-0 shrink-0 '
                                        : 'hidden '
                            }
                            style={
                                browserSplit && browserFrameAvailable > 0
                                    ? { width: browserWidth }
                                    : undefined
                            }>
                            <Suspense
                                fallback={
                                    <PaneLoadingSurface
                                        className="bg-surface-raised"
                                        label={m.assistant_browser_title()}
                                    />
                                }>
                                <PaneErrorBoundary
                                    onClose={workspace.closeBrowser}
                                    resetKey={browserPaneKey}>
                                    <BrowserPanel
                                        // Remount per scope: the panel binds its
                                        // stream socket (project-scoped URL, frame
                                        // sequence, lease) once per mount, so a
                                        // project or conversation switch without a
                                        // remount would keep showing the old scope's
                                        // session under the new selection.
                                        key={browserPaneKey}
                                        projectId={browserProject.id}
                                        projectName={browserProject.name}
                                        conversationId={browserConversationId}
                                        {...(dot === undefined
                                            ? {}
                                            : {
                                                  bot: {
                                                      session: dot.browser.session,
                                                      acting: dotBrowses,
                                                  },
                                              })}
                                        canSignOut={dot !== undefined || projectRole === 'owner'}
                                        backTitle={
                                            dot !== undefined
                                                ? dot.name
                                                : workspace.assistant
                                                  ? (workspace.active?.title ?? m.assistant_title())
                                                  : (selectedProject?.name ?? m.assistant_title())
                                        }
                                    />
                                </PaneErrorBoundary>
                            </Suspense>
                        </div>
                    )}
                    {workspace.assistant &&
                        !workspace.phonePage &&
                        !workspace.enabled &&
                        (!workspace.sharedSelection || workspace.onDots) &&
                        !browserFullVisible && (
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
                            if (workspace.mobile) {
                                void workspace.showAssistant()
                            } else {
                                paneFocus.current = 'open'
                                workspace.togglePane()
                            }
                        }}
                    />
                )}
            </SidebarInset>
        </SidebarProvider>
    )
}

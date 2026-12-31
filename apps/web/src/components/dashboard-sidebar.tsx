import { PostdotLogo } from '@postdot/ui/components/postdot-logo'
import {
    Sidebar,
    SidebarContent,
    useSidebar,
    SidebarFooter,
    SidebarGroup,
    SidebarGroupContent,
    SidebarGroupLabel,
    SidebarHeader,
    SidebarMenu,
    SidebarMenuButton,
    SidebarMenuItem,
} from '@postdot/ui/components/sidebar'
import { cn } from '@postdot/ui/lib/utils'
import { CalendarMinimalisticIcon as CalendarMinimalisticBoldIcon } from '@solar-icons/react/bold/calendar-minimalistic'
import { ChartIcon as ChartBoldIcon } from '@solar-icons/react/bold/chart'
import { ChatDotsIcon as ChatDotsBoldIcon } from '@solar-icons/react/bold/chat-dots'
import { GalleryIcon as GalleryBoldIcon } from '@solar-icons/react/bold/gallery'
import { HomeIcon as HomeBoldIcon } from '@solar-icons/react/bold/home'
import { LightbulbIcon as LightbulbBoldIcon } from '@solar-icons/react/bold/lightbulb'
import { PlugIcon as PlugBoldIcon } from '@solar-icons/react/bold/plug'
import { WorkflowIcon as WorkflowBoldIcon } from '@solar-icons/react/bold/workflow'
import { AddIcon } from '@solar-icons/react/linear/add'
import { AltArrowLeftIcon } from '@solar-icons/react/linear/alt-arrow-left'
import { ArchiveIcon } from '@solar-icons/react/linear/archive'
import { BellIcon } from '@solar-icons/react/linear/bell'
import { BookIcon } from '@solar-icons/react/linear/book'
import { CalendarMinimalisticIcon } from '@solar-icons/react/linear/calendar-minimalistic'
import { ChartIcon } from '@solar-icons/react/linear/chart'
import { ChatDotsIcon } from '@solar-icons/react/linear/chat-dots'
import { GalleryIcon } from '@solar-icons/react/linear/gallery'
import { GlobalIcon } from '@solar-icons/react/linear/global'
import { HeartPulseIcon } from '@solar-icons/react/linear/heart-pulse'
import { HomeIcon } from '@solar-icons/react/linear/home'
import { KeyMinimalisticIcon } from '@solar-icons/react/linear/key-minimalistic'
import { LightbulbIcon } from '@solar-icons/react/linear/lightbulb'
import { NotebookBookmarkIcon } from '@solar-icons/react/linear/notebook-bookmark'
import { PlugIcon } from '@solar-icons/react/linear/plug'
import { SettingsIcon } from '@solar-icons/react/linear/settings'
import { ShieldCheckIcon } from '@solar-icons/react/linear/shield-check'
import { UserIcon } from '@solar-icons/react/linear/user'
import { UserPlusRoundedIcon } from '@solar-icons/react/linear/user-plus-rounded'
import { UsersGroupTwoRoundedIcon } from '@solar-icons/react/linear/users-group-two-rounded'
import { Widget5Icon } from '@solar-icons/react/linear/widget-5'
import { WorkflowIcon } from '@solar-icons/react/linear/workflow'
import { Link, useLocation } from '@tanstack/react-router'
import { useEffect, useRef, type ReactNode } from 'react'

import { AgentConnectPill } from '@/components/agent-connect'
import { AssistantHistory } from '@/components/assistant-history'
import { useAssistantWorkspace } from '@/components/assistant-workspace-context'
import {
    AssistantModeSwitch,
    CollapsedAssistantModeSwitch,
} from '@/components/assistant-workspace-controls'
import {
    DashboardProjectCategory,
    DashboardWorkspaceSelector,
} from '@/components/dashboard-project-context'
import { DotNavigation } from '@/components/dot-navigation'
import { readPlanningView } from '@/components/planning-views'
import type {
    Channel,
    Project,
    ProjectCategory,
    ProjectMemberRole,
    PublisherConnection,
    WorkspaceListItem,
} from '@/lib/api'
import { useIsLabsFeatureEnabled } from '@/lib/dashboard-context'
import { useLanguage } from '@/lib/i18n'
import {
    installationSettings,
    isInstallationSettingsSection,
    type InstallationSettingsSection,
} from '@/lib/installation-settings'
import * as m from '@/paraglide/messages.js'

export type DashboardSection =
    | 'overview'
    | 'calendar'
    | 'inbox'
    | 'performance'
    | 'activity'
    | 'ideas'
    | 'automations'
    | 'new-publication'
    | 'queue'
    | 'channels'
    | 'media'
    | 'access'
    | 'invitations'
    | 'tags'
    | 'project-settings'
    | 'settings-archives'
    | 'settings-help'
    | 'settings-access'
    | 'settings-provider-applications'
    | 'settings-diagnostics'
    | 'settings-workspace'
    | 'settings-workspace-settings'
    | InstallationSettingsSection
    | 'preferences'
    | 'preferences-api-keys'
    | 'preferences-account'
    | 'preferences-assistant-memory'
    | 'preferences-assistant-permissions'
    | 'preferences-notifications'

interface DashboardSidebarProps {
    readonly activeSection: DashboardSection
    readonly categories: readonly ProjectCategory[]
    readonly channels: readonly Channel[]
    readonly isInstanceAdmin: boolean
    readonly isInstanceSettings: boolean
    readonly isWorkspaceSettings: boolean
    readonly isUserPreferences: boolean
    readonly onProjectCategoryChange: (projectId: string, categoryId: string | null) => void
    readonly pending: boolean
    readonly projects: readonly Project[]
    readonly publisherConnections: readonly PublisherConnection[]
    readonly projectRole: ProjectMemberRole | null
    readonly selectedProjectId: string | null
    readonly selectedWorkspaceId: string | null
    readonly workspaces: readonly WorkspaceListItem[]
}

export function DashboardSidebar({
    activeSection,
    categories,
    isInstanceAdmin,
    isInstanceSettings,
    isWorkspaceSettings,
    isUserPreferences,
    onProjectCategoryChange,
    pending,
    projects,
    projectRole,
    selectedProjectId,
    selectedWorkspaceId,
    workspaces,
}: DashboardSidebarProps) {
    useLanguage()
    const { pathname } = useLocation()
    const { isMobile, setOpenMobile } = useSidebar()
    const previousPathname = useRef(pathname)
    // The phone drawer closes itself on navigation; the sheet's own close
    // button and scrim keep their usual behavior.
    useEffect(() => {
        if (previousPathname.current === pathname) return
        previousPathname.current = pathname
        setOpenMobile(false)
    }, [pathname, setOpenMobile])
    const {
        assistant,
        browserOpen,
        closeBrowser,
        enabled,
        onDots,
        openBrowser,
        phonePage,
        sharedEnabled,
    } = useAssistantWorkspace()
    const browserLabsEnabled = useIsLabsFeatureEnabled('assistant-browser')
    const canEditProject = projectRole === 'owner' || projectRole === 'editor'
    // Project administration (tags, access, invitations) belongs to the product navigation; only
    // personal, workspace and installation settings use the settings list (ADR-103 §4).
    const isSettingsShell = isInstanceSettings || isWorkspaceSettings || isUserPreferences
    const selectedProject = projects.find(project => project.id === selectedProjectId) ?? null
    const selectedWorkspace = workspaces.find(workspace => workspace.id === selectedWorkspaceId)
    const canManageWorkspace =
        selectedWorkspace?.role === 'owner' || selectedWorkspace?.role === 'admin'

    return (
        <Sidebar
            collapsible="icon"
            className="bg-surface-raised md:bg-transparent [&_[data-slot=sidebar-inner]]:bg-surface-canvas"
            mobileCloseLabel={m.common_close()}
            mobileTitle={m.nav_aria_label()}
            mobileDescription={null}>
            <SidebarHeader className="gap-4 p-3 group-data-[collapsible=icon]:h-14 group-data-[collapsible=icon]:gap-0 group-data-[collapsible=icon]:p-0">
                <div className="flex items-center gap-2 group-data-[collapsible=icon]:h-14 group-data-[collapsible=icon]:w-full group-data-[collapsible=icon]:justify-center">
                    {isSettingsShell || selectedProjectId === null ? (
                        <Link
                            to="/dashboard"
                            aria-label={m.nav_aria_label()}
                            className="-ms-0.5 flex h-8 min-w-0 items-center gap-2 rounded-md pe-2 ps-0.5 text-foreground hover:text-foreground/75 group-data-[collapsible=icon]:size-full! group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:ms-0 group-data-[collapsible=icon]:rounded-none group-data-[collapsible=icon]:p-0">
                            <PostdotLogo className="size-7 shrink-0" />
                            <span className="truncate text-sm font-semibold group-data-[collapsible=icon]:hidden">
                                Postdot
                            </span>
                        </Link>
                    ) : (
                        <Link
                            to="/dashboard/projects/$projectId/overview"
                            params={{ projectId: selectedProjectId }}
                            aria-label={m.nav_aria_label()}
                            className="-ms-0.5 flex h-8 min-w-0 items-center gap-2 rounded-md pe-2 ps-0.5 text-foreground hover:text-foreground/75 group-data-[collapsible=icon]:size-full! group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:ms-0 group-data-[collapsible=icon]:rounded-none group-data-[collapsible=icon]:p-0">
                            <PostdotLogo className="size-7 shrink-0" />
                            <span className="truncate text-sm font-semibold group-data-[collapsible=icon]:hidden">
                                Postdot
                            </span>
                        </Link>
                    )}
                </div>
                {/* The workspace switcher is the one header job the phone drawer takes over:
                    its list is a combobox, which keeps working inside the sheet, unlike the
                    floating panels the header's other actions open. In the settings state
                    a single workspace still offers creating a second one. */}
                {isMobile ? (
                    <DashboardWorkspaceSelector
                        className="pt-1"
                        variant={isSettingsShell ? 'settings' : 'drawer'}
                    />
                ) : null}
            </SidebarHeader>
            {/* One list at a time, on a phone as on a desktop: the switch leads from the
                conversations to the destinations without leaving the drawer. */}
            <div className="px-3 pb-2 md:contents">
                <AssistantModeSwitch />
                <CollapsedAssistantModeSwitch />
            </div>
            {assistant && (enabled || sharedEnabled) && !phonePage ? (
                <>
                    <DotNavigation />
                    {onDots ? null : <AssistantHistory projectId={selectedProjectId} />}
                </>
            ) : null}

            {!isSettingsShell && (!assistant || phonePage) ? (
                <div className="mx-3 mb-2 group-data-[collapsible=icon]:hidden">
                    <DashboardProjectCategory
                        onProjectCategoryChange={onProjectCategoryChange}
                        pending={pending}
                        categories={categories}
                        selectedProject={
                            projects.find(project => project.id === selectedProjectId) ?? null
                        }
                    />
                </div>
            ) : null}
            {!isSettingsShell && selectedProjectId !== null && canEditProject ? (
                <div
                    className={
                        assistant && !phonePage
                            ? 'hidden'
                            : 'px-3 pb-1 group-data-[collapsible=icon]:flex group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-2'
                    }>
                    <SidebarMenu>
                        <SidebarMenuItem>
                            <SidebarMenuButton
                                isActive={activeSection === 'new-publication'}
                                variant="action"
                                render={workspaceLink(
                                    'new-publication',
                                    selectedProjectId,
                                    selectedWorkspaceId,
                                    m.nav_new_publication(),
                                    activeSection === 'new-publication'
                                )}
                                size="lg"
                                title={m.nav_new_publication()}
                                tooltip={m.nav_new_publication()}>
                                <AddIcon aria-hidden="true" />
                                <span className="group-data-[collapsible=icon]:hidden">
                                    {m.nav_new_publication()}
                                </span>
                            </SidebarMenuButton>
                        </SidebarMenuItem>
                    </SidebarMenu>
                </div>
            ) : null}

            <SidebarContent className={assistant && !phonePage ? 'hidden' : undefined}>
                {isSettingsShell ? (
                    <>
                        <SidebarGroup className="px-3 pb-2 group-data-[collapsible=icon]:px-2">
                            <SidebarGroupContent>
                                <SidebarMenu>
                                    <SidebarMenuItem>
                                        <SidebarMenuButton
                                            data-settings-return="true"
                                            render={
                                                selectedProjectId !== null ? (
                                                    <Link
                                                        params={{ projectId: selectedProjectId }}
                                                        to="/dashboard/projects/$projectId/overview"
                                                    />
                                                ) : (
                                                    <Link
                                                        search={{
                                                            workspaceId:
                                                                selectedWorkspaceId ?? undefined,
                                                            projectId: 'none',
                                                        }}
                                                        to="/dashboard"
                                                    />
                                                )
                                            }
                                            tooltip={
                                                selectedProject?.name ?? m.nav_back_to_projects()
                                            }>
                                            <AltArrowLeftIcon
                                                aria-hidden="true"
                                                className="rtl:-scale-x-100"
                                            />
                                            <span className="truncate font-medium group-data-[collapsible=icon]:hidden">
                                                {selectedProject?.name ?? m.nav_back_to_projects()}
                                            </span>
                                        </SidebarMenuButton>
                                    </SidebarMenuItem>
                                </SidebarMenu>
                            </SidebarGroupContent>
                        </SidebarGroup>
                        {/* The settings state names itself, so nobody infers it from the items. */}
                        <h2
                            className="px-5 pt-2 pb-1 font-heading text-lg font-semibold group-data-[collapsible=icon]:hidden"
                            data-settings-title="true">
                            {m.nav_settings()}
                        </h2>
                        {/* Workspace switching lives in the settings state, beside the
                            workspace settings below. A phone reaches it in the drawer
                            header instead, so this renders only above the phone width. */}
                        {!isMobile ? (
                            <div className="px-3 py-1 group-data-[collapsible=icon]:hidden">
                                <DashboardWorkspaceSelector variant="settings" />
                            </div>
                        ) : null}
                        <SidebarGroup className="px-3 py-1 group-data-[collapsible=icon]:px-2">
                            <SidebarGroupLabel className="px-2">
                                {m.nav_personal_settings()}
                            </SidebarGroupLabel>
                            <SidebarGroupContent>
                                <nav aria-label={m.nav_personal_settings()}>
                                    <SidebarMenu>
                                        <WorkspaceMenuItem
                                            active={activeSection === 'preferences'}
                                            destination="preferences"
                                            icon={<SettingsIcon aria-hidden="true" />}
                                            label={m.nav_preferences_general()}
                                            projectId={selectedProjectId}
                                            workspaceId={selectedWorkspaceId}
                                        />
                                        <WorkspaceMenuItem
                                            active={activeSection === 'preferences-account'}
                                            destination="preferences-account"
                                            icon={<UserIcon aria-hidden="true" />}
                                            label={m.nav_preferences_account()}
                                            projectId={selectedProjectId}
                                            workspaceId={selectedWorkspaceId}
                                        />
                                        <WorkspaceMenuItem
                                            active={activeSection === 'preferences-api-keys'}
                                            destination="preferences-api-keys"
                                            icon={<KeyMinimalisticIcon aria-hidden="true" />}
                                            label={m.nav_preferences_api_keys()}
                                            projectId={selectedProjectId}
                                            workspaceId={selectedWorkspaceId}
                                        />
                                        <WorkspaceMenuItem
                                            active={
                                                activeSection === 'preferences-assistant-memory'
                                            }
                                            destination="preferences-assistant-memory"
                                            icon={<NotebookBookmarkIcon aria-hidden="true" />}
                                            label={m.nav_preferences_assistant_memory()}
                                            projectId={selectedProjectId}
                                            workspaceId={selectedWorkspaceId}
                                        />
                                        <WorkspaceMenuItem
                                            active={
                                                activeSection ===
                                                'preferences-assistant-permissions'
                                            }
                                            destination="preferences-assistant-permissions"
                                            icon={<ShieldCheckIcon aria-hidden="true" />}
                                            label={m.nav_preferences_assistant_permissions()}
                                            projectId={selectedProjectId}
                                            workspaceId={selectedWorkspaceId}
                                        />
                                        <WorkspaceMenuItem
                                            active={activeSection === 'preferences-notifications'}
                                            destination="preferences-notifications"
                                            icon={<BellIcon aria-hidden="true" />}
                                            label={m.notifications_title()}
                                            projectId={selectedProjectId}
                                            workspaceId={selectedWorkspaceId}
                                        />
                                    </SidebarMenu>
                                </nav>
                            </SidebarGroupContent>
                        </SidebarGroup>
                        <SidebarGroup className="px-3 py-1 group-data-[collapsible=icon]:px-2">
                            <SidebarGroupLabel className="px-2">
                                {m.nav_resources()}
                            </SidebarGroupLabel>
                            <SidebarGroupContent>
                                <nav aria-label={m.nav_resources()}>
                                    <SidebarMenu>
                                        <WorkspaceMenuItem
                                            active={activeSection === 'settings-archives'}
                                            destination="settings-archives"
                                            icon={<ArchiveIcon aria-hidden="true" />}
                                            label={m.lifecycle_archives()}
                                            projectId={selectedProjectId}
                                            workspaceId={selectedWorkspaceId}
                                        />
                                        <WorkspaceMenuItem
                                            active={activeSection === 'settings-help'}
                                            destination="settings-help"
                                            icon={<BookIcon aria-hidden="true" />}
                                            label={m.help_title()}
                                            projectId={selectedProjectId}
                                            workspaceId={selectedWorkspaceId}
                                        />
                                    </SidebarMenu>
                                </nav>
                            </SidebarGroupContent>
                        </SidebarGroup>
                        {isInstanceAdmin ? (
                            <SidebarGroup className="px-3 py-1 group-data-[collapsible=icon]:px-2">
                                <SidebarGroupLabel className="px-2">
                                    {m.nav_installation()}
                                </SidebarGroupLabel>
                                <SidebarGroupContent>
                                    <nav aria-label={m.nav_instance_navigation()}>
                                        <SidebarMenu>
                                            {installationSettings.map(
                                                ({ section, title, icon: Icon }) => (
                                                    <WorkspaceMenuItem
                                                        key={section}
                                                        active={activeSection === section}
                                                        destination={section}
                                                        icon={<Icon aria-hidden="true" />}
                                                        label={title()}
                                                        projectId={selectedProjectId}
                                                        workspaceId={selectedWorkspaceId}
                                                    />
                                                )
                                            )}
                                            <WorkspaceMenuItem
                                                active={activeSection === 'settings-access'}
                                                destination="settings-access"
                                                icon={<UserPlusRoundedIcon aria-hidden="true" />}
                                                label={m.nav_instance_access()}
                                                projectId={selectedProjectId}
                                                workspaceId={selectedWorkspaceId}
                                            />
                                            <WorkspaceMenuItem
                                                active={
                                                    activeSection ===
                                                    'settings-provider-applications'
                                                }
                                                destination="settings-provider-applications"
                                                icon={<Widget5Icon aria-hidden="true" />}
                                                label={m.nav_instance_provider_apps()}
                                                projectId={selectedProjectId}
                                                workspaceId={selectedWorkspaceId}
                                            />
                                            <WorkspaceMenuItem
                                                active={activeSection === 'settings-diagnostics'}
                                                destination="settings-diagnostics"
                                                icon={<HeartPulseIcon aria-hidden="true" />}
                                                label={m.nav_instance_diagnostics()}
                                                projectId={selectedProjectId}
                                                workspaceId={selectedWorkspaceId}
                                            />
                                        </SidebarMenu>
                                    </nav>
                                </SidebarGroupContent>
                            </SidebarGroup>
                        ) : null}
                        {canManageWorkspace ? (
                            <SidebarGroup className="px-3 py-1 group-data-[collapsible=icon]:px-2">
                                <SidebarGroupLabel className="px-2">
                                    {m.nav_workspace()}
                                </SidebarGroupLabel>
                                <SidebarGroupContent>
                                    <nav aria-label={m.nav_workspace_navigation()}>
                                        <SidebarMenu>
                                            <WorkspaceMenuItem
                                                active={activeSection === 'settings-workspace'}
                                                destination="settings-workspace"
                                                icon={
                                                    <UsersGroupTwoRoundedIcon aria-hidden="true" />
                                                }
                                                label={m.nav_workspace_administration()}
                                                projectId={selectedProjectId}
                                                workspaceId={selectedWorkspaceId}
                                            />
                                            <WorkspaceMenuItem
                                                active={
                                                    activeSection === 'settings-workspace-settings'
                                                }
                                                destination="settings-workspace-settings"
                                                icon={<SettingsIcon aria-hidden="true" />}
                                                label={m.nav_workspace_settings()}
                                                projectId={selectedProjectId}
                                                workspaceId={selectedWorkspaceId}
                                            />
                                        </SidebarMenu>
                                    </nav>
                                </SidebarGroupContent>
                            </SidebarGroup>
                        ) : null}
                    </>
                ) : (
                    <>
                        <SidebarGroup className="px-3 py-1 group-data-[collapsible=icon]:px-2">
                            <SidebarGroupLabel className="px-2">{m.nav_work()}</SidebarGroupLabel>
                            <SidebarGroupContent>
                                <nav aria-label={m.nav_work_navigation()}>
                                    <SidebarMenu>
                                        <WorkspaceMenuItem
                                            active={activeSection === 'overview'}
                                            destination="overview"
                                            icon={<HomeIcon aria-hidden="true" />}
                                            activeIcon={<HomeBoldIcon aria-hidden="true" />}
                                            label={
                                                selectedProjectId === null
                                                    ? m.nav_projects()
                                                    : m.nav_overview()
                                            }
                                            projectId={selectedProjectId}
                                            workspaceId={selectedWorkspaceId}
                                        />
                                        <WorkspaceMenuItem
                                            active={
                                                activeSection === 'calendar' ||
                                                activeSection === 'queue'
                                            }
                                            destination={
                                                readPlanningView() === 'list' ? 'queue' : 'calendar'
                                            }
                                            icon={<CalendarMinimalisticIcon aria-hidden="true" />}
                                            activeIcon={
                                                <CalendarMinimalisticBoldIcon aria-hidden="true" />
                                            }
                                            label={m.planning_title()}
                                            projectId={selectedProjectId}
                                            workspaceId={selectedWorkspaceId}
                                        />
                                        <WorkspaceMenuItem
                                            active={activeSection === 'ideas'}
                                            destination="ideas"
                                            icon={<LightbulbIcon aria-hidden="true" />}
                                            activeIcon={<LightbulbBoldIcon aria-hidden="true" />}
                                            label={m.ideas_title()}
                                            projectId={selectedProjectId}
                                            workspaceId={selectedWorkspaceId}
                                        />
                                        <WorkspaceMenuItem
                                            active={activeSection === 'inbox'}
                                            destination="inbox"
                                            icon={<ChatDotsIcon aria-hidden="true" />}
                                            activeIcon={<ChatDotsBoldIcon aria-hidden="true" />}
                                            label={m.inbox_title()}
                                            projectId={selectedProjectId}
                                            workspaceId={selectedWorkspaceId}
                                        />
                                        <WorkspaceMenuItem
                                            active={activeSection === 'performance'}
                                            destination="performance"
                                            icon={<ChartIcon aria-hidden="true" />}
                                            activeIcon={<ChartBoldIcon aria-hidden="true" />}
                                            label={m.nav_performance()}
                                            projectId={selectedProjectId}
                                            workspaceId={selectedWorkspaceId}
                                        />
                                    </SidebarMenu>
                                </nav>
                            </SidebarGroupContent>
                        </SidebarGroup>

                        {selectedProjectId !== null || selectedWorkspaceId !== null ? (
                            <SidebarGroup className="px-3 py-1 group-data-[collapsible=icon]:px-2">
                                {/* Without a project the group holds only the
                                    workspace-wide Channels row, and the
                                    workspace switcher above already names the
                                    scope: a second "Workspace" heading would
                                    label the drawer twice (QA1B-15). */}
                                {selectedProjectId === null ? null : (
                                    <SidebarGroupLabel className="px-2">
                                        {m.nav_project()}
                                    </SidebarGroupLabel>
                                )}
                                <SidebarGroupContent>
                                    <nav
                                        aria-label={
                                            selectedProjectId === null
                                                ? m.nav_workspace_navigation()
                                                : m.nav_project_management_navigation()
                                        }>
                                        <SidebarMenu>
                                            <WorkspaceMenuItem
                                                destination="channels"
                                                icon={<PlugIcon aria-hidden="true" />}
                                                activeIcon={<PlugBoldIcon aria-hidden="true" />}
                                                label={m.nav_channels()}
                                                projectId={selectedProjectId}
                                                workspaceId={selectedWorkspaceId}
                                                active={activeSection === 'channels'}
                                            />
                                            <WorkspaceMenuItem
                                                destination="media"
                                                icon={<GalleryIcon aria-hidden="true" />}
                                                activeIcon={<GalleryBoldIcon aria-hidden="true" />}
                                                label={m.nav_media()}
                                                projectId={selectedProjectId}
                                                workspaceId={selectedWorkspaceId}
                                                active={activeSection === 'media'}
                                            />
                                            {browserLabsEnabled && canEditProject ? (
                                                <SidebarMenuItem>
                                                    <SidebarMenuButton
                                                        isActive={browserOpen}
                                                        aria-pressed={browserOpen}
                                                        title={m.assistant_browser_title()}
                                                        tooltip={m.assistant_browser_title()}
                                                        onClick={() =>
                                                            browserOpen
                                                                ? closeBrowser()
                                                                : openBrowser('person')
                                                        }>
                                                        <GlobalIcon aria-hidden="true" />
                                                        <span className="group-data-[collapsible=icon]:hidden">
                                                            {m.assistant_browser_title()}
                                                        </span>
                                                    </SidebarMenuButton>
                                                </SidebarMenuItem>
                                            ) : null}
                                            <WorkspaceMenuItem
                                                active={activeSection === 'automations'}
                                                destination="automations"
                                                icon={<WorkflowIcon aria-hidden="true" />}
                                                activeIcon={<WorkflowBoldIcon aria-hidden="true" />}
                                                label={m.automations_title()}
                                                projectId={selectedProjectId}
                                                workspaceId={selectedWorkspaceId}
                                            />
                                            <WorkspaceMenuItem
                                                active={projectSettingsSections.has(activeSection)}
                                                destination="project-settings"
                                                icon={<SettingsIcon aria-hidden="true" />}
                                                label={m.nav_project_configuration()}
                                                projectId={selectedProjectId}
                                                workspaceId={selectedWorkspaceId}
                                            />
                                        </SidebarMenu>
                                    </nav>
                                </SidebarGroupContent>
                            </SidebarGroup>
                        ) : null}
                    </>
                )}
            </SidebarContent>

            {isSettingsShell ? null : (
                <SidebarFooter
                    hidden={assistant && !phonePage}
                    className="gap-3 p-3 group-data-[collapsible=icon]:p-2">
                    <AgentConnectPill />
                    {/* The foot of the sidebar carries the two things a person looks for
                        when a page is not the answer: settings and help. Sign out stays in
                        the account menu (audit S4). */}
                    <SidebarMenu>
                        <WorkspaceMenuItem
                            destination="settings-help"
                            icon={<BookIcon aria-hidden="true" />}
                            label={m.help_title()}
                            projectId={selectedProjectId}
                            subtle
                            workspaceId={selectedWorkspaceId}
                        />
                        <WorkspaceMenuItem
                            destination="preferences"
                            icon={<SettingsIcon aria-hidden="true" />}
                            label={m.nav_preferences()}
                            projectId={selectedProjectId}
                            workspaceId={selectedWorkspaceId}
                        />
                    </SidebarMenu>
                </SidebarFooter>
            )}
        </Sidebar>
    )
}

/** One entry for everything that configures the project; its pages are tabs of each other. */
const projectSettingsSections: ReadonlySet<DashboardSection> = new Set([
    'project-settings',
    'access',
    'invitations',
    'tags',
    'activity',
])

export function workspaceSection(pathname: string, fromCalendar = false): DashboardSection {
    if (pathname === '/dashboard/preferences/account') return 'preferences-account'
    if (pathname === '/dashboard/preferences/api-keys') return 'preferences-api-keys'
    if (pathname === '/dashboard/preferences/assistant-memory')
        return 'preferences-assistant-memory'
    if (pathname === '/dashboard/preferences/assistant-permissions')
        return 'preferences-assistant-permissions'
    if (pathname === '/dashboard/preferences/notifications') return 'preferences-notifications'
    if (pathname === '/dashboard/preferences') return 'preferences'
    if (pathname === '/dashboard/settings/archives') return 'settings-archives'
    if (pathname === '/dashboard/settings/help') return 'settings-help'
    if (pathname.includes('/projects/') && pathname.endsWith('/settings')) return 'project-settings'
    if (pathname.endsWith('/links-page')) return 'project-settings'
    if (/\/projects\/[^/]+\/(?:bots|methods|sources)$/.test(pathname)) return 'project-settings'
    if (pathname.includes('/settings/access')) return 'settings-access'
    if (pathname.includes('/settings/workspace/settings')) return 'settings-workspace-settings'
    if (pathname.includes('/settings/workspace')) return 'settings-workspace'
    if (pathname.includes('/settings/diagnostics')) return 'settings-diagnostics'
    if (pathname.includes('/settings/provider-applications')) {
        return 'settings-provider-applications'
    }
    const installationPage = installationSettings.find(
        page => page.path === pathname.replace(/\/$/, '')
    )
    if (installationPage) return installationPage.section
    if (pathname.includes('/publications/new')) return 'new-publication'
    // A post opened from the calendar goes back to the calendar (PUB-14).
    if (fromCalendar && (pathname.includes('/publications/') || pathname.includes('/posts/')))
        return 'calendar'
    if (pathname.includes('/publications/') || pathname.includes('/posts/')) return 'queue'
    if (pathname.includes('/inbox')) return 'inbox'
    // The full report is opened from Performance.
    if (/\/(?:performance|report)(?:\/|$)/.test(pathname)) return 'performance'
    if (pathname.includes('/activity')) return 'activity'
    if (pathname.includes('/ideas')) return 'ideas'
    if (pathname.includes('/automations')) return 'automations'
    if (pathname.includes('/queue')) return 'queue'
    if (pathname.endsWith('/calendar')) return 'calendar'
    if (pathname.includes('/channels')) return 'channels'
    if (pathname.includes('/media')) return 'media'
    if (pathname.includes('/invitations')) return 'invitations'
    if (pathname.includes('/tags')) return 'tags'
    if (pathname.includes('/access')) return 'access'
    return 'overview'
}

export function workspaceSectionLabel(section: DashboardSection) {
    if (section === 'new-publication') return m.nav_new_publication()
    if (section === 'inbox') return m.inbox_title()
    if (section === 'performance') return m.nav_performance()
    if (section === 'activity') return m.activity_feed_title()
    if (section === 'ideas') return m.ideas_title()
    if (section === 'automations') return m.automations_title()
    if (section === 'queue' || section === 'calendar') return m.planning_title()
    if (section === 'channels') return m.nav_channels()
    if (section === 'media') return m.nav_media()
    if (section === 'access' || section === 'invitations') return m.nav_access()
    if (section === 'tags') return m.taxonomy_tags()
    if (section === 'project-settings') return m.nav_project_configuration()
    if (section === 'settings-archives') return m.lifecycle_archives()
    if (section === 'settings-help') return m.help_title()
    if (section === 'settings-access') return m.nav_instance_access()
    if (section === 'settings-provider-applications') return m.nav_instance_provider_apps()
    if (section === 'settings-diagnostics') return m.nav_instance_diagnostics()
    if (section === 'settings-workspace-settings') return m.nav_workspace_settings()
    if (section === 'settings-workspace') return m.nav_workspace_administration()
    const installationPage = installationSettings.find(page => page.section === section)
    if (installationPage) return installationPage.title()
    if (section === 'preferences') return m.nav_preferences_general()
    if (section === 'preferences-account') return m.nav_preferences_account()
    if (section === 'preferences-api-keys') return m.nav_preferences_api_keys()
    if (section === 'preferences-assistant-memory') return m.nav_preferences_assistant_memory()
    if (section === 'preferences-assistant-permissions')
        return m.nav_preferences_assistant_permissions()
    if (section === 'preferences-notifications') return m.notifications_title()
    return m.nav_overview()
}

function WorkspaceMenuItem({
    active = false,
    activeIcon,
    destination,
    icon,
    label,
    projectId,
    subtle = false,
    workspaceId,
}: {
    readonly active?: boolean
    /** The same glyph, filled: where the person is. */
    readonly activeIcon?: ReactNode
    readonly destination: DashboardSection
    readonly icon: ReactNode
    readonly label: string
    readonly projectId: string | null
    readonly subtle?: boolean
    readonly workspaceId: string | null
}) {
    const requiresProject =
        projectId === null &&
        (destination === 'new-publication' ||
            destination === 'inbox' ||
            destination === 'activity' ||
            destination === 'ideas' ||
            destination === 'automations' ||
            destination === 'queue' ||
            destination === 'calendar' ||
            (destination === 'channels' && workspaceId === null) ||
            destination === 'media' ||
            destination === 'access' ||
            destination === 'invitations' ||
            destination === 'project-settings' ||
            destination === 'tags')

    if (requiresProject) return null

    return (
        <SidebarMenuItem>
            <SidebarMenuButton
                data-navigation-destination={
                    destination === 'overview' && projectId === null ? 'projects' : destination
                }
                data-navigation-scope={
                    destination.startsWith('preferences')
                        ? 'personal'
                        : destination === 'settings-workspace' ||
                            destination === 'settings-workspace-settings' ||
                            (destination === 'channels' && projectId === null) ||
                            (destination === 'overview' && projectId === null)
                          ? 'workspace'
                          : destination.startsWith('settings')
                            ? 'installation'
                            : 'project'
                }
                render={workspaceLink(destination, projectId, workspaceId, label, active)}
                isActive={active}
                className={cn(
                    'h-auto min-h-9 py-2 pointer-coarse:min-h-11 [&>span:last-child]:leading-snug [&>span:last-child]:whitespace-normal',
                    subtle && 'text-muted-foreground hover:text-foreground'
                )}
                tooltip={label}>
                {active ? (activeIcon ?? icon) : icon}
                <span className="group-data-[collapsible=icon]:hidden">{label}</span>
            </SidebarMenuButton>
        </SidebarMenuItem>
    )
}

function workspaceLink(
    destination: DashboardSection,
    projectId: string | null,
    workspaceId: string | null,
    ariaLabel?: string,
    active = false
) {
    if (isInstallationSettingsSection(destination)) {
        const installationPage = installationSettings.find(page => page.section === destination)!
        return (
            <Link
                to={installationPage.path}
                search={{
                    workspaceId: workspaceId ?? undefined,
                    projectId: projectId ?? 'none',
                }}
                activeOptions={{ exact: true }}
                aria-label={ariaLabel}
                aria-current={active ? 'page' : undefined}
            />
        )
    }

    if (destination === 'settings-help') {
        return (
            <Link
                to="/dashboard/settings/help"
                search={{
                    workspaceId: workspaceId ?? undefined,
                    projectId: projectId ?? 'none',
                }}
                activeOptions={{ exact: true }}
                aria-label={ariaLabel}
                aria-current={active ? 'page' : undefined}
            />
        )
    }

    if (destination === 'settings-archives') {
        return (
            <Link
                to="/dashboard/settings/archives"
                search={{
                    workspaceId: workspaceId ?? undefined,
                    projectId: projectId ?? 'none',
                }}
                activeOptions={{ exact: true }}
                aria-label={ariaLabel}
                aria-current={active ? 'page' : undefined}
            />
        )
    }

    if (destination === 'settings-access') {
        return (
            <Link
                to="/dashboard/settings/access"
                search={{
                    workspaceId: workspaceId ?? undefined,
                    projectId: projectId ?? 'none',
                    invitation: undefined,
                    organizationInvitation: undefined,
                }}
                activeOptions={{ exact: true }}
                aria-label={ariaLabel}
                aria-current={active ? 'page' : undefined}
            />
        )
    }

    if (destination === 'settings-diagnostics') {
        return (
            <Link
                to="/dashboard/settings/diagnostics"
                search={{
                    workspaceId: workspaceId ?? undefined,
                    projectId: projectId ?? 'none',
                }}
                activeOptions={{ exact: true }}
                aria-label={ariaLabel}
                aria-current={active ? 'page' : undefined}
            />
        )
    }

    if (destination === 'settings-provider-applications') {
        return (
            <Link
                to="/dashboard/settings/provider-applications"
                search={{
                    workspaceId: workspaceId ?? undefined,
                    projectId: projectId ?? 'none',
                }}
                activeOptions={{ exact: true }}
                aria-label={ariaLabel}
                aria-current={active ? 'page' : undefined}
            />
        )
    }

    if (destination === 'settings-workspace' || destination === 'settings-workspace-settings') {
        return (
            <Link
                to={
                    destination === 'settings-workspace'
                        ? '/dashboard/settings/workspace/people'
                        : '/dashboard/settings/workspace/settings'
                }
                search={{
                    workspaceId: workspaceId ?? undefined,
                    projectId: projectId ?? 'none',
                }}
                activeOptions={{ exact: true }}
                aria-label={ariaLabel}
                aria-current={active ? 'page' : undefined}
            />
        )
    }

    if (destination === 'preferences') {
        return (
            <Link
                to="/dashboard/preferences"
                search={{
                    workspaceId: workspaceId ?? undefined,
                    projectId: projectId ?? 'none',
                }}
                activeOptions={{ exact: true }}
                aria-label={ariaLabel}
                aria-current={active ? 'page' : undefined}
            />
        )
    }

    if (destination === 'preferences-account') {
        return (
            <Link
                to="/dashboard/preferences/account"
                search={{
                    workspaceId: workspaceId ?? undefined,
                    projectId: projectId ?? 'none',
                }}
                activeOptions={{ exact: true }}
                aria-label={ariaLabel}
                aria-current={active ? 'page' : undefined}
            />
        )
    }

    if (destination === 'preferences-api-keys') {
        return (
            <Link
                to="/dashboard/preferences/api-keys"
                search={{
                    workspaceId: workspaceId ?? undefined,
                    projectId: projectId ?? 'none',
                }}
                activeOptions={{ exact: true }}
                aria-label={ariaLabel}
                aria-current={active ? 'page' : undefined}
            />
        )
    }

    if (destination === 'preferences-notifications') {
        return (
            <Link
                to="/dashboard/preferences/notifications"
                search={{
                    workspaceId: workspaceId ?? undefined,
                    projectId: projectId ?? 'none',
                }}
                activeOptions={{ exact: true }}
                aria-label={ariaLabel}
                aria-current={active ? 'page' : undefined}
            />
        )
    }

    if (destination === 'preferences-assistant-memory') {
        return (
            <Link
                to="/dashboard/preferences/assistant-memory"
                search={{
                    workspaceId: workspaceId ?? undefined,
                    projectId: projectId ?? 'none',
                }}
                activeOptions={{ exact: true }}
                aria-label={ariaLabel}
                aria-current={active ? 'page' : undefined}
            />
        )
    }

    if (destination === 'preferences-assistant-permissions') {
        return (
            <Link
                to="/dashboard/preferences/assistant-permissions"
                search={{
                    workspaceId: workspaceId ?? undefined,
                    projectId: projectId ?? 'none',
                }}
                activeOptions={{ exact: true }}
                aria-label={ariaLabel}
                aria-current={active ? 'page' : undefined}
            />
        )
    }

    if (destination === 'channels' && projectId === null)
        return (
            <Link
                to="/dashboard/channels"
                search={{
                    workspaceId: workspaceId ?? undefined,
                    projectId: 'none',
                    scope: 'workspace',
                }}
                aria-label={ariaLabel}
                aria-current={active ? 'page' : undefined}
            />
        )

    // Performance reads at both scopes: a project answers "how did this project do", a
    // workspace answers "how are the projects doing", and the sidebar keeps one label.
    if (projectId === null && destination === 'performance' && workspaceId !== null) {
        return (
            <Link
                to="/dashboard/workspace/performance"
                search={{ workspaceId, days: 30, clientId: undefined }}
                aria-label={ariaLabel}
                aria-current={active ? 'page' : undefined}
            />
        )
    }

    if (projectId === null) {
        return (
            <Link
                to="/dashboard"
                search={{
                    workspaceId: workspaceId ?? undefined,
                    projectId: projectId ?? 'none',
                }}
                activeOptions={{ exact: true }}
                aria-label={ariaLabel}
                aria-current={active ? 'page' : undefined}
            />
        )
    }

    if (destination === 'overview') {
        return (
            <Link
                to="/dashboard/projects/$projectId/overview"
                params={{ projectId }}
                activeOptions={{ exact: true }}
                aria-label={ariaLabel}
                aria-current={active ? 'page' : undefined}
            />
        )
    }

    if (destination === 'new-publication') {
        return (
            <Link
                to="/dashboard/projects/$projectId/publications/new"
                params={{ projectId }}
                activeOptions={{ exact: true }}
                aria-label={ariaLabel}
                aria-current={active ? 'page' : undefined}
            />
        )
    }

    if (destination === 'project-settings') {
        return (
            <Link
                to="/dashboard/projects/$projectId/settings"
                params={{ projectId }}
                aria-label={ariaLabel}
                aria-current={active ? 'page' : undefined}
            />
        )
    }

    return (
        <Link
            to={`/dashboard/projects/$projectId/${destination}`}
            params={{ projectId }}
            aria-label={ariaLabel}
            aria-current={active ? 'page' : undefined}
        />
    )
}

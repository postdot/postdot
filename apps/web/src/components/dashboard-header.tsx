import { Button } from '@postdot/ui/components/button'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuSub,
    DropdownMenuSubContent,
    DropdownMenuSubTrigger,
    DropdownMenuTrigger,
} from '@postdot/ui/components/dropdown-menu'
import { SidebarTrigger, useSidebar } from '@postdot/ui/components/sidebar'
import { cn } from '@postdot/ui/lib/utils'
import { BotIcon } from '@solar-icons/react/linear/bot'
import { CheckIcon } from '@solar-icons/react/linear/check'
import { ListIcon } from '@solar-icons/react/linear/list'
import { Logout2Icon } from '@solar-icons/react/linear/logout-2'
import { PaletteIcon } from '@solar-icons/react/linear/palette'
import { SettingsIcon } from '@solar-icons/react/linear/settings'
import { TranslateIcon } from '@solar-icons/react/linear/translate'
import { useQueryClient } from '@tanstack/react-query'
import { Link, useLocation, useNavigate } from '@tanstack/react-router'
import type { FormEvent } from 'react'

import { useAgentConnect } from '@/components/agent-connect'
import { CompactAssistantModeSwitch } from '@/components/assistant-workspace-controls'
import { DashboardProjectContext } from '@/components/dashboard-project-context'
import { DashboardSearch } from '@/components/dashboard-search'
import { DemoModeBanner } from '@/components/demo-mode-banner'
import {
    FirstRunChecklistLauncher,
    reopenFirstRunChecklist,
} from '@/components/first-run-checklist'
import { UserAvatar } from '@/components/identity-visuals'
import { isLocale, LanguageLabel } from '@/components/language-switcher'
import { NotificationInbox } from '@/components/notification-inbox'
import { selectedThemeOption, themeLabel, themeOptions } from '@/components/theme-toggle'
import { UpdateNotice } from '@/components/update-notice'
import type {
    Project,
    ProjectCategory,
    ProjectMemberRole,
    Session,
    WorkspaceListItem,
} from '@/lib/api'
import { isDotsPath } from '@/lib/dots'
import { isInExtensionPanel } from '@/lib/extension-panel'
import { canUseFirstRunChecklist } from '@/lib/first-run-checklist'
import { useLanguage } from '@/lib/i18n'
import { useTheme } from '@/lib/theme'
import * as m from '@/paraglide/messages.js'
import { locales } from '@/paraglide/runtime.js'

interface DashboardHeaderProps {
    readonly canCreateWorkspace: boolean
    readonly isInstanceAdmin: boolean
    readonly categories: readonly ProjectCategory[]
    readonly isUserPreferences: boolean
    readonly onCreateProject: (event: FormEvent<HTMLFormElement>) => void
    readonly onCreateWorkspace: (event: FormEvent<HTMLFormElement>) => void
    readonly onProjectChange: (projectId: string | null) => void
    readonly onProjectNameChange: (value: string) => void
    readonly onProjectTimeZoneChange: (timeZone: string) => void
    readonly onWorkspaceChange: (workspaceId: string) => void
    readonly onWorkspaceNameChange: (value: string) => void
    readonly onSignOut: () => void
    readonly pending: boolean
    readonly projectId: string | null
    readonly projectName: string
    readonly projectRole: ProjectMemberRole | null
    readonly projectTimeZone: string
    readonly projects: readonly Project[]
    readonly session: Session
    readonly workspaceId: string | null
    readonly workspaceName: string
    readonly workspaces: readonly WorkspaceListItem[]
}

/**
 * The header carries the current project, search and notifications; language, theme and
 * the account live in the account menu, workspace switching lives in the project picker,
 * the settings sidebar and the phone drawer, and the drawer holds the rest on a phone
 * (ADR-103 §4, audit S3 and S16).
 */
export function DashboardHeader({
    canCreateWorkspace,
    isInstanceAdmin,
    categories,
    isUserPreferences,
    onCreateProject,
    onCreateWorkspace,
    onProjectChange,
    onProjectNameChange,
    onProjectTimeZoneChange,
    onWorkspaceChange,
    onWorkspaceNameChange,
    onSignOut,
    pending,
    projectId,
    projectName,
    projectRole,
    projectTimeZone,
    projects,
    session,
    workspaceId,
    workspaceName,
    workspaces,
}: DashboardHeaderProps) {
    const { locale, setLocale } = useLanguage()
    const { openAgentConnect } = useAgentConnect()
    const queryClient = useQueryClient()
    const navigate = useNavigate()
    const { pathname } = useLocation()
    // On the Projects page the inline guide card is the guide; the header
    // launcher stays mounted in hosted-inline mode so the palette and
    // account-menu reopen entries still restore the card there
    // (onboarding-19).
    const hostedInline = pathname === '/dashboard' || pathname === '/dashboard/'
    const canUseGuide = canUseFirstRunChecklist({ projectId, projectRole })
    const { theme: chosenTheme, setTheme } = useTheme()
    const { open, openMobile, isMobile } = useSidebar()
    const compact = isMobile && isInExtensionPanel()
    const menuLabel = (isMobile ? openMobile : open) ? m.nav_hide_menu() : m.nav_show_menu()
    const selectedTheme = selectedThemeOption(chosenTheme)
    return (
        <header
            data-dashboard-header="true"
            className={cn(
                'sticky top-0 z-20 flex h-14 shrink-0 items-center justify-between gap-2 bg-surface-canvas px-4 ps-2 sm:gap-4 sm:px-6 sm:ps-2 lg:px-8 lg:ps-2',
                compact && 'h-12 gap-1 px-2'
            )}>
            <div className={cn('flex min-w-0 flex-1 items-center gap-2', compact && 'gap-1')}>
                <SidebarTrigger label={menuLabel} size="icon" />
                {/* A bot has its own projects, beside its name: another one up here would
                    only look like the one it is asked about. */}
                {isDotsPath(pathname) ? null : (
                    <DashboardProjectContext
                        canCreateWorkspace={canCreateWorkspace}
                        categories={categories}
                        onCreateProject={onCreateProject}
                        onCreateWorkspace={onCreateWorkspace}
                        onProjectChange={onProjectChange}
                        onProjectNameChange={onProjectNameChange}
                        onProjectTimeZoneChange={onProjectTimeZoneChange}
                        onWorkspaceChange={onWorkspaceChange}
                        onWorkspaceNameChange={onWorkspaceNameChange}
                        pending={pending}
                        projectName={projectName}
                        projectTimeZone={projectTimeZone}
                        projects={projects}
                        selectedProjectId={projectId}
                        selectedWorkspaceId={workspaceId}
                        workspaceName={workspaceName}
                        workspaces={workspaces}
                    />
                )}
            </div>

            <div className="flex shrink-0 items-center gap-1">
                {compact ? <CompactAssistantModeSwitch /> : null}
                {/* A phone header drops the guide, whose card reopens from the account menu.
                    The update notice keeps its own phone form: its panel opens from the
                    header, not from the drawer, and it is an admin's only sight of a
                    release (audit S16). */}
                {isMobile ? null : (
                    <FirstRunChecklistLauncher
                        hostedInline={hostedInline}
                        interactive={canUseGuide}
                        selectedProjectId={projectId}
                        workspaceId={workspaceId}
                    />
                )}
                <DemoModeBanner />
                <UpdateNotice isInstanceAdmin={isInstanceAdmin} />
                {/* In the narrowest panels of the extension, the project and the Assistant come
                    first: these two return as soon as there is room. */}
                <div className={compact ? 'max-[399px]:hidden' : 'contents'}>
                    <DashboardSearch
                        projectId={projectId}
                        projectRole={projectRole}
                        workspaceId={workspaceId}
                    />
                </div>
                {/* Notifications stay in the header at every width: their panel is dismissed
                    on arrival when it is opened from inside the modal drawer. */}
                <div className={compact ? 'max-[339px]:hidden' : 'contents'}>
                    <NotificationInbox
                        projectId={isUserPreferences ? null : projectId}
                        projects={projects}
                    />
                </div>
                <DropdownMenu>
                    <DropdownMenuTrigger
                        render={
                            <Button
                                aria-label={m.nav_account_menu({ name: session.user.name })}
                                data-slot="account-menu-trigger"
                                variant="ghost"
                                className="h-auto gap-2 px-1.5 py-1.5"
                            />
                        }>
                        <UserAvatar
                            imageUrl={session.user.image}
                            name={session.user.name}
                            seed={session.user.id}
                        />
                        <span className="hidden max-w-44 min-w-0 truncate text-start text-sm font-medium sm:block">
                            {session.user.name}
                        </span>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="min-w-56">
                        <div className="max-w-52 truncate px-1.5 py-1 text-xs font-medium text-muted-foreground">
                            {session.user.email}
                        </div>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                            render={
                                <Link
                                    search={{
                                        workspaceId: workspaceId ?? undefined,
                                        projectId: projectId ?? 'none',
                                    }}
                                    to="/dashboard/preferences"
                                />
                            }>
                            <SettingsIcon aria-hidden="true" />
                            {m.nav_preferences()}
                        </DropdownMenuItem>
                        {canUseGuide ? (
                            <DropdownMenuItem
                                onClick={() => {
                                    void (async () => {
                                        await reopenFirstRunChecklist(queryClient, workspaceId)
                                        // The header launcher is not mounted on
                                        // phones, so the reopen event has no
                                        // listener there and the tap did nothing
                                        // (QA1B-25). Go to the Projects page,
                                        // whose inline card is the checklist.
                                        if (isMobile) {
                                            void navigate({
                                                to: '/dashboard',
                                                search: {
                                                    workspaceId: workspaceId ?? undefined,
                                                    projectId: 'none',
                                                },
                                            })
                                        }
                                    })()
                                }}>
                                <ListIcon aria-hidden="true" />
                                {m.checklist_title()}
                            </DropdownMenuItem>
                        ) : null}
                        <DropdownMenuItem onClick={openAgentConnect}>
                            <BotIcon aria-hidden="true" />
                            {m.agent_connect_title()}
                        </DropdownMenuItem>
                        <DropdownMenuSub>
                            <DropdownMenuSubTrigger data-slot="account-menu-theme">
                                <PaletteIcon aria-hidden="true" />
                                {m.preferences_theme()}
                            </DropdownMenuSubTrigger>
                            <DropdownMenuSubContent className="min-w-36">
                                {themeOptions.map(theme => (
                                    <DropdownMenuItem
                                        key={theme}
                                        aria-current={selectedTheme === theme ? 'true' : undefined}
                                        data-theme-option={theme}
                                        onClick={() => setTheme(theme)}>
                                        {themeLabel(theme)}
                                        {selectedTheme === theme ? (
                                            <CheckIcon aria-hidden="true" className="ms-auto" />
                                        ) : null}
                                    </DropdownMenuItem>
                                ))}
                            </DropdownMenuSubContent>
                        </DropdownMenuSub>
                        <DropdownMenuSub>
                            <DropdownMenuSubTrigger data-slot="account-menu-language">
                                <TranslateIcon aria-hidden="true" />
                                {m.language_menu_label()}
                            </DropdownMenuSubTrigger>
                            <DropdownMenuSubContent className="min-w-36">
                                {locales.map(language => (
                                    <DropdownMenuItem
                                        key={language}
                                        aria-current={locale === language ? 'true' : undefined}
                                        lang={language}
                                        onClick={() => {
                                            if (locale !== language && isLocale(language))
                                                void setLocale(language)
                                        }}>
                                        <LanguageLabel locale={language} />
                                        {locale === language ? (
                                            <CheckIcon aria-hidden="true" className="ms-auto" />
                                        ) : null}
                                    </DropdownMenuItem>
                                ))}
                            </DropdownMenuSubContent>
                        </DropdownMenuSub>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                            data-slot="account-menu-sign-out"
                            onClick={onSignOut}
                            disabled={pending}>
                            <Logout2Icon aria-hidden="true" />
                            {m.nav_sign_out()}
                        </DropdownMenuItem>
                    </DropdownMenuContent>
                </DropdownMenu>
            </div>
        </header>
    )
}

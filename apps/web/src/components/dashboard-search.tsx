import { foldSearchText } from '@postdot/core/settings-search'
import { Button } from '@postdot/ui/components/button'
import {
    Command,
    CommandDialog,
    CommandEmpty,
    CommandGroup,
    CommandInput,
    CommandItem,
    CommandList,
} from '@postdot/ui/components/command'
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from '@postdot/ui/components/empty'
import { Kbd, KbdGroup } from '@postdot/ui/components/kbd'
import { Switch } from '@postdot/ui/components/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '@postdot/ui/components/tooltip'
import { cn } from '@postdot/ui/lib/utils'
import { BotIcon } from '@solar-icons/react/linear/bot'
import { CalendarAddIcon } from '@solar-icons/react/linear/calendar-add'
import { CalendarMinimalisticIcon } from '@solar-icons/react/linear/calendar-minimalistic'
import { CheckIcon } from '@solar-icons/react/linear/check'
import { DocumentTextIcon } from '@solar-icons/react/linear/document-text'
import { FileTextIcon } from '@solar-icons/react/linear/file-text'
import { GalleryIcon } from '@solar-icons/react/linear/gallery'
import { KeyboardIcon } from '@solar-icons/react/linear/keyboard'
import { LinkIcon } from '@solar-icons/react/linear/link'
import { ListIcon } from '@solar-icons/react/linear/list'
import { MagnifierIcon } from '@solar-icons/react/linear/magnifier'
import { UsersGroupTwoRoundedIcon } from '@solar-icons/react/linear/users-group-two-rounded'
import { Widget2Icon } from '@solar-icons/react/linear/widget-2'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'

import { useAgentConnect } from '@/components/agent-connect'
import { useAssistantWorkspace } from '@/components/assistant-workspace-context'
import { EmptyIllustration } from '@/components/empty-state'
import { reopenFirstRunChecklist } from '@/components/first-run-checklist'
import { FaceOf } from '@/components/dot-face'
import { IdeaCaptureDialog } from '@/components/idea-capture-dialog'
import { ResourceAvatar } from '@/components/identity-visuals'
import { api, type ProjectMemberRole } from '@/lib/api'
import { useDashboardGlobal } from '@/lib/dashboard-context'
import { dotPath, useDots, yourBotsLabel } from '@/lib/dots'
import { canUseFirstRunChecklist } from '@/lib/first-run-checklist'
import { isRtlDocument } from '@/lib/locale-direction'
import { createPageShortcutGuard } from '@/lib/page-shortcut'
import { listSettingsPages, searchSettings, type SettingsViewer } from '@/lib/settings-search'
import {
    getAppShortcuts,
    getShortcutCategoryTitle,
    isMac,
    isShortcutsQuery,
    type ShortcutCategory,
} from '@/lib/shortcuts'
import * as m from '@/paraglide/messages.js'

type SearchResult = Awaited<ReturnType<typeof api.search>>['results'][number]
type ContentKind = Exclude<SearchResult['kind'], 'publication'>
type SearchScope = 'all' | 'settings' | ContentKind

const contentKinds: readonly ContentKind[] = ['post', 'channel', 'media', 'project', 'person']
const searchScopes: readonly SearchScope[] = ['all', 'settings', ...contentKinds]
/** In All, settings share the list with content; the Settings scope shows every match. */
const settingsInAll = 8

function scopeLabel(scope: SearchScope): string {
    switch (scope) {
        case 'all':
            return m.search_scope_all()
        case 'settings':
            return m.search_scope_settings()
        case 'post':
            return m.search_posts()
        case 'channel':
            return m.nav_channels()
        case 'media':
            return m.nav_media()
        case 'project':
            return m.search_projects()
        case 'person':
            return m.access_workspace_title()
    }
}

function getShortcutIcon(category: ShortcutCategory) {
    switch (category) {
        case 'composer':
            return FileTextIcon
        case 'calendar':
            return CalendarMinimalisticIcon
        case 'media':
            return GalleryIcon
        case 'general':
        default:
            return KeyboardIcon
    }
}

/** The palette query for a new open state: reopening always starts empty. */
export function paletteQueryOnOpen(open: boolean, wasOpen: boolean, current: string): string {
    return open && !wasOpen ? '' : current
}

/** Whether the Get started action matches a palette query, by word prefix. */
export function getStartedMatches(query: string): boolean {
    const words = foldSearchText(m.checklist_title())
        .split(/[^\p{L}\p{N}]+/u)
        .filter(word => word.length > 0)
    const needle = foldSearchText(query)
        .split(/[^\p{L}\p{N}]+/u)
        .filter(word => word.length > 0)
    return (
        needle.length > 0 &&
        needle.every(word => words.some(candidate => candidate.startsWith(word)))
    )
}

/** Whether the switch-workspace command matches a palette query, by word prefix. */
export function switchWorkspaceMatches(query: string): boolean {
    const words = foldSearchText(
        `${m.nav_switch_workspace()} ${m.nav_select_workspace()} ${m.search_workspaces()}`
    )
        .split(/[^\p{L}\p{N}]+/u)
        .filter(word => word.length > 0)
    const needle = foldSearchText(query)
        .split(/[^\p{L}\p{N}]+/u)
        .filter(word => word.length > 0)
    return (
        needle.length > 0 &&
        needle.every(word => words.some(candidate => candidate.startsWith(word)))
    )
}

/** Whether the connect action matches a palette query, by word prefix. */
export function connectAgentMatches(query: string): boolean {
    const words = foldSearchText(
        `${m.agent_connect_title()} ${m.search_action_connect_agent()} ${m.search_aliases_connect_agent()}`
    )
        .split(/[^\p{L}\p{N}]+/u)
        .filter(word => word.length > 0)
    const needle = foldSearchText(query)
        .split(/[^\p{L}\p{N}]+/u)
        .filter(word => word.length > 0)
    return (
        needle.length > 0 &&
        needle.every(word => words.some(candidate => candidate.startsWith(word)))
    )
}

export function DashboardSearch({
    projectId,
    projectRole,
    workspaceId,
}: {
    projectId: string | null
    projectRole: ProjectMemberRole | null
    workspaceId: string | null
}) {
    const navigate = useNavigate()
    const { openAgentConnect } = useAgentConnect()
    const queryClient = useQueryClient()
    const { enabledLabsFeatures, isInstanceAdmin, onWorkspaceChange, projects, workspaces } =
        useDashboardGlobal()
    const [open, setOpen] = useState(false)
    const [tooltipOpen, setTooltipOpen] = useState(false)
    const [query, setQuery] = useState('')
    const wasOpen = useRef(false)
    const queryRef = useRef(query)
    queryRef.current = query
    useEffect(() => {
        // Eager on purpose: a functional updater would read wasOpen only
        // after this effect has already recorded the new open state.
        setQuery(paletteQueryOnOpen(open, wasOpen.current, queryRef.current))
        wasOpen.current = open
    }, [open])
    const [scope, setScope] = useState<SearchScope>('all')
    const [projectScope, setProjectScope] = useState<'all' | 'current'>('all')
    const [results, setResults] = useState<SearchResult[]>([])
    const [phase, setPhase] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
    const [attempt, setAttempt] = useState(0)
    const scopeButtons = useRef(new Map<SearchScope, HTMLButtonElement>())

    const needle = query.trim()
    const isShortcutsMode = isShortcutsQuery(needle)
    const selectedProject = projectScope === 'current' ? projectId : null
    const searching = needle.length >= 2 && !isShortcutsMode
    const searchesContent = searching && scope !== 'settings'
    const searchKind = scope === 'all' ? undefined : scope === 'person' ? 'person' : 'content'
    const allShortcuts = getAppShortcuts()

    useEffect(() => {
        const isShortcut = createPageShortcutGuard()
        const onKeyDown = (event: globalThis.KeyboardEvent) => {
            // S15: browsers reserve Ctrl/⌘+N for a new window; a plain N starts a post.
            const startsPost = isShortcut(event, 'n')
            if (event.isComposing) return
            if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
                event.preventDefault()
                setOpen(value => !value)
            } else if (startsPost && projectId !== null) {
                event.preventDefault()
                setOpen(false)
                void navigate({
                    href: `/dashboard/projects/${encodeURIComponent(projectId)}/publications/new`,
                })
            }
        }
        document.addEventListener('keydown', onKeyDown)
        return () => document.removeEventListener('keydown', onKeyDown)
    }, [navigate, projectId])

    useEffect(() => {
        let active = true
        setResults([])
        if (!open || !searchesContent) {
            setPhase('idle')
            return
        }
        setPhase('loading')
        const timer = window.setTimeout(() => {
            void api
                .search(needle, selectedProject ?? undefined, searchKind)
                .then(response => {
                    if (active) {
                        setResults(response.results)
                        setPhase('ready')
                    }
                })
                .catch(() => {
                    if (active) setPhase('error')
                })
        }, 250)
        return () => {
            active = false
            window.clearTimeout(timer)
        }
    }, [open, needle, selectedProject, searchesContent, searchKind, attempt])

    const viewer: SettingsViewer = {
        enabledLabsFeatures,
        isInstanceAdmin,
        projectId,
        projectRole,
        workspaceId,
        workspaceRole: workspaces.find(workspace => workspace.id === workspaceId)?.role ?? null,
    }
    const settingsOnly = scope === 'settings'
    const settingsResults =
        isShortcutsMode || (scope !== 'all' && scope !== 'settings')
            ? []
            : needle.length === 0
              ? listSettingsPages(viewer, { settingsOnly })
              : searchSettings(viewer, needle, { settingsOnly }).slice(
                    0,
                    settingsOnly ? undefined : settingsInAll
                )
    const contentResults = results.filter(
        result => result.kind !== 'publication' && (scope === 'all' || result.kind === scope)
    )
    const workspaceResults =
        searching && (scope === 'all' || scope === 'project') && workspaces.length > 1
            ? workspaces.filter(workspace =>
                  foldSearchText(workspace.name).includes(foldSearchText(needle))
              )
            : []
    // Typing the "Switch workspace" command lists every workspace to switch between;
    // typing a workspace name keeps narrowing to that name, as before.
    const switchMatches = searching && scope === 'all' && switchWorkspaceMatches(needle)
    const paletteWorkspaces =
        workspaces.length > 1 && scope === 'all' && !isShortcutsMode
            ? switchMatches
                ? workspaces
                : workspaceResults
            : []

    const { enabled: assistantEnabled } = useAssistantWorkspace()
    const dots = useDots(open && assistantEnabled)
    const matchingDots =
        searching && scope === 'all'
            ? (dots.data?.dots ?? []).filter(dot =>
                  foldSearchText(`${dot.name} ${yourBotsLabel()}`).includes(
                      foldSearchText(needle)
                  )
              )
            : []

    const matchingShortcuts = allShortcuts.filter(item => {
        if (isShortcutsMode) return true
        if (!searching || scope !== 'all') return false
        const text = foldSearchText(`${item.title()} ${item.keywords}`)
        return text.includes(foldSearchText(needle))
    })

    function go(href: string) {
        setOpen(false)
        void navigate({ href })
    }

    function personHref(result: Extract<SearchResult, { kind: 'person' }>) {
        const search = new URLSearchParams({ person: `${result.entry}:${result.id}` })
        if (result.scope === 'project') {
            return `/dashboard/projects/${encodeURIComponent(result.scopeId)}/access?${search}`
        }
        search.set('workspaceId', result.scopeId)
        search.set('projectId', result.scopeId === workspaceId ? (projectId ?? 'none') : 'none')
        return `/dashboard/settings/workspace/people?${search}`
    }

    function chooseScope(next: SearchScope, focus = false) {
        setScope(next)
        if (focus) scopeButtons.current.get(next)?.focus()
    }

    function onScopeKeyDown(event: KeyboardEvent<HTMLDivElement>) {
        // The palette treats arrows, Home, End and Enter as list navigation; inside the
        // scope chips they move between chips instead.
        if (
            ![
                'ArrowLeft',
                'ArrowRight',
                'ArrowUp',
                'ArrowDown',
                'Home',
                'End',
                'Enter',
                ' ',
            ].includes(event.key)
        )
            return
        event.stopPropagation()
        if (event.key === 'Enter' || event.key === ' ') return
        event.preventDefault()
        const index = searchScopes.indexOf(scope)
        const last = searchScopes.length - 1
        const prevKey = isRtlDocument() ? 'ArrowRight' : 'ArrowLeft'
        const next =
            event.key === 'Home'
                ? 0
                : event.key === 'End'
                  ? last
                  : event.key === prevKey || event.key === 'ArrowUp'
                    ? index === 0
                        ? last
                        : index - 1
                    : index === last
                      ? 0
                      : index + 1
        chooseScope(searchScopes[next]!, true)
    }

    const shortcutCategories: readonly ShortcutCategory[] = [
        'composer',
        'general',
        'calendar',
        'media',
    ]

    const showActions = scope === 'all' && !searching && !isShortcutsMode
    const showConnectAction = searching && scope === 'all' && connectAgentMatches(needle)
    const canUseGuide = canUseFirstRunChecklist({ projectId, projectRole })
    const showGetStartedAction =
        canUseGuide && searching && scope === 'all' && getStartedMatches(needle)
    const hasAnyContent =
        settingsResults.length > 0 ||
        contentResults.length > 0 ||
        paletteWorkspaces.length > 0 ||
        matchingShortcuts.length > 0 ||
        matchingDots.length > 0 ||
        showConnectAction ||
        showGetStartedAction ||
        isShortcutsMode ||
        showActions
    const showProjectSwitch = projectId !== null && !isShortcutsMode && scope !== 'settings'

    return (
        <>
            {/* Visually embed the shortcut keycap inside the search button's
                inline-end padding with pointer-events-none so clicking or
                hovering either the magnifier or Ctrl K triggers the same
                control. Keeping <Kbd> outside the <button> DOM preserves the
                exact aria-label accessible name without tripping WCAG 2.5.3
                label-content-name-mismatch or inheriting muted button styles,
                and logical ps/pe/end utilities mirror cleanly in RTL. */}
            <div className="relative inline-flex items-center">
                <Tooltip open={tooltipOpen && !open} onOpenChange={setTooltipOpen}>
                    <TooltipTrigger
                        render={
                            <Button
                                variant="ghost"
                                size="sm"
                                className={
                                    isMac()
                                        ? 'h-8 ps-2 pe-2 page-sm:pe-11'
                                        : 'h-8 ps-2 pe-2 page-sm:pe-15'
                                }
                                aria-label={m.search_open()}
                                aria-keyshortcuts={isMac() ? 'Meta+K' : 'Control+K'}
                                onClick={() => setOpen(true)}
                            />
                        }>
                        <MagnifierIcon aria-hidden="true" className="size-4 shrink-0" />
                    </TooltipTrigger>
                    <TooltipContent className="flex items-center gap-2">
                        {m.search_open()}
                        <Kbd>{isMac() ? '⌘ K' : 'Ctrl K'}</Kbd>
                    </TooltipContent>
                </Tooltip>
                <Kbd
                    aria-hidden="true"
                    className="pointer-events-none absolute end-1.5 hidden page-sm:inline-flex">
                    {isMac() ? '⌘ K' : 'Ctrl K'}
                </Kbd>
            </div>
            <CommandDialog
                open={open}
                onOpenChange={setOpen}
                title={m.search_open()}
                contentClassName="top-[min(18dvh,8rem)] translate-y-0">
                <Command
                    shouldFilter={false}
                    onKeyDown={event => {
                        if (event.key === 'Escape') setOpen(false)
                    }}>
                    <CommandInput
                        aria-label={m.search_open()}
                        placeholder={m.search_placeholder()}
                        value={query}
                        onValueChange={setQuery}
                        maxLength={200}
                    />
                    <div className="flex min-h-14 shrink-0 items-center gap-3 py-2">
                        {isShortcutsMode ? null : (
                            <div
                                role="radiogroup"
                                aria-label={m.search_scopes()}
                                onKeyDown={onScopeKeyDown}
                                className="flex min-w-0 flex-1 flex-wrap items-center gap-1 px-4">
                                {searchScopes.map(candidate => (
                                    <button
                                        key={candidate}
                                        ref={element => {
                                            if (element)
                                                scopeButtons.current.set(candidate, element)
                                            else scopeButtons.current.delete(candidate)
                                        }}
                                        type="button"
                                        role="radio"
                                        aria-checked={scope === candidate}
                                        tabIndex={scope === candidate ? 0 : -1}
                                        onClick={() => chooseScope(candidate)}
                                        className="h-7 shrink-0 cursor-pointer rounded-full px-3 text-xs whitespace-nowrap text-muted-foreground outline-none transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-checked:bg-surface-selected aria-checked:font-medium aria-checked:text-foreground">
                                        {scopeLabel(candidate)}
                                    </button>
                                ))}
                            </div>
                        )}
                        {showProjectSwitch ? (
                            <ProjectScopeSwitch
                                className="me-4 hidden sm:flex"
                                checked={projectScope === 'all'}
                                onCheckedChange={setProjectScope}
                            />
                        ) : null}
                    </div>
                    <CommandList
                        className="relative h-[min(20rem,calc(82dvh-11rem))] max-h-none px-2 pb-3"
                        aria-busy={phase === 'loading'}>
                        {showActions && (
                            <CommandGroup heading={m.search_actions()}>
                                {projectId !== null ? (
                                    <CommandItem
                                        value="action:new_publication"
                                        onSelect={() =>
                                            go(
                                                `/dashboard/projects/${encodeURIComponent(projectId)}/publications/new`
                                            )
                                        }>
                                        <CalendarAddIcon
                                            aria-hidden="true"
                                            className="size-5 shrink-0 text-muted-foreground"
                                        />
                                        <div className="min-w-0 flex-1">
                                            <div className="font-medium">
                                                {m.search_action_new_publication()}
                                            </div>
                                            <div className="text-xs text-muted-foreground">
                                                {m.search_action_new_publication_desc()}
                                            </div>
                                        </div>
                                        <Kbd className="shrink-0">N</Kbd>
                                    </CommandItem>
                                ) : null}
                                <CommandItem
                                    value="action:shortcuts"
                                    onSelect={() => setQuery('?')}>
                                    <KeyboardIcon
                                        aria-hidden="true"
                                        className="size-5 shrink-0 text-muted-foreground"
                                    />
                                    <div className="min-w-0 flex-1">
                                        <div className="font-medium">
                                            {m.search_action_shortcuts()}
                                        </div>
                                        <div className="text-xs text-muted-foreground">
                                            {m.search_shortcuts_hint()}
                                        </div>
                                    </div>
                                    <KbdGroup className="shrink-0">
                                        <Kbd>?</Kbd>
                                    </KbdGroup>
                                </CommandItem>
                                {workspaces.length > 1 ? (
                                    <CommandItem
                                        value="action:switch_workspace"
                                        onSelect={() => setQuery(m.nav_switch_workspace())}>
                                        <UsersGroupTwoRoundedIcon
                                            aria-hidden="true"
                                            className="size-5 shrink-0 text-muted-foreground"
                                        />
                                        <div className="min-w-0 flex-1">
                                            <div className="font-medium">
                                                {m.nav_switch_workspace()}
                                            </div>
                                            <div className="truncate text-xs text-muted-foreground">
                                                {
                                                    workspaces.find(
                                                        workspace => workspace.id === workspaceId
                                                    )?.name
                                                }
                                            </div>
                                        </div>
                                    </CommandItem>
                                ) : null}
                                <CommandItem
                                    value="action:connect_agent"
                                    onSelect={() => {
                                        setOpen(false)
                                        openAgentConnect()
                                    }}>
                                    <BotIcon
                                        aria-hidden="true"
                                        className="size-5 shrink-0 text-muted-foreground"
                                    />
                                    <div className="min-w-0 flex-1">
                                        <div className="font-medium">
                                            {m.search_action_connect_agent()}
                                        </div>
                                        <div className="text-xs text-muted-foreground">
                                            {m.search_action_connect_agent_desc()}
                                        </div>
                                    </div>
                                </CommandItem>
                                {canUseGuide ? (
                                    <CommandItem
                                        value="action:get_started"
                                        onSelect={() => {
                                            setOpen(false)
                                            void reopenFirstRunChecklist(queryClient, workspaceId)
                                        }}>
                                        <ListIcon
                                            aria-hidden="true"
                                            className="size-5 shrink-0 text-muted-foreground"
                                        />
                                        <div className="min-w-0 flex-1">
                                            <div className="font-medium">{m.checklist_title()}</div>
                                        </div>
                                    </CommandItem>
                                ) : null}
                            </CommandGroup>
                        )}

                        {showGetStartedAction && (
                            <CommandGroup heading={m.search_actions()}>
                                <CommandItem
                                    value="matching:get_started"
                                    onSelect={() => {
                                        setOpen(false)
                                        void reopenFirstRunChecklist(queryClient, workspaceId)
                                    }}>
                                    <ListIcon
                                        aria-hidden="true"
                                        className="size-5 shrink-0 text-muted-foreground"
                                    />
                                    <div className="min-w-0 flex-1">
                                        <div className="font-medium">{m.checklist_title()}</div>
                                    </div>
                                </CommandItem>
                            </CommandGroup>
                        )}

                        {showConnectAction && (
                            <CommandGroup heading={m.search_actions()}>
                                <CommandItem
                                    value="matching:connect_agent"
                                    onSelect={() => {
                                        setOpen(false)
                                        openAgentConnect()
                                    }}>
                                    <BotIcon
                                        aria-hidden="true"
                                        className="size-5 shrink-0 text-muted-foreground"
                                    />
                                    <div className="min-w-0 flex-1">
                                        <div className="font-medium">
                                            {m.search_action_connect_agent()}
                                        </div>
                                        <div className="text-xs text-muted-foreground">
                                            {m.search_action_connect_agent_desc()}
                                        </div>
                                    </div>
                                </CommandItem>
                            </CommandGroup>
                        )}

                        {matchingDots.length > 0 && (
                            <CommandGroup heading={yourBotsLabel()}>
                                {matchingDots.map(dot => (
                                    <CommandItem
                                        key={`dot:${dot.id}`}
                                        value={`dot:${dot.id}`}
                                        onSelect={() => go(dotPath(dot.id))}>
                                        <FaceOf dot={dot} />
                                        <bdi className="min-w-0 flex-1 truncate font-medium">
                                            {dot.name}
                                        </bdi>
                                    </CommandItem>
                                ))}
                            </CommandGroup>
                        )}

                        {isShortcutsMode &&
                            shortcutCategories.map(category => {
                                const items = allShortcuts.filter(s => s.category === category)
                                if (items.length === 0) return null
                                const CategoryIcon = getShortcutIcon(category)
                                return (
                                    <CommandGroup
                                        key={category}
                                        heading={getShortcutCategoryTitle(category)}>
                                        {items.map(item => (
                                            <CommandItem
                                                key={item.id}
                                                value={`shortcut:${item.id}`}
                                                onSelect={() => {
                                                    const href = item.getHref?.({
                                                        projectId,
                                                        workspaceId,
                                                    })
                                                    if (href) {
                                                        go(href)
                                                    } else {
                                                        setOpen(false)
                                                    }
                                                }}>
                                                <CategoryIcon
                                                    aria-hidden="true"
                                                    className="size-5 shrink-0 text-muted-foreground"
                                                />
                                                <span className="min-w-0 flex-1 font-medium">
                                                    {item.title()}
                                                </span>
                                                <KbdGroup className="shrink-0">
                                                    {item.keys.map(k => (
                                                        <Kbd key={k}>{k}</Kbd>
                                                    ))}
                                                </KbdGroup>
                                            </CommandItem>
                                        ))}
                                    </CommandGroup>
                                )
                            })}

                        {searching && !isShortcutsMode && matchingShortcuts.length > 0 && (
                            <CommandGroup heading={m.search_shortcuts()}>
                                {matchingShortcuts.map(item => {
                                    const CategoryIcon = getShortcutIcon(item.category)
                                    return (
                                        <CommandItem
                                            key={`matching:${item.id}`}
                                            value={`matching:${item.id}`}
                                            onSelect={() => {
                                                const href = item.getHref?.({
                                                    projectId,
                                                    workspaceId,
                                                })
                                                if (href) {
                                                    go(href)
                                                } else {
                                                    setOpen(false)
                                                }
                                            }}>
                                            <CategoryIcon
                                                aria-hidden="true"
                                                className="size-5 shrink-0 text-muted-foreground"
                                            />
                                            <span className="min-w-0 flex-1 font-medium">
                                                {item.title()}
                                            </span>
                                            <KbdGroup className="shrink-0">
                                                {item.keys.map(k => (
                                                    <Kbd key={k}>{k}</Kbd>
                                                ))}
                                            </KbdGroup>
                                        </CommandItem>
                                    )
                                })}
                            </CommandGroup>
                        )}

                        {settingsResults.length > 0 && (
                            <CommandGroup heading={m.search_pages()}>
                                {settingsResults.map(result => (
                                    <CommandItem
                                        key={result.id}
                                        value={result.id}
                                        onSelect={() => go(result.href)}>
                                        <result.icon
                                            aria-hidden="true"
                                            className="size-5 shrink-0 text-muted-foreground"
                                        />
                                        <span className="min-w-0 flex-1 truncate">
                                            {result.title}
                                        </span>
                                        {result.context === null ? null : (
                                            <span className="max-w-[55%] shrink-0 truncate text-xs text-muted-foreground">
                                                {result.context}
                                            </span>
                                        )}
                                    </CommandItem>
                                ))}
                            </CommandGroup>
                        )}

                        {paletteWorkspaces.length > 0 && (
                            <CommandGroup
                                heading={
                                    switchMatches ? m.nav_switch_workspace() : m.search_workspaces()
                                }>
                                {paletteWorkspaces.map(workspace => (
                                    <CommandItem
                                        key={`workspace:${workspace.id}`}
                                        value={`workspace:${workspace.id}`}
                                        onSelect={() => {
                                            setOpen(false)
                                            onWorkspaceChange(workspace.id)
                                        }}>
                                        <span className="flex size-5 shrink-0 items-center justify-center">
                                            <ResourceAvatar
                                                imageUrl={workspace.imageUrl}
                                                kind="workspace"
                                                name={workspace.name}
                                                seed={workspace.id}
                                            />
                                        </span>
                                        <span
                                            className="min-w-0 flex-1 truncate font-medium"
                                            dir="auto">
                                            {workspace.name}
                                        </span>
                                        {workspace.id === workspaceId ? (
                                            <CheckIcon
                                                aria-hidden="true"
                                                className="size-4 shrink-0 text-muted-foreground"
                                            />
                                        ) : null}
                                    </CommandItem>
                                ))}
                            </CommandGroup>
                        )}

                        {contentKinds.map(kind => {
                            const items = contentResults.filter(result => result.kind === kind)
                            const Icon =
                                kind === 'post'
                                    ? DocumentTextIcon
                                    : kind === 'channel'
                                      ? LinkIcon
                                      : kind === 'media'
                                        ? GalleryIcon
                                        : kind === 'person'
                                          ? UsersGroupTwoRoundedIcon
                                          : Widget2Icon
                            return items.length === 0 ? null : (
                                <CommandGroup key={kind} heading={scopeLabel(kind)}>
                                    {items.map(result => {
                                        const project =
                                            kind === 'project'
                                                ? projects.find(item => item.id === result.id)
                                                : undefined
                                        const key =
                                            result.kind === 'person'
                                                ? `person:${result.scope}:${result.scopeId}:${result.entry}:${result.id}`
                                                : `${kind}:${result.id}`
                                        return (
                                            <CommandItem
                                                key={key}
                                                value={key}
                                                onSelect={() =>
                                                    go(
                                                        result.kind === 'person'
                                                            ? personHref(result)
                                                            : `/dashboard/projects/${encodeURIComponent(result.projectId)}/${kind === 'post' ? `posts/${encodeURIComponent(result.id)}` : kind === 'channel' ? `channels#publisher-connection-${encodeURIComponent(result.id)}` : kind === 'media' ? `media?assetId=${encodeURIComponent(result.id)}` : 'overview'}`
                                                    )
                                                }>
                                                {result.kind === 'media' &&
                                                result.contentType?.startsWith('image/') ? (
                                                    <img
                                                        src={api.mediaContentUrl(
                                                            result.projectId,
                                                            result.id,
                                                            'thumbnail'
                                                        )}
                                                        alt=""
                                                        loading="lazy"
                                                        className="size-12 shrink-0 rounded-md bg-surface-inset object-cover"
                                                    />
                                                ) : project ? (
                                                    <span className="flex size-5 shrink-0 items-center justify-center">
                                                        <ResourceAvatar
                                                            imageUrl={project.imageUrl}
                                                            kind="project"
                                                            name={project.name}
                                                            seed={project.id}
                                                        />
                                                    </span>
                                                ) : (
                                                    <Icon
                                                        aria-hidden="true"
                                                        className="size-5 shrink-0 text-muted-foreground"
                                                    />
                                                )}
                                                <div className="min-w-0 flex-1">
                                                    <div
                                                        className="truncate font-medium"
                                                        dir="auto">
                                                        {result.title || m.search_untitled_post()}
                                                    </div>
                                                    <div className="truncate text-xs text-muted-foreground">
                                                        {result.kind === 'person'
                                                            ? `${result.scope === 'project' ? m.nav_project() : m.nav_workspace()}, ${result.scopeName}`
                                                            : result.projectName}
                                                        {result.kind === 'person' &&
                                                        result.entry === 'invitation'
                                                            ? `, ${m.people_invited()}`
                                                            : ''}
                                                        {result.description
                                                            ? `, ${result.description}`
                                                            : ''}
                                                    </div>
                                                </div>
                                            </CommandItem>
                                        )
                                    })}
                                </CommandGroup>
                            )
                        })}

                        {phase === 'loading' && (
                            <div
                                role="status"
                                aria-label={m.search_loading()}
                                className={
                                    settingsResults.length === 0 &&
                                    matchingShortcuts.length === 0 &&
                                    paletteWorkspaces.length === 0
                                        ? 'absolute inset-0 flex items-center justify-center'
                                        : 'flex justify-center py-10'
                                }>
                                <MagnifierIcon
                                    aria-hidden="true"
                                    className="size-9 text-muted-foreground motion-safe:animate-[postdot-search-scan_1.4s_ease-in-out_infinite]"
                                />
                            </div>
                        )}

                        {phase === 'error' && (
                            <div
                                role="alert"
                                className="flex items-center justify-between gap-3 px-3 py-4 text-sm">
                                <span>{m.search_failed()}</span>
                                <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => setAttempt(value => value + 1)}>
                                    {m.common_retry()}
                                </Button>
                            </div>
                        )}

                        {phase !== 'loading' && phase !== 'error' && !hasAnyContent && (
                            <CommandEmpty>
                                <Empty className="py-6">
                                    <EmptyMedia>
                                        <EmptyIllustration
                                            name="result"
                                            className="w-36 page-sm:w-36"
                                        />
                                    </EmptyMedia>
                                    <EmptyHeader>
                                        <EmptyTitle>
                                            {searching
                                                ? m.search_empty()
                                                : isShortcutsMode
                                                  ? m.search_shortcuts_empty()
                                                  : m.search_start_typing()}
                                        </EmptyTitle>
                                    </EmptyHeader>
                                </Empty>
                            </CommandEmpty>
                        )}

                        {contentResults.some(
                            result =>
                                results.filter(item => item.kind === result.kind).length === 10
                        ) && (
                            <p className="px-3 py-2 text-xs text-muted-foreground">
                                {m.search_refine()}
                            </p>
                        )}
                    </CommandList>
                    {/* Phones get no keyboard hints; the project scope moves here to leave the
                        chips their row. */}
                    {showProjectSwitch ? (
                        <div className="flex h-11 shrink-0 items-center px-4 sm:hidden">
                            <ProjectScopeSwitch
                                checked={projectScope === 'all'}
                                onCheckedChange={setProjectScope}
                            />
                        </div>
                    ) : null}
                    <div className="hidden h-11 shrink-0 items-center justify-between gap-4 px-4 text-xs text-muted-foreground sm:flex">
                        <button
                            type="button"
                            onClick={() => setQuery(query === '?' ? '' : '?')}
                            className="flex cursor-pointer items-center gap-1.5 transition-colors hover:text-foreground">
                            <Kbd>?</Kbd>
                            <span>{m.search_shortcuts()}</span>
                        </button>
                        <div className="flex items-center gap-4">
                            <span className="flex items-center gap-1.5">
                                <Kbd>↑</Kbd>
                                <Kbd>↓</Kbd>
                                {m.search_navigate()}
                            </span>
                            <span className="flex items-center gap-1.5">
                                <Kbd>↵</Kbd>
                                {m.search_open_result()}
                            </span>
                            <span className="flex items-center gap-1.5">
                                <Kbd>Esc</Kbd>
                                {m.search_close()}
                            </span>
                        </div>
                    </div>
                </Command>
            </CommandDialog>
            <IdeaCaptureDialog
                projectId={projectId}
                canEdit={projectRole === 'owner' || projectRole === 'editor'}
            />
        </>
    )
}

function ProjectScopeSwitch({
    checked,
    className,
    onCheckedChange,
}: {
    readonly checked: boolean
    readonly className?: string
    readonly onCheckedChange: (scope: 'all' | 'current') => void
}) {
    return (
        <label
            className={cn(
                'flex shrink-0 cursor-pointer items-center gap-2.5 text-xs whitespace-nowrap text-muted-foreground',
                className
            )}>
            <Switch
                className="bg-surface-selected data-checked:bg-foreground/35 dark:data-checked:bg-foreground/30 [&_[data-slot=switch-thumb]]:bg-white"
                checked={checked}
                onCheckedChange={value => onCheckedChange(value ? 'all' : 'current')}
            />
            {m.search_all_projects()}
        </label>
    )
}

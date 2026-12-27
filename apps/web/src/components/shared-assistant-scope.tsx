import { sharedAssistantMaxProjects } from '@postdot/core'
import { foldSearchText } from '@postdot/core/settings-search'
import { Button } from '@postdot/ui/components/button'
import { IconButton } from '@postdot/ui/components/icon-button'
import { Popover, PopoverContent, PopoverTrigger } from '@postdot/ui/components/popover'
import {
    Tooltip,
    TooltipContent,
    TooltipProvider,
    TooltipTrigger,
} from '@postdot/ui/components/tooltip'
import { cn } from '@postdot/ui/lib/utils'
import { AltArrowDownIcon } from '@solar-icons/react/linear/alt-arrow-down'
import { CheckIcon } from '@solar-icons/react/linear/check'
import { CloseIcon } from '@solar-icons/react/linear/close'
import { FolderIcon } from '@solar-icons/react/linear/folder'
import { HashtagIcon } from '@solar-icons/react/linear/hashtag'
import { InfoCircleIcon } from '@solar-icons/react/linear/info-circle'
import { LayersIcon } from '@solar-icons/react/linear/layers'
import { LockIcon } from '@solar-icons/react/linear/lock'
import { MagnifierIcon } from '@solar-icons/react/linear/magnifier'
import { useQuery } from '@tanstack/react-query'
import { useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'

import { useDashboardGlobal } from '@/lib/dashboard-context'
import { isRtlDocument } from '@/lib/locale-direction'
import { projectResourceQueries } from '@/lib/project-resources'
import { scopeProjects, type SharedScope } from '@/lib/shared-assistant'
import * as m from '@/paraglide/messages.js'

const scopes = {
    private: { label: m.shared_scope_private, Icon: LockIcon },
    project: { label: m.shared_scope_project, Icon: FolderIcon },
    channel: { label: m.shared_scope_channel, Icon: HashtagIcon },
    cross_project: { label: m.shared_scope_cross_project, Icon: LayersIcon },
}
type ScopeKind = keyof typeof scopes
const scopeKinds = Object.keys(scopes) as ScopeKind[]

export function SharedScopeLabel({ scope }: { readonly scope: SharedScope }) {
    const { projects } = useDashboardGlobal()
    const { label, Icon } = scopes[scope.kind]
    const { data } = useQuery({
        ...projectResourceQueries.channels(scope.kind === 'channel' ? scope.projectId : ''),
        enabled: scope.kind === 'channel',
    })
    const named = scopeProjects(scope).map(id => projects.find(project => project.id === id)?.name)
    const channel =
        scope.kind === 'channel'
            ? data?.channels.find(channel => channel.id === scope.channelId)?.name
            : undefined
    const text = (
        <span className="inline-flex max-w-full min-w-0 items-center gap-1.5">
            <Icon className="size-4 shrink-0" aria-hidden="true" />
            <span className="truncate">
                {scope.kind === 'private' ? (
                    label()
                ) : scope.kind === 'project' ? (
                    named[0] ? (
                        <bdi>{named[0]}</bdi>
                    ) : (
                        label()
                    )
                ) : scope.kind === 'channel' ? (
                    channel ? (
                        <bdi>
                            {channel}
                            {named[0] ? `, ${named[0]}` : ''}
                        </bdi>
                    ) : (
                        label()
                    )
                ) : (
                    m.shared_pill_project_count({
                        count: scope.projectIds.length,
                    })
                )}
            </span>
        </span>
    )
    if (scope.kind !== 'cross_project') return text
    return (
        <Popover>
            <PopoverTrigger
                render={
                    <button
                        type="button"
                        className="max-w-full min-w-0 cursor-pointer rounded-sm text-start">
                        {text}
                    </button>
                }
            />
            <PopoverContent align="start" className="max-h-64 w-56 overflow-y-auto p-3">
                <ul className="space-y-1 text-sm">
                    {named.map((name, index) => (
                        <li key={scope.projectIds[index]}>
                            {name ?? m.shared_project_unavailable()}
                        </li>
                    ))}
                </ul>
            </PopoverContent>
        </Popover>
    )
}

function scopesEqual(left: SharedScope, right: SharedScope) {
    if (left.kind !== right.kind) return false
    if (left.kind === 'private') return true
    if (left.kind === 'cross_project')
        return (
            right.kind === 'cross_project' &&
            left.projectIds.length === right.projectIds.length &&
            left.projectIds.every(id => right.projectIds.includes(id))
        )
    if (left.kind === 'project')
        return right.kind === 'project' && left.projectId === right.projectId
    return (
        right.kind === 'channel' &&
        left.projectId === right.projectId &&
        left.channelId === right.channelId
    )
}

export type SharedScopePillMode = 'draft' | 'existing-private' | 'existing-shared'
export type SharedScopePillPlacement = 'composer' | 'header'

/**
 * The conversation scope as one more composer dimension, chosen like the model: a quiet pill
 * in the composer toolbar opening a popover. The popover stages a scope, shows who could read
 * it in a short hint, and applies only on Done, Save or the new-conversation action.
 */
export function SharedScopePill({
    scope,
    projectId,
    mode,
    placement = 'composer',
    disabled = false,
    busy = false,
    onApply,
}: {
    readonly scope: SharedScope
    readonly projectId: string | null
    readonly mode: SharedScopePillMode
    readonly placement?: SharedScopePillPlacement
    readonly disabled?: boolean
    readonly busy?: boolean
    readonly onApply: (scope: SharedScope) => void
}) {
    const { projects } = useDashboardGlobal()
    const fallbackProjectId = useMemo(
        () =>
            projectId !== null && projects.some(project => project.id === projectId)
                ? projectId
                : (projects[0]?.id ?? ''),
        [projectId, projects]
    )
    const scopeChannelQuery = useQuery({
        ...projectResourceQueries.channels(scope.kind === 'channel' ? scope.projectId : ''),
        enabled: scope.kind === 'channel',
    })
    const [open, setOpen] = useState(false)
    const [staged, setStaged] = useState<SharedScope>(scope)
    const [search, setSearch] = useState('')
    const listboxId = useId()
    const optionRefs = useRef(new Map<ScopeKind, HTMLButtonElement>())
    const projectOptionRefs = useRef(new Map<string, HTMLButtonElement>())
    const channelOptionRefs = useRef(new Map<string, HTMLButtonElement>())
    const searchRef = useRef<HTMLInputElement>(null)
    const [composerOffset, setComposerOffset] = useState(8)

    const stagedProjectId =
        staged.kind === 'project' || staged.kind === 'channel'
            ? staged.projectId
            : staged.kind === 'cross_project'
              ? (staged.projectIds[0] ?? '')
              : fallbackProjectId
    const stagedChannelsQuery = useQuery({
        ...projectResourceQueries.channels(stagedProjectId),
        enabled: open && staged.kind === 'channel' && stagedProjectId !== '',
    })
    const stagedChannels = useMemo(
        () =>
            (stagedChannelsQuery.data?.channels ?? []).filter(
                channel => channel.state === 'active'
            ),
        [stagedChannelsQuery.data]
    )

    const projectName = (id: string) => projects.find(project => project.id === id)?.name
    const scopeChannelName =
        scope.kind === 'channel'
            ? scopeChannelQuery.data?.channels.find(channel => channel.id === scope.channelId)?.name
            : undefined
    const triggerText =
        scope.kind === 'private'
            ? scopes.private.label()
            : scope.kind === 'project'
              ? (projectName(scope.projectId) ?? scopes.project.label())
              : scope.kind === 'channel'
                ? (scopeChannelName ?? scopes.channel.label())
                : m.shared_pill_project_count({
                      count: scope.projectIds.length,
                  })
    const TriggerIcon = scopes[scope.kind].Icon

    const query = foldSearchText(search.trim())
    const matches = (name: string) => query === '' || foldSearchText(name).includes(query)
    const visibleProjects = projects.filter(project => matches(project.name))
    const visibleChannels = stagedChannels.filter(channel => matches(channel.name))

    const kindDisabled = (kind: ScopeKind) =>
        kind === 'cross_project'
            ? projects.length < 2
            : kind === 'private'
              ? false
              : projects.length === 0

    function chooseKind(kind: ScopeKind) {
        const stagedProject =
            staged.kind === 'project' || staged.kind === 'channel' ? staged.projectId : ''
        const baseProject = stagedProject || fallbackProjectId
        switch (kind) {
            case 'private':
                setStaged({ kind: 'private' })
                return
            case 'project':
                setStaged({ kind: 'project', projectId: baseProject })
                return
            case 'channel':
                setStaged({
                    kind: 'channel',
                    projectId: baseProject,
                    channelId:
                        staged.kind === 'channel' && staged.projectId === baseProject
                            ? staged.channelId
                            : '',
                })
                return
            case 'cross_project':
                setStaged({
                    kind: 'cross_project',
                    projectIds:
                        staged.kind === 'cross_project'
                            ? staged.projectIds
                            : baseProject
                              ? [baseProject]
                              : [],
                })
                return
        }
    }

    function handleKindKeyDown(event: KeyboardEvent<HTMLButtonElement>, kind: ScopeKind) {
        const enabledKinds = scopeKinds.filter(candidate => !kindDisabled(candidate))
        const index = enabledKinds.indexOf(kind)
        const rtl = isRtlDocument()
        const nextKey = rtl ? 'ArrowLeft' : 'ArrowRight'
        const prevKey = rtl ? 'ArrowRight' : 'ArrowLeft'
        let next: ScopeKind | undefined
        if (event.key === 'ArrowDown' || event.key === nextKey) next = enabledKinds[index + 1]
        else if (event.key === 'ArrowUp' || event.key === prevKey) next = enabledKinds[index - 1]
        else if (event.key === 'Home') next = enabledKinds[0]
        else if (event.key === 'End') next = enabledKinds[enabledKinds.length - 1]
        if (next === undefined) return
        event.preventDefault()
        chooseKind(next)
        optionRefs.current.get(next)?.focus()
    }

    function handleListKeyDown(
        event: KeyboardEvent<HTMLButtonElement>,
        ids: readonly string[],
        currentId: string,
        refs: Map<string, HTMLButtonElement>,
        select: (id: string) => void
    ) {
        const index = ids.indexOf(currentId)
        const rtl = isRtlDocument()
        const nextKey = rtl ? 'ArrowLeft' : 'ArrowRight'
        const prevKey = rtl ? 'ArrowRight' : 'ArrowLeft'
        let next: string | undefined
        if (event.key === 'ArrowDown' || event.key === nextKey) next = ids[index + 1]
        else if (event.key === 'ArrowUp' || event.key === prevKey) next = ids[index - 1]
        else if (event.key === 'Home') next = ids[0]
        else if (event.key === 'End') next = ids[ids.length - 1]
        if (next === undefined) return
        event.preventDefault()
        select(next)
        refs.get(next)?.focus()
    }

    function chooseProject(id: string) {
        if (staged.kind === 'project') setStaged({ kind: 'project', projectId: id })
        else if (staged.kind === 'channel')
            setStaged({
                kind: 'channel',
                projectId: id,
                channelId: staged.projectId === id ? staged.channelId : '',
            })
    }

    function toggleProject(id: string) {
        if (staged.kind !== 'cross_project') return
        const selected = staged.projectIds.includes(id)
        if (!selected && staged.projectIds.length >= sharedAssistantMaxProjects) return
        setStaged({
            kind: 'cross_project',
            projectIds: selected
                ? staged.projectIds.filter(candidate => candidate !== id)
                : [...staged.projectIds, id],
        })
    }

    const equal = scopesEqual(staged, scope)
    const visibleLines: Record<ScopeKind, () => string> = {
        private: m.shared_visible_private,
        project: m.shared_visible_project,
        channel: m.shared_visible_channel,
        cross_project: m.shared_visible_cross,
    }
    let infoText: string | undefined
    if (mode === 'existing-private' && staged.kind !== 'private') {
        infoText = m.shared_private_stays_private()
    } else if (mode === 'existing-shared' && !equal) {
        const leftBehind = scopeProjects(scope).filter(
            project => !scopeProjects(staged).includes(project)
        )
        if (leftBehind.length > 0)
            infoText = m.shared_left_behind({
                projects: leftBehind
                    .map(project => projectName(project) ?? m.shared_project_unavailable())
                    .join(', '),
            })
    } else if (mode === 'draft' && staged.kind !== 'private') {
        infoText = m.shared_audience_history()
    }
    const invalidReason =
        staged.kind === 'cross_project' && staged.projectIds.length < 2
            ? m.shared_select_two_projects()
            : staged.kind === 'channel' && staged.channelId === ''
              ? m.shared_pick_channel()
              : undefined
    // A changed shared scope only narrows through the stored scope history, so the
    // primary line states that intersection instead of the staged scope alone.
    const hintLine =
        mode === 'existing-shared' && !equal
            ? m.shared_audience_intersection() + (invalidReason ? ' ' + invalidReason : '')
            : (invalidReason ??
              (staged.kind === 'cross_project'
                  ? `${visibleLines.cross_project()} ${m.shared_project_cap({
                        count: staged.projectIds.length,
                        max: sharedAssistantMaxProjects,
                    })}`
                  : visibleLines[staged.kind]()))

    const applyLabel = equal
        ? m.common_done()
        : mode === 'existing-shared'
          ? m.common_save()
          : staged.kind === 'private'
            ? m.common_done()
            : m.shared_start_shared()
    const applyDisabled =
        busy || disabled || !scopeReady(staged) || (mode === 'existing-shared' && equal)

    const rowClass =
        'flex w-full items-center gap-2 rounded-[8px] px-2.5 py-1.5 text-start text-sm text-foreground transition-colors hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 aria-checked:bg-surface-hover'

    return (
        <Popover
            open={open}
            onOpenChange={next => {
                if (next) {
                    setStaged(scope)
                    setSearch('')
                    if (placement === 'composer') {
                        const trigger = document.querySelector<HTMLElement>(
                            '[data-assistant-scope-trigger="true"]'
                        )
                        const field = trigger?.closest<HTMLElement>(
                            '[data-assistant-composer-field]'
                        )
                        if (trigger && field) {
                            const gap =
                                trigger.getBoundingClientRect().top -
                                field.getBoundingClientRect().top +
                                8
                            setComposerOffset(Math.min(280, Math.max(8, gap)))
                        }
                    }
                }
                setOpen(next)
            }}>
            <PopoverTrigger
                render={
                    <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={disabled || busy}
                        data-assistant-scope-trigger="true"
                        aria-label={m.shared_scope_toggle({ scope: triggerText })}
                        className="h-8 max-w-36 gap-1.5 rounded-md px-2 text-xs font-medium text-foreground hover:bg-surface-hover aria-expanded:bg-surface-hover sm:max-w-48 dark:hover:bg-surface-hover"
                    />
                }>
                <TriggerIcon aria-hidden="true" className="size-4 shrink-0" />
                <span className="min-w-0 truncate @max-[340px]/composer:sr-only">
                    {triggerText}
                </span>
                <AltArrowDownIcon
                    aria-hidden="true"
                    className="size-3 shrink-0 text-muted-foreground/75"
                />
            </PopoverTrigger>
            <PopoverContent
                side={placement === 'header' ? 'bottom' : 'top'}
                align="start"
                sideOffset={placement === 'header' ? 8 : composerOffset}
                padded={false}
                aria-label={m.shared_scope_label()}
                className="flex max-h-[min(30rem,calc(100dvh-5rem))] w-[min(20rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-lg">
                <div
                    role="radiogroup"
                    aria-label={m.shared_scope_label()}
                    className="shrink-0 p-1.5">
                    {scopeKinds.map(kind => {
                        const { Icon, label } = scopes[kind]
                        const checked = staged.kind === kind
                        return (
                            <button
                                key={kind}
                                ref={element => {
                                    if (element) optionRefs.current.set(kind, element)
                                    else optionRefs.current.delete(kind)
                                }}
                                type="button"
                                role="radio"
                                aria-checked={checked}
                                tabIndex={checked ? 0 : -1}
                                disabled={kindDisabled(kind)}
                                className={rowClass}
                                onClick={() => chooseKind(kind)}
                                onKeyDown={event => handleKindKeyDown(event, kind)}>
                                <Icon
                                    aria-hidden="true"
                                    className="size-4 shrink-0 text-muted-foreground"
                                />
                                <span className="min-w-0 flex-1 truncate">{label()}</span>
                                {checked ? (
                                    <CheckIcon aria-hidden="true" className="size-4 shrink-0" />
                                ) : null}
                            </button>
                        )
                    })}
                </div>
                {staged.kind !== 'private' ? (
                    <div className="mt-1 flex min-h-0 flex-col">
                        <div className="flex shrink-0 items-center gap-2 px-4 py-2">
                            <MagnifierIcon
                                aria-hidden="true"
                                className="size-4 shrink-0 text-muted-foreground"
                            />
                            <input
                                ref={searchRef}
                                type="search"
                                aria-label={
                                    staged.kind === 'channel'
                                        ? m.shared_search_channels()
                                        : m.shared_search_projects()
                                }
                                placeholder={
                                    staged.kind === 'channel'
                                        ? m.shared_search_channels()
                                        : m.shared_search_projects()
                                }
                                value={search}
                                onChange={event => setSearch(event.target.value)}
                                className="h-6 w-full min-w-0 bg-transparent text-sm outline-none placeholder:text-muted-foreground [&::-moz-search-clear]:hidden [&::-webkit-search-cancel-button]:hidden"
                            />
                            {search !== '' ? (
                                <IconButton
                                    type="button"
                                    variant="ghost"
                                    size="icon-xs"
                                    label={m.common_clear()}
                                    className="shrink-0 rounded-md text-muted-foreground hover:bg-surface-hover hover:text-foreground"
                                    onClick={() => {
                                        setSearch('')
                                        searchRef.current?.focus()
                                    }}>
                                    <CloseIcon aria-hidden="true" className="size-3.5" />
                                </IconButton>
                            ) : null}
                        </div>
                        <div id={listboxId} className="min-h-0 overflow-y-auto px-1.5 pb-1.5">
                            {staged.kind === 'cross_project' ? (
                                <div
                                    role="group"
                                    aria-label={m.shared_scope_cross_project()}
                                    className="space-y-0.5">
                                    {visibleProjects.map(project => {
                                        const checked = staged.projectIds.includes(project.id)
                                        const atCap =
                                            staged.projectIds.length >=
                                                sharedAssistantMaxProjects && !checked
                                        return (
                                            <button
                                                key={project.id}
                                                type="button"
                                                role="checkbox"
                                                aria-checked={checked}
                                                disabled={atCap}
                                                className={rowClass}
                                                onClick={() => toggleProject(project.id)}>
                                                <span
                                                    aria-hidden="true"
                                                    className={cn(
                                                        'flex size-4 shrink-0 items-center justify-center rounded-[4px] border',
                                                        checked
                                                            ? 'border-transparent bg-surface-selected text-foreground'
                                                            : 'border-border bg-transparent'
                                                    )}>
                                                    {checked ? (
                                                        <CheckIcon className="size-3" />
                                                    ) : null}
                                                </span>
                                                <span className="min-w-0 flex-1 truncate">
                                                    <bdi>{project.name}</bdi>
                                                </span>
                                            </button>
                                        )
                                    })}
                                    {visibleProjects.length === 0 ? (
                                        <p className="px-2.5 py-1.5 text-sm text-muted-foreground">
                                            {m.shared_search_no_projects()}
                                        </p>
                                    ) : null}
                                </div>
                            ) : (
                                <>
                                    <div
                                        role="radiogroup"
                                        aria-label={m.shared_scope_project()}
                                        className="space-y-0.5">
                                        {visibleProjects.map((project, index) => {
                                            const checked = stagedProjectId === project.id
                                            return (
                                                <button
                                                    key={project.id}
                                                    ref={element => {
                                                        if (element)
                                                            projectOptionRefs.current.set(
                                                                project.id,
                                                                element
                                                            )
                                                        else
                                                            projectOptionRefs.current.delete(
                                                                project.id
                                                            )
                                                    }}
                                                    type="button"
                                                    role="radio"
                                                    aria-checked={checked}
                                                    tabIndex={
                                                        checked ||
                                                        (index === 0 &&
                                                            !visibleProjects.some(
                                                                item => item.id === stagedProjectId
                                                            ))
                                                            ? 0
                                                            : -1
                                                    }
                                                    className={rowClass}
                                                    onClick={() => chooseProject(project.id)}
                                                    onKeyDown={event =>
                                                        handleListKeyDown(
                                                            event,
                                                            visibleProjects.map(item => item.id),
                                                            project.id,
                                                            projectOptionRefs.current,
                                                            chooseProject
                                                        )
                                                    }>
                                                    <FolderIcon
                                                        aria-hidden="true"
                                                        className="size-4 shrink-0 text-muted-foreground"
                                                    />
                                                    <span className="min-w-0 flex-1 truncate">
                                                        <bdi>{project.name}</bdi>
                                                    </span>
                                                    {checked ? (
                                                        <CheckIcon
                                                            aria-hidden="true"
                                                            className="size-4 shrink-0"
                                                        />
                                                    ) : null}
                                                </button>
                                            )
                                        })}
                                        {visibleProjects.length === 0 ? (
                                            <p className="px-2.5 py-1.5 text-sm text-muted-foreground">
                                                {m.shared_search_no_projects()}
                                            </p>
                                        ) : null}
                                    </div>
                                    {staged.kind === 'channel' ? (
                                        <div
                                            role="radiogroup"
                                            aria-label={m.shared_scope_channel()}
                                            className="mt-2 space-y-0.5">
                                            {stagedChannelsQuery.isPending &&
                                            stagedProjectId !== '' ? (
                                                <p
                                                    role="status"
                                                    className="px-2.5 py-1.5 text-sm text-muted-foreground">
                                                    {m.common_loading()}
                                                </p>
                                            ) : null}
                                            {visibleChannels.map((channel, index) => {
                                                const checked = staged.channelId === channel.id
                                                return (
                                                    <button
                                                        key={channel.id}
                                                        ref={element => {
                                                            if (element)
                                                                channelOptionRefs.current.set(
                                                                    channel.id,
                                                                    element
                                                                )
                                                            else
                                                                channelOptionRefs.current.delete(
                                                                    channel.id
                                                                )
                                                        }}
                                                        type="button"
                                                        role="radio"
                                                        aria-checked={checked}
                                                        tabIndex={
                                                            checked ||
                                                            (index === 0 &&
                                                                !visibleChannels.some(
                                                                    item =>
                                                                        item.id === staged.channelId
                                                                ))
                                                                ? 0
                                                                : -1
                                                        }
                                                        className={rowClass}
                                                        onClick={() =>
                                                            setStaged({
                                                                kind: 'channel',
                                                                projectId: stagedProjectId,
                                                                channelId: channel.id,
                                                            })
                                                        }
                                                        onKeyDown={event =>
                                                            handleListKeyDown(
                                                                event,
                                                                visibleChannels.map(
                                                                    item => item.id
                                                                ),
                                                                channel.id,
                                                                channelOptionRefs.current,
                                                                id =>
                                                                    setStaged({
                                                                        kind: 'channel',
                                                                        projectId: stagedProjectId,
                                                                        channelId: id,
                                                                    })
                                                            )
                                                        }>
                                                        <HashtagIcon
                                                            aria-hidden="true"
                                                            className="size-4 shrink-0 text-muted-foreground"
                                                        />
                                                        <span className="min-w-0 flex-1 truncate">
                                                            <bdi>{channel.name}</bdi>
                                                        </span>
                                                        {checked ? (
                                                            <CheckIcon
                                                                aria-hidden="true"
                                                                className="size-4 shrink-0"
                                                            />
                                                        ) : null}
                                                    </button>
                                                )
                                            })}
                                            {!stagedChannelsQuery.isPending &&
                                            visibleChannels.length === 0 ? (
                                                <p className="px-2.5 py-1.5 text-sm text-muted-foreground">
                                                    {m.shared_search_no_channels()}
                                                </p>
                                            ) : null}
                                        </div>
                                    ) : null}
                                </>
                            )}
                        </div>
                    </div>
                ) : null}
                <div className="flex shrink-0 items-start gap-1 px-4 pt-2 text-xs text-muted-foreground">
                    <p className="min-w-0 flex-1">{hintLine}</p>
                    {infoText ? (
                        <TooltipProvider delay={450}>
                            <Tooltip>
                                <TooltipTrigger
                                    render={
                                        <IconButton
                                            type="button"
                                            variant="ghost"
                                            size="icon-xs"
                                            tooltip={false}
                                            label={m.shared_scope_info()}
                                            className="shrink-0 rounded-md text-muted-foreground hover:bg-surface-hover hover:text-foreground"
                                        />
                                    }>
                                    <InfoCircleIcon aria-hidden="true" className="size-4" />
                                </TooltipTrigger>
                                <TooltipContent side="top" className="max-w-64">
                                    {infoText}
                                </TooltipContent>
                            </Tooltip>
                        </TooltipProvider>
                    ) : null}
                </div>
                <div className="flex shrink-0 items-center justify-end gap-2 px-1.5 py-2">
                    <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={busy}
                        onClick={() => setOpen(false)}>
                        {m.common_cancel()}
                    </Button>
                    <Button
                        type="button"
                        size="sm"
                        disabled={applyDisabled}
                        onClick={() => {
                            if (!equal) onApply(staged)
                            setOpen(false)
                        }}>
                        {applyLabel}
                    </Button>
                </div>
            </PopoverContent>
        </Popover>
    )
}

export function scopeReady(scope: SharedScope) {
    return scope.kind === 'cross_project'
        ? scope.projectIds.length > 1
        : scope.kind === 'channel'
          ? scope.projectId !== '' && scope.channelId !== ''
          : scope.kind === 'project'
            ? scope.projectId !== ''
            : true
}

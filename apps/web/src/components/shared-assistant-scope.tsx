import { sharedAssistantMaxProjects } from '@postdot/core'
import { Button } from '@postdot/ui/components/button'
import { Popover, PopoverContent, PopoverTrigger } from '@postdot/ui/components/popover'
import { FolderIcon } from '@solar-icons/react/linear/folder'
import { HashtagIcon } from '@solar-icons/react/linear/hashtag'
import { LayersIcon } from '@solar-icons/react/linear/layers'
import { LockIcon } from '@solar-icons/react/linear/lock'
import { useQuery } from '@tanstack/react-query'
import { useId, useState } from 'react'

import { useDashboardGlobal } from '@/lib/dashboard-context'
import { projectResourceQueries } from '@/lib/project-resources'
import { scopeProjects, type SharedScope } from '@/lib/shared-assistant'
import * as m from '@/paraglide/messages.js'

const scopes = {
    private: { label: m.shared_scope_private, Icon: LockIcon },
    project: { label: m.shared_scope_project, Icon: FolderIcon },
    channel: { label: m.shared_scope_channel, Icon: HashtagIcon },
    cross_project: { label: m.shared_scope_cross_project, Icon: LayersIcon },
}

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
        <span className="inline-flex min-w-0 items-center gap-1.5">
            <Icon className="size-4 shrink-0" aria-hidden="true" />
            <span className="truncate">
                {scope.kind === 'cross_project'
                    ? m.shared_scope_count({ count: scope.projectIds.length })
                    : label()}
                {scope.kind !== 'cross_project' && named[0] ? (
                    <>
                        {' '}
                        · <bdi>{named[0]}</bdi>
                    </>
                ) : null}
                {channel ? (
                    <>
                        {' '}
                        · <bdi>{channel}</bdi>
                    </>
                ) : null}
            </span>
        </span>
    )
    if (scope.kind !== 'cross_project') return text
    return (
        <Popover>
            <PopoverTrigger
                render={
                    <button type="button" className="min-w-0 cursor-pointer rounded-sm text-left">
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

export function SharedScopePicker({
    scope,
    onChange,
    projectId,
    compact = false,
}: {
    readonly scope: SharedScope
    readonly onChange: (scope: SharedScope) => void
    readonly projectId: string | null
    readonly compact?: boolean
}) {
    const { projects } = useDashboardGlobal()
    const project =
        scope.kind === 'channel' || scope.kind === 'project'
            ? scope.projectId
            : (projects.find(candidate => candidate.id === projectId)?.id ?? projects[0]?.id ?? '')
    const { data } = useQuery({
        ...projectResourceQueries.channels(project),
        enabled: scope.kind === 'channel' && project !== '',
    })
    const channels = data?.channels.filter(channel => channel.state === 'active') ?? []
    const id = useId()
    const [expanded, setExpanded] = useState(!compact || scope.kind !== 'private')
    const descriptions = {
        private: m.shared_audience_private,
        project: m.shared_audience_project,
        channel: m.shared_audience_channel,
        cross_project: m.shared_audience_cross,
    }

    const currentLabel =
        scope.kind === 'cross_project'
            ? m.shared_scope_count({ count: scope.projectIds.length })
            : scopes[scope.kind].label()
    const CurrentIcon = scopes[scope.kind].Icon
    return (
        <div className="grid gap-2 text-sm">
            {compact ? (
                <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="w-fit"
                    aria-label={m.shared_scope_toggle({ scope: currentLabel })}
                    aria-expanded={expanded}
                    aria-controls={id}
                    onClick={() => setExpanded(!expanded)}>
                    <CurrentIcon aria-hidden="true" />
                    {currentLabel}
                </Button>
            ) : null}
            {compact && !expanded ? (
                <p className="text-muted-foreground">{descriptions[scope.kind]()}</p>
            ) : null}
            <div id={id} hidden={!expanded} className="space-y-2">
                <fieldset className="flex flex-wrap gap-1">
                    <legend className="sr-only">{m.shared_scope_label()}</legend>
                    {(Object.keys(scopes) as (keyof typeof scopes)[]).map(kind => {
                        const { Icon, label } = scopes[kind]
                        return (
                            <label
                                key={kind}
                                className="flex cursor-pointer items-center gap-1.5 rounded-md bg-surface-inset px-2 py-1.5 has-checked:bg-accent has-disabled:cursor-not-allowed has-disabled:opacity-50 has-focus-visible:outline-2">
                                <input
                                    type="radio"
                                    name={id}
                                    className="sr-only"
                                    checked={scope.kind === kind}
                                    disabled={
                                        kind === 'cross_project'
                                            ? projects.length < 2
                                            : kind !== 'private' && !project
                                    }
                                    onChange={() => {
                                        switch (kind) {
                                            case 'private':
                                                onChange({ kind })
                                                break
                                            case 'project':
                                                onChange({ kind, projectId: project })
                                                break
                                            case 'channel':
                                                onChange({
                                                    kind,
                                                    projectId: project,
                                                    channelId: '',
                                                })
                                                break
                                            case 'cross_project':
                                                onChange({
                                                    kind,
                                                    projectIds: project ? [project] : [],
                                                })
                                                break
                                        }
                                    }}
                                />
                                <Icon aria-hidden="true" className="size-4" />
                                {label()}
                            </label>
                        )
                    })}
                </fieldset>
                {scope.kind === 'project' || scope.kind === 'channel' ? (
                    <div className="flex flex-wrap gap-2">
                        <select
                            aria-label={m.shared_scope_project()}
                            value={project}
                            className="max-w-full rounded-md bg-surface-inset p-2"
                            onChange={event =>
                                onChange(
                                    scope.kind === 'project'
                                        ? { kind: 'project', projectId: event.target.value }
                                        : {
                                              kind: 'channel',
                                              projectId: event.target.value,
                                              channelId: '',
                                          }
                                )
                            }>
                            {projects.map(entry => (
                                <option key={entry.id} value={entry.id}>
                                    {entry.name}
                                </option>
                            ))}
                        </select>
                        {scope.kind === 'channel' ? (
                            <select
                                aria-label={m.shared_scope_channel()}
                                value={scope.channelId}
                                className="max-w-full rounded-md bg-surface-inset p-2"
                                onChange={event =>
                                    onChange({ ...scope, channelId: event.target.value })
                                }>
                                <option value="">{m.shared_pick_channel()}</option>
                                {channels.map(entry => (
                                    <option key={entry.id} value={entry.id}>
                                        {entry.name}
                                    </option>
                                ))}
                            </select>
                        ) : null}
                    </div>
                ) : null}
                {scope.kind === 'cross_project' ? (
                    <fieldset className="flex max-h-36 flex-wrap gap-x-3 gap-y-2 overflow-auto">
                        <legend className="sr-only">{m.shared_scope_cross_project()}</legend>
                        {projects.map(entry => (
                            <label
                                key={entry.id}
                                className="flex min-w-0 items-center gap-1.5 has-disabled:cursor-not-allowed has-disabled:opacity-50">
                                <input
                                    type="checkbox"
                                    checked={scope.projectIds.includes(entry.id)}
                                    disabled={
                                        scope.projectIds.length >= sharedAssistantMaxProjects &&
                                        !scope.projectIds.includes(entry.id)
                                    }
                                    onChange={event =>
                                        onChange({
                                            ...scope,
                                            projectIds: event.target.checked
                                                ? [...scope.projectIds, entry.id]
                                                : scope.projectIds.filter(id => id !== entry.id),
                                        })
                                    }
                                />
                                <span className="break-all">{entry.name}</span>
                            </label>
                        ))}
                    </fieldset>
                ) : null}
                {scope.kind === 'cross_project' ? (
                    <p className="text-muted-foreground">
                        {m.shared_project_cap({
                            count: scope.projectIds.length,
                            max: sharedAssistantMaxProjects,
                        })}
                    </p>
                ) : null}
                <p className="text-muted-foreground">{descriptions[scope.kind]()}</p>
                {scope.kind !== 'private' ? (
                    <p className="text-muted-foreground">{m.shared_audience_history()}</p>
                ) : null}
            </div>
        </div>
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

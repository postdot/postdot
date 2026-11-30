// cspell:ignore kimi deepseek
import { Button } from '@postdot/ui/components/button'
import { Popover, PopoverContent, PopoverTrigger } from '@postdot/ui/components/popover'
import { cn } from '@postdot/ui/lib/utils'
import { AltArrowDownIcon } from '@solar-icons/react/linear/alt-arrow-down'
import { CheckIcon } from '@solar-icons/react/linear/check'
import { CpuIcon } from '@solar-icons/react/linear/cpu'
import { MagnifierIcon } from '@solar-icons/react/linear/magnifier'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'

import {
    AssistantConnectionDialog,
    type AssistantConnection,
} from '@/components/assistant-connection-dialog'
import { useAssistantWorkspace } from '@/components/assistant-workspace-context'
import { api } from '@/lib/api'
import {
    assistantConnectionDisplayName,
    type AssistantModel,
    type AssistantPickerConnection,
    type AssistantReasoningLevel,
} from '@/lib/assistant-history'
import { useDashboardGlobal } from '@/lib/dashboard-context'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

interface FlattenedOption {
    readonly key: string
    readonly connectionId: string
    readonly connectionName: string
    readonly model: AssistantModel
}

function reasoningLabel(level: AssistantReasoningLevel | null): string {
    switch (level) {
        case null:
            return m.assistant_reasoning_default()
        case 'off':
            return m.assistant_reasoning_off()
        case 'minimal':
            return m.assistant_reasoning_minimal()
        case 'low':
            return m.assistant_reasoning_low()
        case 'medium':
            return m.assistant_reasoning_medium()
        case 'high':
            return m.assistant_reasoning_high()
        case 'xhigh':
            return m.assistant_reasoning_xhigh()
        case 'max':
            return m.assistant_reasoning_max()
    }
}

const modelMarks = import.meta.glob<string>('../assets/assistant-models/*.svg', {
    eager: true,
    import: 'default',
    query: '?url',
})

function modelLabel(model: AssistantModel, provider: AssistantPickerConnection['provider']) {
    const bareId = provider === 'openrouter' ? model.id.replace(/:free$/, '') : model.id
    const name = model.name?.replace(/\s*\((?:free)\)\s*$/i, '')
    if (name && name !== bareId && name !== model.id) return name
    if (provider !== 'openrouter' || !bareId.includes('/')) return bareId
    return (bareId.split('/')[1] ?? bareId)
        .replaceAll('-', ' ')
        .replace(
            /\b(ernie|gpt|kimi|llama|preview|flash|mini|instruct|gemini|claude|qwen|deepseek)\b/gi,
            word =>
                /^(ernie|gpt)$/i.test(word)
                    ? word.toUpperCase()
                    : word[0]!.toUpperCase() + word.slice(1)
        )
}

function ModelMark({
    connection,
    model,
}: {
    readonly connection: AssistantPickerConnection | undefined
    readonly model: string | undefined
}) {
    const provider = connection?.provider
    const author = provider === 'openrouter' ? model?.split('/')[0] : undefined
    const brand =
        provider === 'openai-compatible' && /\bollama\b/i.test(connection?.label ?? '')
            ? 'ollama'
            : provider
    const mark =
        modelMarks[`../assets/assistant-models/${author === 'meta-llama' ? 'meta' : author}.svg`] ??
        modelMarks[`../assets/assistant-models/${brand}.svg`]
    if (!mark)
        return <CpuIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
    return (
        <span
            aria-hidden="true"
            className="size-4 shrink-0 bg-current"
            style={{ mask: `url("${mark}") center / contain no-repeat` }}
        />
    )
}

function FreeBadge() {
    return (
        <span className="shrink-0 rounded-sm bg-surface-inset px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
            {m.assistant_model_free()}
        </span>
    )
}

const reasoningOrder: readonly AssistantReasoningLevel[] = [
    'off',
    'minimal',
    'low',
    'medium',
    'high',
    'xhigh',
    'max',
]

function reasoningDescription(level: AssistantReasoningLevel | null): string {
    const descriptions = {
        off: m.assistant_reasoning_help_off,
        minimal: m.assistant_reasoning_help_minimal,
        low: m.assistant_reasoning_help_low,
        medium: m.assistant_reasoning_help_medium,
        high: m.assistant_reasoning_help_high,
        xhigh: m.assistant_reasoning_help_xhigh,
        max: m.assistant_reasoning_help_max,
    }
    return level === null ? m.assistant_reasoning_help_default() : descriptions[level]()
}

export function AssistantModelPicker({
    connections,
    connectionId,
    modelId,
    reasoningLevel,
    disabled,
    onSelectModel,
    onSelectReasoning,
}: {
    readonly connections: readonly AssistantPickerConnection[]
    readonly connectionId: string
    readonly modelId: string | undefined
    readonly reasoningLevel: AssistantReasoningLevel | null
    readonly disabled?: boolean
    readonly onSelectModel: (selection: {
        readonly connectionId: string
        readonly model: string
    }) => void
    readonly onSelectReasoning: (level: AssistantReasoningLevel | null) => void
}) {
    useLanguage()
    const { isInstanceAdmin, session } = useDashboardGlobal()
    const queryClient = useQueryClient()
    const settingsKey = ['assistant-picker-settings', session.user.id] as const
    const { refreshStatus } = useAssistantWorkspace()
    const listboxId = useId()
    const reasoningHintId = useId()
    const [managing, setManaging] = useState(false)
    const [editing, setEditing] = useState<AssistantConnection | null>()
    const settings = useQuery({
        queryKey: settingsKey,
        queryFn: () => api.getAssistantSettings(),
        enabled: isInstanceAdmin && managing,
    })
    function openConnection(connection: AssistantConnection | null) {
        setManaging(false)
        setOpen(false)
        setEditing(connection)
    }
    const [open, setOpen] = useState(false)
    const [search, setSearch] = useState('')
    const [providerFilter, setProviderFilter] = useState<string | null>(null)
    const [highlightedIndex, setHighlightedIndex] = useState(0)
    const searchInputRef = useRef<HTMLInputElement>(null)
    const optionRefs = useRef(new Map<string, HTMLButtonElement>())

    const compatibleLabel = m.assistant_settings_provider_compatible()

    const namedConnections = useMemo(
        () =>
            connections.map(connection => ({
                ...connection,
                displayName: assistantConnectionDisplayName(connection, compatibleLabel),
            })),
        [connections, compatibleLabel]
    )

    const currentConnection = useMemo(() => {
        if (modelId === undefined) return undefined
        return namedConnections.find(
            item =>
                (connectionId === '' || item.id === connectionId) &&
                item.models.some(candidate => candidate.id === modelId)
        )
    }, [namedConnections, connectionId, modelId])

    const currentModel = useMemo(
        () => currentConnection?.models.find(item => item.id === modelId),
        [currentConnection, modelId]
    )

    const visibleGroups = useMemo(() => {
        const query = search.trim().toLowerCase()
        const scoped =
            providerFilter === null
                ? namedConnections
                : namedConnections.filter(item => item.id === providerFilter)
        return scoped
            .map(connection => ({
                connection,
                models: connection.models.filter(model => {
                    if (query === '') return true
                    return (
                        model.id.toLowerCase().includes(query) ||
                        modelLabel(model, connection.provider).toLowerCase().includes(query) ||
                        (model.note?.toLowerCase().includes(query) ?? false) ||
                        connection.displayName.toLowerCase().includes(query)
                    )
                }),
            }))
            .filter(group => group.models.length > 0)
    }, [namedConnections, providerFilter, search])

    const flatOptions = useMemo<FlattenedOption[]>(
        () =>
            visibleGroups.flatMap(group =>
                group.models.map(model => ({
                    key: `${group.connection.id}\0${model.id}`,
                    connectionId: group.connection.id,
                    connectionName: group.connection.displayName,
                    model,
                }))
            ),
        [visibleGroups]
    )

    useEffect(() => {
        if (!open) return
        setSearch('')
        setProviderFilter(null)
        const selectedIndex = namedConnections
            .flatMap(connection =>
                connection.models.map(model => ({
                    connectionId: connection.id,
                    modelId: model.id,
                }))
            )
            .findIndex(
                item =>
                    item.modelId === modelId &&
                    (connectionId === '' || item.connectionId === connectionId)
            )
        setHighlightedIndex(selectedIndex >= 0 ? selectedIndex : 0)
        const timer = window.setTimeout(() => searchInputRef.current?.focus(), 0)
        return () => window.clearTimeout(timer)
    }, [open])

    useEffect(() => {
        setHighlightedIndex(current =>
            flatOptions.length === 0 ? 0 : Math.min(current, flatOptions.length - 1)
        )
    }, [flatOptions.length])

    useEffect(() => {
        const active = flatOptions[highlightedIndex]
        if (!active) return
        optionRefs.current.get(active.key)?.scrollIntoView({ block: 'nearest' })
    }, [highlightedIndex, flatOptions])

    function selectOption(option: FlattenedOption) {
        onSelectModel({ connectionId: option.connectionId, model: option.model.id })
        setOpen(false)
    }

    function handleSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
        if (event.key === 'ArrowDown') {
            event.preventDefault()
            if (flatOptions.length > 0) {
                setHighlightedIndex(index => (index + 1) % flatOptions.length)
            }
            return
        }
        if (event.key === 'ArrowUp') {
            event.preventDefault()
            if (flatOptions.length > 0) {
                setHighlightedIndex(index => (index - 1 + flatOptions.length) % flatOptions.length)
            }
            return
        }
        if (event.key === 'Home') {
            event.preventDefault()
            setHighlightedIndex(0)
            return
        }
        if (event.key === 'End') {
            event.preventDefault()
            setHighlightedIndex(Math.max(0, flatOptions.length - 1))
            return
        }
        if (event.key === 'Enter') {
            const active = flatOptions[highlightedIndex]
            if (active) {
                event.preventDefault()
                selectOption(active)
            }
            return
        }
        if (event.key === 'Escape') {
            event.preventDefault()
            setOpen(false)
        }
    }

    const totalModels = useMemo(
        () => namedConnections.reduce((sum, item) => sum + item.models.length, 0),
        [namedConnections]
    )
    const showProviderRail = namedConnections.length > 1
    const activeOption = flatOptions[highlightedIndex]
    const activeOptionId = activeOption ? `${listboxId}-${highlightedIndex}` : undefined
    const reasoningLevels = currentModel?.reasoningLevels ?? []
    const triggerModelLabel =
        currentModel && currentConnection
            ? modelLabel(currentModel, currentConnection.provider)
            : modelId || m.assistant_pick_model()
    const activeReasoningSuffix = reasoningLevels.length > 0 ? reasoningLabel(reasoningLevel) : null

    let flatCursor = 0
    const manageId = `${listboxId}-manage`

    const picker = (
        <Popover
            open={open}
            onOpenChange={next => {
                setOpen(next)
                if (!next) setManaging(false)
            }}>
            <PopoverTrigger
                render={
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={disabled}
                        className="h-8 max-w-56 gap-1.5 px-2.5 text-xs font-medium"
                    />
                }>
                <span className="sr-only">{m.assistant_pick_model()}: </span>
                <ModelMark connection={currentConnection} model={modelId} />
                <span className="min-w-0 truncate">{triggerModelLabel}</span>
                {currentConnection?.provider === 'openrouter' && modelId?.endsWith(':free') ? (
                    <FreeBadge />
                ) : null}
                {activeReasoningSuffix ? (
                    <span className="shrink-0 text-muted-foreground">
                        · {activeReasoningSuffix}
                    </span>
                ) : null}
                <AltArrowDownIcon
                    aria-hidden="true"
                    className="size-3.5 shrink-0 text-muted-foreground"
                />
            </PopoverTrigger>
            <PopoverContent
                side="top"
                align="start"
                padded={false}
                className={cn(
                    'flex flex-col overflow-y-auto',
                    showProviderRail
                        ? 'w-[min(30rem,calc(100vw-1.5rem))]'
                        : 'w-[min(22rem,calc(100vw-1.5rem))]'
                )}>
                <div className={cn('flex shrink-0 flex-col', showProviderRail && 'sm:flex-row')}>
                    {showProviderRail ? (
                        <>
                            {/* Narrow viewport: compact horizontal provider filter chips */}
                            <div
                                role="tablist"
                                aria-label={m.assistant_connections_title()}
                                className="flex gap-1 overflow-x-auto border-b border-border p-1.5 sm:hidden">
                                <button
                                    type="button"
                                    role="tab"
                                    aria-selected={providerFilter === null}
                                    onClick={() => {
                                        setProviderFilter(null)
                                        setHighlightedIndex(0)
                                    }}
                                    className={cn(
                                        'shrink-0 rounded-md px-2 py-1 text-xs transition-colors',
                                        providerFilter === null
                                            ? 'bg-surface-selected font-medium text-foreground'
                                            : 'text-muted-foreground hover:bg-surface-hover hover:text-foreground'
                                    )}>
                                    {m.assistant_all_providers()}
                                </button>
                                {namedConnections.map(connection => (
                                    <button
                                        key={connection.id}
                                        type="button"
                                        role="tab"
                                        aria-selected={providerFilter === connection.id}
                                        onClick={() => {
                                            setProviderFilter(connection.id)
                                            setHighlightedIndex(0)
                                        }}
                                        className={cn(
                                            'max-w-36 shrink-0 truncate rounded-md px-2 py-1 text-xs transition-colors',
                                            providerFilter === connection.id
                                                ? 'bg-surface-selected font-medium text-foreground'
                                                : 'text-muted-foreground hover:bg-surface-hover hover:text-foreground'
                                        )}>
                                        {connection.displayName}
                                    </button>
                                ))}
                            </div>

                            {/* Desktop: side provider rail */}
                            <div
                                role="tablist"
                                aria-orientation="vertical"
                                aria-label={m.assistant_connections_title()}
                                className="hidden w-44 shrink-0 flex-col gap-0.5 border-r border-border bg-surface-inset/40 p-1.5 sm:flex">
                                <button
                                    type="button"
                                    role="tab"
                                    aria-selected={providerFilter === null}
                                    onClick={() => {
                                        setProviderFilter(null)
                                        setHighlightedIndex(0)
                                    }}
                                    className={cn(
                                        'flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors',
                                        providerFilter === null
                                            ? 'bg-surface-selected font-medium text-foreground'
                                            : 'text-muted-foreground hover:bg-surface-hover hover:text-foreground'
                                    )}>
                                    <span className="truncate">{m.assistant_all_providers()}</span>
                                    <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                                        {totalModels}
                                    </span>
                                </button>
                                {namedConnections.map(connection => (
                                    <button
                                        key={connection.id}
                                        type="button"
                                        role="tab"
                                        aria-selected={providerFilter === connection.id}
                                        onClick={() => {
                                            setProviderFilter(connection.id)
                                            setHighlightedIndex(0)
                                        }}
                                        className={cn(
                                            'flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors',
                                            providerFilter === connection.id
                                                ? 'bg-surface-selected font-medium text-foreground'
                                                : 'text-muted-foreground hover:bg-surface-hover hover:text-foreground'
                                        )}>
                                        <span className="truncate">{connection.displayName}</span>
                                        <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                                            {connection.models.length}
                                        </span>
                                    </button>
                                ))}
                            </div>
                        </>
                    ) : null}

                    {/* Search + model list */}
                    <div className="flex min-w-0 flex-1 flex-col">
                        <div className="flex items-center gap-2 border-b border-border px-2.5 py-2">
                            <MagnifierIcon
                                aria-hidden="true"
                                className="size-4 shrink-0 text-muted-foreground"
                            />
                            <input
                                ref={searchInputRef}
                                type="search"
                                role="combobox"
                                aria-label={m.assistant_search_models()}
                                aria-autocomplete="list"
                                aria-expanded={open}
                                aria-controls={listboxId}
                                aria-activedescendant={activeOptionId}
                                placeholder={m.assistant_search_models()}
                                value={search}
                                onChange={event => {
                                    setSearch(event.target.value)
                                    setHighlightedIndex(0)
                                }}
                                onKeyDown={handleSearchKeyDown}
                                className="h-6 w-full min-w-0 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
                            />
                        </div>

                        <div
                            id={listboxId}
                            role="listbox"
                            aria-label={m.assistant_enabled_models()}
                            className="max-h-60 overflow-y-auto p-1.5">
                            {visibleGroups.length === 0 ? (
                                <p className="px-2.5 py-6 text-center text-xs text-muted-foreground">
                                    {m.assistant_models_no_results()}
                                </p>
                            ) : (
                                visibleGroups.map(group => (
                                    <div key={group.connection.id} className="mb-1 last:mb-0">
                                        {showProviderRail && providerFilter === null ? (
                                            <p className="px-2 py-1 text-[11px] font-medium text-muted-foreground">
                                                {group.connection.displayName}
                                            </p>
                                        ) : null}
                                        {group.models.map(model => {
                                            const optionIndex = flatCursor++
                                            const key = `${group.connection.id}\0${model.id}`
                                            const isSelected =
                                                model.id === modelId &&
                                                group.connection.id === currentConnection?.id
                                            const isHighlighted = optionIndex === highlightedIndex
                                            return (
                                                <button
                                                    key={key}
                                                    id={`${listboxId}-${optionIndex}`}
                                                    ref={node => {
                                                        if (node) optionRefs.current.set(key, node)
                                                        else optionRefs.current.delete(key)
                                                    }}
                                                    type="button"
                                                    role="option"
                                                    aria-selected={isSelected}
                                                    tabIndex={-1}
                                                    onMouseEnter={() =>
                                                        setHighlightedIndex(optionIndex)
                                                    }
                                                    onClick={() =>
                                                        selectOption({
                                                            key,
                                                            connectionId: group.connection.id,
                                                            connectionName:
                                                                group.connection.displayName,
                                                            model,
                                                        })
                                                    }
                                                    className={cn(
                                                        'flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors',
                                                        isHighlighted
                                                            ? 'bg-surface-hover text-foreground'
                                                            : 'text-foreground'
                                                    )}>
                                                    <ModelMark
                                                        connection={group.connection}
                                                        model={model.id}
                                                    />
                                                    <span className="min-w-0 flex-1">
                                                        <span className="block truncate font-medium">
                                                            {modelLabel(
                                                                model,
                                                                group.connection.provider
                                                            )}
                                                        </span>
                                                        {model.note ? (
                                                            <span className="block truncate text-xs text-muted-foreground">
                                                                {model.note}
                                                            </span>
                                                        ) : null}
                                                    </span>
                                                    {group.connection.provider === 'openrouter' &&
                                                    model.id.endsWith(':free') ? (
                                                        <FreeBadge />
                                                    ) : null}
                                                    {isSelected ? (
                                                        <CheckIcon
                                                            aria-hidden="true"
                                                            className="size-4 shrink-0 text-primary"
                                                        />
                                                    ) : null}
                                                </button>
                                            )
                                        })}
                                    </div>
                                ))
                            )}
                        </div>
                    </div>
                </div>

                {reasoningLevels.length > 0 ? (
                    <div className="border-t border-border bg-surface-raised px-3 py-2">
                        <p className="text-xs font-medium text-muted-foreground">
                            {m.assistant_reasoning_level()}
                        </p>
                        <div
                            role="group"
                            aria-label={m.assistant_reasoning_level()}
                            aria-describedby={reasoningHintId}
                            className="mt-1.5 flex flex-wrap gap-1 rounded-md bg-surface-inset p-1">
                            {([null, ...reasoningLevels] as const).map(level => {
                                const pressed = reasoningLevel === level
                                return (
                                    <button
                                        key={level ?? 'default'}
                                        type="button"
                                        aria-pressed={pressed}
                                        disabled={disabled}
                                        onClick={() => onSelectReasoning(level)}
                                        className={cn(
                                            'rounded-md border px-2 py-1 text-xs transition-colors',
                                            pressed
                                                ? 'border-border bg-surface-selected font-medium text-foreground'
                                                : 'border-transparent text-muted-foreground hover:bg-surface-hover hover:text-foreground'
                                        )}>
                                        {level !== null ? (
                                            <span
                                                aria-hidden="true"
                                                className="mr-1 inline-flex items-end gap-px align-middle">
                                                {[0, 1, 2].map(bar => (
                                                    <span
                                                        key={bar}
                                                        className={cn(
                                                            'w-0.5 rounded-full bg-current',
                                                            ['h-1', 'h-2', 'h-3'][bar],
                                                            bar >=
                                                                Math.ceil(
                                                                    reasoningOrder.indexOf(level) /
                                                                        2
                                                                ) && 'opacity-25'
                                                        )}
                                                    />
                                                ))}
                                            </span>
                                        ) : null}
                                        {reasoningLabel(level)}
                                    </button>
                                )
                            })}
                        </div>
                        <p
                            id={reasoningHintId}
                            className="mt-1.5 text-xs text-muted-foreground"
                            aria-live="polite">
                            {reasoningDescription(reasoningLevel)}
                        </p>
                    </div>
                ) : null}
                {isInstanceAdmin ? (
                    <div className="border-t border-border p-1.5">
                        <div className="flex flex-wrap gap-1">
                            <Button
                                size="sm"
                                variant="ghost"
                                aria-expanded={managing}
                                aria-controls={managing ? manageId : undefined}
                                onClick={() => setManaging(value => !value)}>
                                {m.assistant_manage_models()}
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => openConnection(null)}>
                                {m.assistant_add_connection()}
                            </Button>
                        </div>
                        {managing ? (
                            <div id={manageId} className="max-h-32 overflow-y-auto p-1">
                                {settings.isPending ? (
                                    <p role="status" className="p-2 text-xs">
                                        {m.common_loading()}
                                    </p>
                                ) : null}
                                {settings.isError ? (
                                    <p role="alert" className="p-2 text-xs text-destructive">
                                        {m.assistant_manage_models_failed()}
                                    </p>
                                ) : null}
                                {settings.data?.connections.map(connection => (
                                    <Button
                                        key={connection.id}
                                        size="sm"
                                        variant="ghost"
                                        className="w-full justify-start"
                                        onClick={() => openConnection(connection)}>
                                        <span className="truncate">
                                            {assistantConnectionDisplayName(
                                                connection,
                                                compatibleLabel
                                            )}
                                        </span>
                                    </Button>
                                ))}
                            </div>
                        ) : null}
                    </div>
                ) : null}
            </PopoverContent>
        </Popover>
    )

    return (
        <>
            {picker}
            {isInstanceAdmin && editing !== undefined ? (
                <AssistantConnectionDialog
                    open
                    editing={editing}
                    onOpenChange={next => {
                        if (!next) {
                            setEditing(undefined)
                            setSearch('')
                            setProviderFilter(null)
                            setOpen(true)
                        }
                    }}
                    onSaved={saved => {
                        queryClient.setQueryData(settingsKey, saved)
                        void refreshStatus()
                    }}
                />
            ) : null}
        </>
    )
}

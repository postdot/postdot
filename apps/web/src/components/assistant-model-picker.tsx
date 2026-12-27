// cspell:ignore deepseek opencode
import anthropic from '@iconify-icons/logos/anthropic-icon'
import deepseek from '@iconify-icons/logos/deepseek-icon'
import google from '@iconify-icons/logos/google-icon'
import grok from '@iconify-icons/logos/grok-icon'
import kimi from '@iconify-icons/logos/kimi-icon-clean'
import meta from '@iconify-icons/logos/meta-icon'
import minimax from '@iconify-icons/logos/minimax-icon'
import mistral from '@iconify-icons/logos/mistral-ai-icon'
import ollama from '@iconify-icons/logos/ollama'
import openai from '@iconify-icons/logos/openai-icon'
import openrouter from '@iconify-icons/logos/openrouter-icon-mono'
import qwen from '@iconify-icons/logos/qwen-icon'
import vercel from '@iconify-icons/logos/vercel-icon'
import zai from '@iconify-icons/logos/z-ai'
import { Icon } from '@iconify/react'
import {
    assistantConnectionDisplayName,
    filterAssistantModels,
    modelLabel,
    modelMarkName,
    openCodeMark,
    showsFreeBadge,
    type AssistantModel,
    type AssistantPickerConnection,
    type AssistantReasoningLevel,
} from '@postdot/core/assistant-models'
import { Button } from '@postdot/ui/components/button'
import { Popover, PopoverContent, PopoverTrigger } from '@postdot/ui/components/popover'
import {
    Select,
    SelectContent,
    SelectGroup,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@postdot/ui/components/select'
import { cn } from '@postdot/ui/lib/utils'
import { AltArrowDownIcon } from '@solar-icons/react/linear/alt-arrow-down'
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
import { assistantSettingsQueryKey } from '@/lib/assistant-settings-location'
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

// Black parts of colour marks follow the text colour so they stay visible in dark mode.
const themedMark = (icon: typeof openai, black?: string) => ({
    ...icon,
    body: (black ? icon.body.replaceAll(black, 'currentColor') : icon.body).replaceAll(
        '<path d=',
        '<path fill="currentColor" d='
    ),
})

const modelMarks = {
    anthropic: themedMark(anthropic, '#181818'),
    deepseek,
    google,
    meta,
    mistral: themedMark(mistral),
    ollama: themedMark(ollama),
    openai: themedMark(openai),
    openrouter: themedMark(openrouter, '#03080a'),
    opencode: openCodeMark,
    qwen,
    minimax: minimax,
    moonshotai: kimi,
    'vercel-ai-gateway': themedMark(vercel),
    'x-ai': themedMark(grok),
    zai: zai,
}

function ModelMark({
    connection,
    model,
}: {
    readonly connection: AssistantPickerConnection | undefined
    readonly model: string | undefined
}) {
    const brand = modelMarkName(connection, model)
    const mark = brand === undefined ? undefined : modelMarks[brand]
    return mark ? (
        <Icon icon={mark} aria-hidden="true" className="size-4 shrink-0" />
    ) : (
        <CpuIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
    )
}

function FreeBadge({ className }: { readonly className?: string }) {
    return (
        <span
            className={cn(
                'shrink-0 rounded-md bg-surface-inset px-1.5 py-0.5 text-[10px] leading-none font-medium text-muted-foreground',
                className
            )}>
            {m.assistant_model_free()}
        </span>
    )
}

function ReasoningBars({
    levels,
    level,
}: {
    readonly levels: readonly AssistantReasoningLevel[]
    readonly level: AssistantReasoningLevel | null
}) {
    if (level === null || level === 'off') return null
    const steps = levels.filter(item => item !== 'off')
    const filled = steps.indexOf(level) + 1
    return (
        <span aria-hidden="true" className="inline-flex items-end gap-px">
            {steps.map((step, bar) => (
                <span
                    key={step}
                    className={cn('w-0.5 rounded-full bg-current', bar >= filled && 'opacity-25')}
                    style={{ height: `${4 + (8 * bar) / Math.max(1, steps.length - 1)}px` }}
                />
            ))}
        </span>
    )
}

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
    const { isInstanceAdmin } = useDashboardGlobal()
    const queryClient = useQueryClient()
    const { invalidateStatus } = useAssistantWorkspace()
    const listboxId = useId()
    const reasoningId = useId()
    const [managing, setManaging] = useState(false)
    const [editing, setEditing] = useState<AssistantConnection | null>()
    const settings = useQuery({
        queryKey: assistantSettingsQueryKey,
        queryFn: api.getAssistantSettings,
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

    const visibleGroups = useMemo(
        () => filterAssistantModels(namedConnections, search, providerFilter),
        [namedConnections, providerFilter, search]
    )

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
        // It stays open: how much the model thinks is chosen next.
        onSelectModel({ connectionId: option.connectionId, model: option.model.id })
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
    const activeReasoningSuffix =
        reasoningLevels.length > 0 && reasoningLevel !== null
            ? reasoningLabel(reasoningLevel)
            : null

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
                        variant="ghost"
                        size="sm"
                        disabled={disabled}
                        data-assistant-model-trigger="true"
                        className="h-8 max-w-[24rem] gap-1.5 rounded-md px-2 text-xs font-medium text-foreground hover:bg-surface-hover aria-expanded:bg-surface-hover dark:hover:bg-surface-hover"
                    />
                }>
                <span className="sr-only">{m.assistant_pick_model()}: </span>
                <ModelMark connection={currentConnection} model={modelId} />
                <span className="sr-only @[460px]/composer:not-sr-only @[460px]/composer:min-w-0 @[460px]/composer:truncate">
                    {triggerModelLabel}
                </span>
                {showsFreeBadge(modelId, currentConnection?.provider, currentModel?.free) ? (
                    <FreeBadge className="sr-only @[460px]/composer:not-sr-only @[460px]/composer:inline-flex" />
                ) : null}
                {activeReasoningSuffix ? (
                    <span className="sr-only @[460px]/composer:not-sr-only @[460px]/composer:shrink-0 @[460px]/composer:font-normal @[460px]/composer:text-muted-foreground">
                        {activeReasoningSuffix}
                    </span>
                ) : null}
                <AltArrowDownIcon
                    aria-hidden="true"
                    className="size-3 shrink-0 text-muted-foreground/75"
                />
            </PopoverTrigger>
            <PopoverContent
                side="top"
                align="end"
                padded={false}
                className={cn(
                    'flex flex-col overflow-y-auto rounded-lg',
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
                                className="hidden w-44 shrink-0 flex-col gap-0.5 border-e border-border bg-surface-inset/40 p-1.5 sm:flex">
                                <button
                                    type="button"
                                    role="tab"
                                    aria-selected={providerFilter === null}
                                    onClick={() => {
                                        setProviderFilter(null)
                                        setHighlightedIndex(0)
                                    }}
                                    className={cn(
                                        'flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-start text-xs transition-colors',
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
                                            'flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-start text-xs transition-colors',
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
                                                        'flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-start text-sm transition-colors',
                                                        isSelected
                                                            ? 'bg-primary text-primary-foreground [&_.text-muted-foreground]:text-current'
                                                            : 'text-foreground',
                                                        isHighlighted &&
                                                            (isSelected
                                                                ? 'ring-2 ring-ring ring-inset'
                                                                : 'bg-surface-hover')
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
                                                        {model.trainsOnData ? (
                                                            <span className="block truncate text-xs text-muted-foreground">
                                                                {m.assistant_model_trains_label()}
                                                            </span>
                                                        ) : null}
                                                        {model.note ? (
                                                            <span className="block truncate text-xs text-muted-foreground">
                                                                {model.note}
                                                            </span>
                                                        ) : null}
                                                    </span>
                                                    {showsFreeBadge(
                                                        model.id,
                                                        group.connection.provider,
                                                        model.free
                                                    ) ? (
                                                        <FreeBadge />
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
                    <div className="flex items-center justify-between gap-3 border-t border-border bg-surface-raised px-3 py-1.5">
                        <span id={reasoningId} className="text-xs font-medium">
                            {m.assistant_reasoning_level()}
                        </span>
                        <Select
                            value={reasoningLevel ?? 'default'}
                            disabled={disabled}
                            onValueChange={next => {
                                const level = reasoningLevels.find(item => item === next)
                                onSelectReasoning(level ?? null)
                            }}>
                            <SelectTrigger
                                size="sm"
                                aria-labelledby={reasoningId}
                                className="w-auto border-transparent bg-transparent px-2 text-xs shadow-none hover:bg-surface-hover">
                                <SelectValue>
                                    <span className="flex items-center gap-2">
                                        <ReasoningBars
                                            levels={reasoningLevels}
                                            level={reasoningLevel}
                                        />
                                        {reasoningLabel(reasoningLevel)}
                                    </span>
                                </SelectValue>
                            </SelectTrigger>
                            <SelectContent side="top" align="end" className="max-w-72">
                                <SelectGroup>
                                    {([null, ...reasoningLevels] as const).map(level => (
                                        <SelectItem
                                            key={level ?? 'default'}
                                            value={level ?? 'default'}
                                            label={reasoningLabel(level)}
                                            indicator={false}
                                            aria-label={reasoningLabel(level)}
                                            className="px-2 py-1.5 data-selected:bg-primary data-selected:text-primary-foreground data-selected:focus:ring-2 data-selected:focus:ring-ring data-selected:focus:ring-inset data-selected:focus:**:text-primary-foreground">
                                            <span className="flex w-4 shrink-0 items-center justify-center">
                                                <ReasoningBars
                                                    levels={reasoningLevels}
                                                    level={level}
                                                />
                                            </span>
                                            <span className="min-w-0">
                                                <span className="block text-xs font-medium">
                                                    {reasoningLabel(level)}
                                                </span>
                                                <span className="block text-xs opacity-75">
                                                    {reasoningDescription(level)}
                                                </span>
                                            </span>
                                        </SelectItem>
                                    ))}
                                </SelectGroup>
                            </SelectContent>
                        </Select>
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
                                    <p
                                        role="alert"
                                        className="p-2 text-xs text-destructive-foreground">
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
                        if (!next) setEditing(undefined)
                    }}
                    onSaved={saved => {
                        queryClient.setQueryData(assistantSettingsQueryKey, saved)
                        void invalidateStatus()
                        setOpen(true)
                    }}
                />
            ) : null}
        </>
    )
}

import type { AssistantReasoningLevel } from '@postdot/core/assistant-models'
import type { PermissionChoice } from '@postdot/core/assistant-permissions'
import { botInitiatives, botPurposeMax, type BotInitiative } from '@postdot/core/bots'
import { Button } from '@postdot/ui/components/button'
import { Checkbox } from '@postdot/ui/components/checkbox'
import {
    Dialog,
    DialogClose,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { Disclosure } from '@postdot/ui/components/disclosure'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@postdot/ui/components/dropdown-menu'
import { IconButton } from '@postdot/ui/components/icon-button'
import { Input } from '@postdot/ui/components/input'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@postdot/ui/components/select'
import { Switch } from '@postdot/ui/components/switch'
import { Textarea } from '@postdot/ui/components/textarea'
import { AltArrowRightIcon } from '@solar-icons/react/linear/alt-arrow-right'
import { ArrowLeftIcon } from '@solar-icons/react/linear/arrow-left'
import { LockIcon } from '@solar-icons/react/linear/lock'
import { MenuDotsIcon } from '@solar-icons/react/linear/menu-dots'
import { PenIcon } from '@solar-icons/react/linear/pen'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useEffect, useId, useState, type ReactNode } from 'react'

import { AssistantModelPicker } from '@/components/assistant-model-picker'
import { useAssistantWorkspace } from '@/components/assistant-workspace-context'
import { FaceOf } from '@/components/dot-face'
import { DotMissing, useDotProjects } from '@/components/dots/dot-conversation-page'
import {
    DotFacePicker,
    DotLevelPicker,
    DotProjectPicker,
    DotSegments,
} from '@/components/dots/dot-create-page'
import { RemoveDot } from '@/components/dots/dot-remove'
import { listGuidelines, projectGuidelinesKey } from '@/components/methods/how-they-write'
import {
    SettingsCard,
    SettingsErrorState,
    SettingsLoadingState,
    SettingsRow,
} from '@/components/settings-layout'
import { api } from '@/lib/api'
import { familyLabels } from '@/lib/assistant-permissions'
import { formatClockTime, formatViewerDateTime } from '@/lib/date-time'
import {
    dotAmountOf,
    dotAmounts,
    dotLinesKey,
    dotMemoryQuery,
    dotPermissionsQuery,
    dotRequest,
    dotWakingQuery,
    shortDay,
    useDotChange,
    useDotsClient,
    useDots,
    type Dot,
    type DotAmount,
    type DotEntry,
    type DotMemory,
    type DotPermissions,
    type DotWaking,
} from '@/lib/dots'
import { createDateTimeFormatter, formatList, formatNumber } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import { formatMessageNumber } from '@/lib/message-number'
import { methodsQuery } from '@/lib/methods'
import { projectQueryKeys } from '@/lib/project-query-keys'
import * as m from '@/paraglide/messages.js'

type Change = ReturnType<typeof useDotChange>

/** What a dot is after, what it remembers, what wakes it and what it may do; the rest one step below. */
export function DotAboutPage({ dotId }: { readonly dotId: string }) {
    const { enabled } = useAssistantWorkspace()
    const list = useDots(enabled)
    const dot = list.data?.dots.find(item => item.id === dotId)
    if (dot !== undefined) return <About dot={dot} />
    if (list.isPending) return <SettingsLoadingState label={m.common_loading()} />
    return <DotMissing failed={list.isError} onRetry={() => void list.refetch()} />
}

function Section({
    title,
    id: given,
    anchor,
    children,
}: {
    readonly title: string
    /** The id of the title, when something in the section is named by it. */
    readonly id?: string
    /** What the address names to open the page here. */
    readonly anchor?: string
    readonly children: ReactNode
}) {
    const made = useId()
    const id = given ?? made
    return (
        <section id={anchor} aria-labelledby={id} className="scroll-mt-4 space-y-2">
            <h2 id={id} className="px-1 text-[13px] font-medium text-muted-foreground">
                {title}
            </h2>
            {children}
        </section>
    )
}

/** What is read from the server, or that it could not be. */
function Loaded<Data>({
    query,
    children,
}: {
    readonly query: {
        readonly data: Data | undefined
        readonly isError: boolean
        readonly refetch: () => unknown
    }
    readonly children: (data: Data) => ReactNode
}) {
    if (query.data !== undefined) return children(query.data)
    return query.isError ? (
        <SettingsErrorState
            message={m.common_list_error_message()}
            onRetry={() => void query.refetch()}
            retryLabel={m.common_retry()}
        />
    ) : (
        <SettingsLoadingState label={m.common_loading()} />
    )
}

function About({ dot }: { readonly dot: Dot }) {
    useLanguage()
    const client = useDotsClient()
    const change = useDotChange(dot.id)
    const projects = useDotProjects(dot)
    const memory = useQuery(dotMemoryQuery(dot.id), client)
    const waking = useQuery(dotWakingQuery(dot.id), client)
    const permissions = useQuery(dotPermissionsQuery(dot.id), client)
    const paused = dot.state === 'paused'
    // What is above it is read from the server: the place is right once it is there.
    const placed = memory.data !== undefined
    useEffect(() => {
        if (placed && window.location.hash === '#memory')
            document.getElementById('memory')?.scrollIntoView()
    }, [placed])
    return (
        <main className="mx-auto flex w-full max-w-[42rem] flex-col gap-7 px-4 pt-3 pb-12 sm:px-6">
            <header className="flex items-center gap-2.5">
                <Link
                    to="/dashboard/bots/$dotId"
                    params={{ dotId: dot.id }}
                    aria-label={m.dot_back_label()}
                    className="-ms-2 grid size-9 place-items-center rounded-md outline-none hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-ring">
                    <ArrowLeftIcon aria-hidden="true" className="size-5 rtl:-scale-x-100" />
                </Link>
                <FaceOf dot={dot} className="size-8" />
                <h1 className="min-w-0 truncate text-lg font-semibold">
                    <bdi>{dot.name}</bdi>
                </h1>
                <Button
                    variant="secondary"
                    className="ms-auto"
                    disabled={change.isPending}
                    onClick={() =>
                        change.mutate({ path: paused ? '/resume' : '/pause', method: 'POST' })
                    }>
                    {paused ? m.dot_resume_button() : m.dot_pause_button()}
                </Button>
            </header>
            {change.isError ? (
                <p role="alert" className="text-sm text-destructive-foreground">
                    {m.dot_save_failed_label()}
                </p>
            ) : null}
            <Section title={m.dot_purpose_label()}>
                <SettingsCard>
                    <PurposeRow dot={dot} change={change} />
                </SettingsCard>
            </Section>
            <Section title={m.dot_direction_title()}>
                <Loaded query={memory}>
                    {({ directions }) => (
                        <SettingsCard>
                            {projects.map(project => (
                                <DirectionRow
                                    key={project.id}
                                    dot={dot}
                                    project={project}
                                    alone={projects.length === 1}
                                    direction={directions.find(
                                        item => item.projectId === project.id
                                    )}
                                    change={change}
                                />
                            ))}
                            {projects.length === 0 ? (
                                <p className="px-4 py-3 text-sm text-muted-foreground">
                                    {m.dot_closed_message({ name: dot.name })}
                                </p>
                            ) : null}
                        </SettingsCard>
                    )}
                </Loaded>
            </Section>
            {projects.length === 0 ? null : (
                <Section title={m.source_bot_title()}>
                    <SettingsCard>
                        {projects.map(project => (
                            <SourcesRow key={project.id} project={project} />
                        ))}
                    </SettingsCard>
                </Section>
            )}
            <Section title={m.dot_memory_title()} anchor="memory">
                <Loaded query={memory}>
                    {data => (
                        <Memory
                            dot={dot}
                            memory={data}
                            several={projects.length > 1}
                            change={change}
                        />
                    )}
                </Loaded>
            </Section>
            <Section title={m.dot_waking_title()}>
                <Loaded query={waking}>
                    {data => <Waking dot={dot} waking={data} change={change} />}
                </Loaded>
            </Section>
            {dot.initiative === undefined ? null : (
                <Section title={m.dot_initiative_label()} id={`${dot.id}-initiative`}>
                    <DotSegments
                        labelledBy={`${dot.id}-initiative`}
                        options={botInitiatives.map(value => ({
                            value,
                            label: initiativeLabels[value].name(),
                        }))}
                        value={dot.initiative}
                        hint={initiativeLabels[dot.initiative].note()}
                        disabled={change.isPending}
                        onChange={initiative =>
                            change.mutate({ method: 'PATCH', body: { initiative } })
                        }
                    />
                </Section>
            )}
            <Section title={m.dot_may_title()}>
                <Loaded query={permissions}>
                    {data => <Permissions permissions={data} change={change} />}
                </Loaded>
            </Section>
            <Disclosure
                summary={m.dot_settings_label()}
                summaryClassName="cursor-pointer rounded-md px-1 py-2 text-sm font-medium">
                <Settings key={dot.id} dot={dot} change={change} />
            </Disclosure>
        </main>
    )
}

/** What it reads in a project, which is the project's and not its own. */
function SourcesRow({
    project,
}: {
    readonly project: { readonly id: string; readonly name: string }
}) {
    const { locale } = useLanguage()
    const sources = useQuery({
        queryKey: projectQueryKeys.sources(project.id),
        queryFn: () => api.listProjectSources(project.id),
    }).data?.sources
    const some = sources !== undefined && sources.length > 0
    return (
        <Link
            to="/dashboard/projects/$projectId/bots"
            params={{ projectId: project.id }}
            className="flex items-center gap-3 px-4 py-3 outline-none hover:bg-surface-hover focus-visible:bg-surface-hover">
            <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium break-words">
                    <bdi>{project.name}</bdi>
                    {some ? `, ${m.source_count({ count: sources.length })}` : null}
                </span>
                {sources === undefined ? null : (
                    <span className="line-clamp-2 text-[13px] text-muted-foreground">
                        {some
                            ? formatList(
                                  sources.map(source => source.name),
                                  locale
                              )
                            : m.source_bot_empty_message({ project: project.name })}
                    </span>
                )}
            </span>
            <AltArrowRightIcon
                aria-hidden="true"
                className="size-4 shrink-0 text-muted-foreground rtl:-scale-x-100"
            />
        </Link>
    )
}

/** The methods and guidelines it writes with, which are the project's too. */
function WritingRow({
    project,
}: {
    readonly project: { readonly id: string; readonly name: string }
}) {
    const { locale } = useLanguage()
    const methods = useQuery(methodsQuery(project.id, locale)).data?.methods
    const rules = useQuery({
        queryKey: projectGuidelinesKey(project.id),
        queryFn: () => listGuidelines(project.id),
    }).data?.guidelines
    const counts = [
        (methods?.length ?? 0) > 0 ? m.method_count({ count: methods!.length }) : null,
        (rules?.length ?? 0) > 0 ? m.guideline_count({ count: rules!.length }) : null,
    ].filter(count => count !== null)
    return (
        <Link
            to="/dashboard/projects/$projectId/bots"
            params={{ projectId: project.id }}
            hash="project-guidelines"
            className="flex items-center gap-3 px-4 py-3 outline-none hover:bg-surface-hover focus-visible:bg-surface-hover">
            <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium break-words">
                    <bdi>{project.name}</bdi>
                    {counts.length === 0 ? null : `, ${formatList(counts, locale)}`}
                </span>
                {methods === undefined || methods.length === 0 ? null : (
                    <span className="line-clamp-2 text-[13px] text-muted-foreground">
                        {formatList(
                            methods.map(method => method.name),
                            locale
                        )}
                    </span>
                )}
            </span>
            <AltArrowRightIcon
                aria-hidden="true"
                className="size-4 shrink-0 text-muted-foreground rtl:-scale-x-100"
            />
        </Link>
    )
}

/** A sentence that is read, and written over in the same place. */
function InPlace({
    value,
    label,
    placeholder,
    maxLength,
    pending,
    onSave,
    onCancel,
}: {
    readonly value: string
    readonly label: string
    readonly placeholder?: string
    readonly maxLength: number
    readonly pending: boolean
    readonly onSave: (text: string) => void
    readonly onCancel: () => void
}) {
    const [text, setText] = useState(value)
    const save = () => onSave(text.trim())
    return (
        <form
            className="flex flex-col gap-2 px-4 py-3"
            onSubmit={event => {
                event.preventDefault()
                save()
            }}>
            <Textarea
                autoFocus
                aria-label={label}
                placeholder={placeholder}
                maxLength={maxLength}
                rows={2}
                value={text}
                onChange={event => setText(event.target.value)}
                onKeyDown={event => {
                    if (event.key === 'Escape') {
                        event.stopPropagation()
                        onCancel()
                    } else if (event.key === 'Enter' && !event.shiftKey) {
                        event.preventDefault()
                        if (!event.nativeEvent.isComposing) save()
                    }
                }}
            />
            <div className="flex gap-2">
                <Button type="submit" size="sm" disabled={pending}>
                    {m.common_save()}
                </Button>
                <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
                    {m.common_cancel()}
                </Button>
            </div>
        </form>
    )
}

/** Where a fact comes from, which opens the message that says it. */
function Source({
    dot,
    messageId,
    children,
}: {
    readonly dot: Dot
    readonly messageId: number | null
    readonly children: ReactNode
}) {
    return messageId === null ? (
        <span>{children}</span>
    ) : (
        <Link
            to="/dashboard/bots/$dotId"
            params={{ dotId: dot.id }}
            search={{ line: messageId }}
            className="underline-offset-2 hover:text-foreground hover:underline">
            {children}
        </Link>
    )
}

/** The one sentence that says its part; without it, it carries everything. */
function PurposeRow({ dot, change }: { readonly dot: Dot; readonly change: Change }) {
    const [editing, setEditing] = useState(false)
    if (editing)
        return (
            <InPlace
                value={dot.purpose ?? ''}
                label={m.dot_purpose_label()}
                placeholder={m.dot_purpose_hint()}
                maxLength={botPurposeMax}
                pending={change.isPending}
                onCancel={() => setEditing(false)}
                onSave={text =>
                    change.mutate(
                        { method: 'PATCH', body: { purpose: text === '' ? null : text } },
                        { onSuccess: () => setEditing(false) }
                    )
                }
            />
        )
    return (
        <div className="flex items-start gap-2 px-4 py-3">
            <p
                dir="auto"
                className={
                    'min-w-0 flex-1 break-words ' +
                    (dot.purpose === null
                        ? 'text-sm text-muted-foreground'
                        : 'text-base font-medium')
                }>
                {dot.purpose ?? m.dot_purpose_hint()}
            </p>
            <IconButton
                label={`${m.common_edit()}, ${m.dot_purpose_label()}`}
                variant="ghost"
                size="icon"
                className="text-muted-foreground"
                onClick={() => setEditing(true)}>
                <PenIcon aria-hidden="true" />
            </IconButton>
        </div>
    )
}

function DirectionRow({
    dot,
    project,
    alone,
    direction,
    change,
}: {
    readonly dot: Dot
    readonly project: { readonly id: string; readonly name: string }
    readonly alone: boolean
    readonly direction: DotMemory['directions'][number] | undefined
    readonly change: Change
}) {
    const { locale } = useLanguage()
    const [editing, setEditing] = useState(false)
    const empty = m.dot_direction_empty_message({ project: project.name })
    if (editing)
        return (
            <InPlace
                value={direction?.statement ?? ''}
                label={`${m.dot_direction_title()}, ${project.name}`}
                placeholder={empty}
                maxLength={500}
                pending={change.isPending}
                onCancel={() => setEditing(false)}
                onSave={text =>
                    change.mutate(
                        {
                            path: `/directions/${encodeURIComponent(project.id)}`,
                            method: 'PUT',
                            body: { statement: text === '' ? null : text },
                        },
                        { onSuccess: () => setEditing(false) }
                    )
                }
            />
        )
    return (
        <div className="flex items-start gap-2 px-4 py-3">
            <div className="min-w-0 flex-1">
                {alone ? null : (
                    <p className="text-[13px] text-muted-foreground">
                        <bdi>{project.name}</bdi>
                    </p>
                )}
                {direction === undefined ? (
                    <p className="text-sm text-muted-foreground">{empty}</p>
                ) : (
                    <p dir="auto" className="text-base font-medium break-words">
                        {direction.statement}
                    </p>
                )}
                {direction === undefined ? null : (
                    <p className="mt-0.5 text-[13px] text-muted-foreground">
                        {direction.author === 'dot' ? (
                            m.dot_direction_guess_note({ name: dot.name })
                        ) : (
                            <Source dot={dot} messageId={direction.messageId}>
                                {m.dot_source_said_label({
                                    date: shortDay(direction.updatedAt, locale),
                                })}
                            </Source>
                        )}
                    </p>
                )}
            </div>
            <IconButton
                label={`${m.common_edit()}, ${project.name}`}
                variant="ghost"
                size="icon"
                className="text-muted-foreground"
                onClick={() => setEditing(true)}>
                <PenIcon aria-hidden="true" />
            </IconButton>
        </div>
    )
}

const entriesShown = 8

function Memory({
    dot,
    memory,
    several,
    change,
}: {
    readonly dot: Dot
    readonly memory: DotMemory
    readonly several: boolean
    readonly change: Change
}) {
    const projects = useDotProjects(dot)
    const [every, setEvery] = useState(false)
    // What the person said or wrote; their answers to cards and what became of posts are summed up.
    const entries = memory.entries
        .filter(entry => entry.closedAt === null && entry.source !== 'event' && entry.open)
        .toSorted((left, right) => right.since - left.since)
    const shown = every ? entries : entries.slice(0, entriesShown)
    return (
        <>
            <SettingsCard>
                {projects.length > 0 ? (
                    <p className="px-4 pt-3 text-[13px] text-muted-foreground">
                        {m.dot_writes_title()}
                    </p>
                ) : null}
                {projects.map(project => (
                    <WritingRow key={project.id} project={project} />
                ))}
                {entries.length === 0 && projects.length === 0 ? (
                    <p className="px-4 py-3 text-sm text-muted-foreground">
                        {m.dot_memory_empty({ name: dot.name })}
                    </p>
                ) : null}
                <ul>
                    {shown.map(entry => (
                        <EntryRow
                            key={entry.id}
                            dot={dot}
                            entry={entry}
                            several={several}
                            change={change}
                        />
                    ))}
                </ul>
                {shown.length < entries.length ? (
                    <Button
                        variant="ghost"
                        className="mx-2 text-muted-foreground"
                        onClick={() => setEvery(true)}>
                        {m.assistant_approval_all({ count: formatMessageNumber(entries.length) })}
                    </Button>
                ) : null}
            </SettingsCard>
            <p className="px-1 text-[13px] text-muted-foreground">
                {dot.learning && !memory.learns
                    ? m.dot_memory_off_message({ name: dot.name })
                    : m.dot_memory_note()}
            </p>
        </>
    )
}

function EntryRow({
    dot,
    entry,
    several,
    change,
}: {
    readonly dot: Dot
    readonly entry: DotEntry
    readonly several: boolean
    readonly change: Change
}) {
    const { locale } = useLanguage()
    const client = useDotsClient()
    const [editing, setEditing] = useState(false)
    const [forgetting, setForgetting] = useState(false)
    const [messages, setMessages] = useState(false)
    const path = `/memory/${encodeURIComponent(entry.id)}`
    const correct = (statement: string, isPrivate = entry.private) =>
        change.mutate(
            { path, method: 'PATCH', body: { statement, private: isPrivate } },
            { onSuccess: () => setEditing(false) }
        )
    if (editing)
        return (
            <li>
                <InPlace
                    value={entry.statement}
                    label={m.dot_memory_fact_label()}
                    maxLength={300}
                    pending={change.isPending}
                    onCancel={() => setEditing(false)}
                    onSave={text => (text === '' ? setEditing(false) : correct(text))}
                />
            </li>
        )
    const date = shortDay(entry.messageAt ?? entry.createdAt, locale)
    return (
        <li className="flex items-start gap-2 px-4 py-2">
            <div className="min-w-0 flex-1 text-sm">
                <p dir="auto" className="font-medium break-words">
                    {entry.statement}
                </p>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[13px] text-muted-foreground">
                    {entry.private ? (
                        <>
                            <LockIcon aria-hidden="true" className="size-3.5" />
                            <span>{m.dot_memory_private_label()},</span>
                        </>
                    ) : null}
                    {several && entry.projectName !== null ? (
                        <bdi>{`${entry.projectName},`}</bdi>
                    ) : null}
                    <Source dot={dot} messageId={entry.messageId}>
                        {entry.source === 'person'
                            ? m.dot_source_written_label({ date })
                            : entry.onRefusal
                              ? m.dot_source_refused_label({ date })
                              : m.dot_source_said_label({ date })}
                    </Source>
                </p>
                {entry.disputedAt === null ? null : (
                    <p className="text-[13px] text-muted-foreground">
                        {m.dot_memory_disputed_note()}
                    </p>
                )}
            </div>
            <DropdownMenu>
                <DropdownMenuTrigger
                    render={
                        <IconButton
                            label={m.dot_memory_menu_label()}
                            variant="ghost"
                            size="icon"
                            className="text-muted-foreground">
                            <MenuDotsIcon aria-hidden="true" />
                        </IconButton>
                    }
                />
                <DropdownMenuContent align="end">
                    <DropdownMenuItem onClick={() => setEditing(true)}>
                        {m.dot_memory_correct_button()}
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => correct(entry.statement, !entry.private)}>
                        {entry.private
                            ? m.dot_memory_public_button()
                            : m.dot_memory_private_button()}
                    </DropdownMenuItem>
                    <DropdownMenuItem variant="destructive" onClick={() => setForgetting(true)}>
                        {m.dot_memory_forget_button()}
                    </DropdownMenuItem>
                </DropdownMenuContent>
            </DropdownMenu>
            <Confirm
                open={forgetting}
                title={m.dot_memory_forget_title()}
                description={m.dot_memory_forget_description({ name: dot.name })}
                action={m.dot_memory_forget_button()}
                pending={change.isPending}
                onClose={() => setForgetting(false)}
                onConfirm={() =>
                    change.mutate(
                        { path: messages ? `${path}?messages=true` : path, method: 'DELETE' },
                        {
                            onSuccess: () => {
                                // Older pages are kept as they were read: what was erased would stay.
                                if (messages)
                                    void client.resetQueries({ queryKey: dotLinesKey(dot.id) })
                                setForgetting(false)
                            },
                        }
                    )
                }>
                <label className="flex cursor-pointer items-center gap-2.5 text-sm">
                    <Checkbox checked={messages} onCheckedChange={setMessages} />
                    {m.dot_memory_forget_messages_label()}
                </label>
            </Confirm>
        </li>
    )
}

function Confirm({
    open,
    title,
    description,
    action,
    pending,
    children,
    onClose,
    onConfirm,
}: {
    readonly children?: ReactNode
    readonly open: boolean
    readonly title: string
    readonly description: string
    readonly action: string
    readonly pending: boolean
    readonly onClose: () => void
    readonly onConfirm: () => void
}) {
    return (
        <Dialog open={open} onOpenChange={next => !next && onClose()}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>{title}</DialogTitle>
                    <DialogDescription>{description}</DialogDescription>
                </DialogHeader>
                {children}
                <DialogFooter>
                    <DialogClose render={<Button variant="ghost" />}>
                        {m.common_cancel()}
                    </DialogClose>
                    <Button variant="destructive" disabled={pending} onClick={onConfirm}>
                        {action}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}

const watchLabels: Readonly<
    Record<DotWaking['watches'][number]['kind'], (values: { hours: string }) => string>
> = {
    comment: () => m.dot_watch_comment_label(),
    published: () => m.dot_watch_published_label(),
    failed: () => m.dot_watch_failed_label(),
    results: m.dot_watch_results_label,
    article: () => m.dot_watch_article_label(),
}

const clock = (minute: number) =>
    `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`

function Waking({
    dot,
    waking,
    change,
}: {
    readonly dot: Dot
    readonly waking: DotWaking
    readonly change: Change
}) {
    const { locale } = useLanguage()
    const projects = useDotProjects(dot)
    const rows = [
        ...waking.wakeups.map(item => {
            const time = formatClockTime(clock(item.minute), locale)
            const when =
                item.rhythm === 'once'
                    ? formatViewerDateTime(item.nextAt, locale)
                    : item.rhythm === 'daily'
                      ? m.dot_wakeup_daily_label({ time })
                      : m.dot_wakeup_weekly_label({
                            time,
                            // 4 January 2026 is a Sunday.
                            weekday: createDateTimeFormatter(locale, {
                                weekday: 'long',
                                timeZone: 'UTC',
                            }).format(Date.UTC(2026, 0, 4 + item.weekday!)),
                        })
            return {
                id: item.id,
                title: item.why,
                description: item.asked
                    ? formatList([m.dot_reminder_label(), when], locale, 'unit')
                    : when,
            }
        }),
        ...waking.watches.map(item => {
            const where =
                item.projectId === null
                    ? null
                    : (projects.find(({ id }) => id === item.projectId)?.name ?? null)
            return {
                id: item.id,
                title: watchLabels[item.kind]({
                    hours: formatNumber(item.afterHours ?? 0, locale),
                }),
                description: [where, item.why].filter(Boolean).join(': ') || undefined,
            }
        }),
    ]
    return (
        <SettingsCard>
            {rows.length === 0 ? (
                <p className="px-4 py-3 text-sm text-muted-foreground">{m.dot_waking_empty()}</p>
            ) : null}
            {rows.map(({ id, title, description }) => (
                <SettingsRow
                    key={id}
                    className="flex-nowrap py-2 [&>span]:min-w-0"
                    title={<bdi>{title}</bdi>}
                    description={description}
                    control={
                        <Button
                            variant="ghost"
                            size="sm"
                            className="text-muted-foreground"
                            aria-label={`${m.dot_waking_stop_button()}: ${title}`}
                            disabled={change.isPending}
                            onClick={() =>
                                change.mutate({
                                    path: `/waking/${encodeURIComponent(id)}`,
                                    method: 'DELETE',
                                })
                            }>
                            {m.dot_waking_stop_button()}
                        </Button>
                    }
                />
            ))}
        </SettingsCard>
    )
}

const choiceLabels: Readonly<Record<PermissionChoice, () => string>> = {
    ask: m.permission_asks_label,
    alone: m.permission_alone_label,
}

function Permissions({
    permissions,
    change,
}: {
    readonly permissions: DotPermissions
    readonly change: Change
}) {
    const id = useId()
    return (
        <div className="space-y-5">
            {permissions.projects.map(({ projectId, name, level, families }) => {
                const path = `/permissions/${encodeURIComponent(projectId)}`
                return (
                    <div key={projectId}>
                        <h3
                            id={`${id}-${projectId}`}
                            className={
                                permissions.projects.length === 1
                                    ? 'sr-only'
                                    : 'mb-1.5 px-1 text-sm font-medium'
                            }>
                            <bdi>{name}</bdi>
                        </h3>
                        <DotLevelPicker
                            level={level}
                            labelledBy={`${id}-${projectId}`}
                            disabled={change.isPending}
                            onChange={next =>
                                change.mutate({ path, method: 'PUT', body: { level: next } })
                            }
                        />
                        <Disclosure
                            summary={m.dot_may_detail_label()}
                            summaryClassName="cursor-pointer rounded-md px-1 py-2 text-[13px] text-muted-foreground">
                            <SettingsCard>
                                {families.map(({ family, choice }) => (
                                    <SettingsRow
                                        key={family}
                                        className="flex-nowrap py-2 [&>span]:min-w-0"
                                        title={familyLabels[family]()}
                                        control={
                                            <Select
                                                value={choice}
                                                disabled={change.isPending}
                                                onValueChange={next => {
                                                    if (next !== null && next !== choice)
                                                        change.mutate({
                                                            path,
                                                            method: 'PUT',
                                                            body: { families: { [family]: next } },
                                                        })
                                                }}>
                                                <SelectTrigger
                                                    aria-label={`${familyLabels[family]()}, ${name}`}
                                                    className="min-w-32 justify-between">
                                                    <SelectValue>
                                                        {(value: PermissionChoice) =>
                                                            choiceLabels[value]()
                                                        }
                                                    </SelectValue>
                                                </SelectTrigger>
                                                <SelectContent align="end">
                                                    {(['ask', 'alone'] as const).map(value => (
                                                        <SelectItem key={value} value={value}>
                                                            {choiceLabels[value]()}
                                                        </SelectItem>
                                                    ))}
                                                </SelectContent>
                                            </Select>
                                        }
                                    />
                                ))}
                            </SettingsCard>
                        </Disclosure>
                    </div>
                )
            })}
        </div>
    )
}

const amountLabels: Readonly<Record<DotAmount, () => string>> = {
    little: m.dot_monthly_little_label,
    normal: m.dot_monthly_normal_label,
    much: m.dot_monthly_much_label,
    free: m.dot_monthly_free_label,
}

const initiativeLabels: Readonly<
    Record<BotInitiative, { readonly name: () => string; readonly note: () => string }>
> = {
    little: { name: m.dot_initiative_little_label, note: m.dot_initiative_little_note },
    some: { name: m.dot_initiative_some_label, note: m.dot_initiative_some_note },
    lot: { name: m.dot_initiative_lot_label, note: m.dot_initiative_lot_note },
}

const minutesOf = (time: string) => {
    const [hours, minutes] = time.split(':').map(Number)
    return Number.isInteger(hours) && Number.isInteger(minutes) ? hours! * 60 + minutes! : null
}

function Settings({ dot, change }: { readonly dot: Dot; readonly change: Change }) {
    const { locale } = useLanguage()
    const id = useId()
    const workspace = useAssistantWorkspace()
    const [name, setName] = useState(dot.name)
    const [manner, setManner] = useState(dot.manner ?? '')
    const [asking, setAsking] = useState<'forget' | 'remove'>()
    const [pictureFailed, setPictureFailed] = useState(false)
    const save = (body: object) => change.mutate({ method: 'PATCH', body })
    const saveName = () => {
        const next = name.trim()
        if (next === '') setName(dot.name)
        else if (next !== dot.name) save({ name: next })
    }
    const saveManner = () => {
        if (manner.trim() !== (dot.manner ?? '')) save({ manner: manner.trim() || null })
    }
    const used =
        dot.monthlyTokens === null || dot.monthlyTokens === 0
            ? null
            : Math.min(1, dot.spentTokens / dot.monthlyTokens)
    const picture = dot.face.startsWith('picture:')
        ? `/api/assistant/dots/${encodeURIComponent(dot.id)}/picture?v=${encodeURIComponent(dot.face)}`
        : null

    async function exportMemory() {
        const kept = await dotRequest<object>(`/${encodeURIComponent(dot.id)}/memory/export`)
        const url = URL.createObjectURL(
            new Blob([JSON.stringify(kept, null, 2)], { type: 'application/json' })
        )
        const link = document.createElement('a')
        link.href = url
        link.download = `${dot.name}.json`
        link.click()
        URL.revokeObjectURL(url)
    }

    return (
        <div className="space-y-4 pt-1">
            <SettingsCard>
                <SettingsRow
                    title={m.dot_face_label()}
                    description={pictureFailed ? m.dot_picture_failed_message() : undefined}
                    control={
                        <DotFacePicker
                            face={dot.face}
                            picture={picture}
                            onFace={face => save({ face })}
                            onPicture={file => {
                                setPictureFailed(false)
                                change.mutate(
                                    { path: '/picture', method: 'PUT', body: file },
                                    { onError: () => setPictureFailed(true) }
                                )
                            }}
                        />
                    }
                />
                <SettingsRow
                    htmlFor={`${id}-name`}
                    title={m.dot_name_label()}
                    control={
                        <Input
                            id={`${id}-name`}
                            className="w-56 max-w-full"
                            maxLength={60}
                            value={name}
                            onChange={event => setName(event.target.value)}
                            onBlur={saveName}
                            onKeyDown={event => event.key === 'Enter' && saveName()}
                        />
                    }
                />
                <div className="px-4 py-3">
                    <h3 id={`${id}-projects`} className="mb-2 text-sm font-medium">
                        {m.nav_projects()}
                    </h3>
                    <DotProjectPicker
                        value={dot.projects}
                        labelledBy={`${id}-projects`}
                        disabled={change.isPending}
                        onChange={projects => save({ projects })}
                    />
                </div>
                <div className="px-4 py-3">
                    <label htmlFor={`${id}-manner`} className="mb-2 block text-sm font-medium">
                        {m.dot_manner_label()}
                    </label>
                    <Textarea
                        id={`${id}-manner`}
                        rows={2}
                        maxLength={1_000}
                        placeholder={m.dot_manner_hint()}
                        value={manner}
                        onChange={event => setManner(event.target.value)}
                        onBlur={saveManner}
                    />
                </div>
            </SettingsCard>
            <SettingsCard>
                <SettingsRow
                    title={m.assistant_settings_model()}
                    description={
                        dot.model === null || dot.modelUsed === dot.model
                            ? undefined
                            : dot.modelUsed === null
                              ? m.dot_model_missing_message()
                              : m.dot_model_changed_message({
                                    model: dot.model,
                                    used: dot.modelUsed ?? '',
                                })
                    }
                    control={
                        <AssistantModelPicker
                            connections={workspace.connections}
                            connectionId={dot.connectionId ?? workspace.defaultConnectionId}
                            modelId={dot.model ?? workspace.defaultModel}
                            reasoningLevel={dot.reasoningLevel as AssistantReasoningLevel | null}
                            disabled={change.isPending}
                            onSelectModel={({ connectionId, model }) =>
                                save({ connectionId, model })
                            }
                            onSelectReasoning={reasoningLevel => save({ reasoningLevel })}
                        />
                    }
                />
                <SettingsRow
                    className="flex-nowrap [&>span]:min-w-0"
                    title={m.dot_monthly_label()}
                    description={
                        used === null
                            ? undefined
                            : m.dot_monthly_used_note({
                                  percent: formatNumber(used, locale, {
                                      style: 'percent',
                                      maximumFractionDigits: 0,
                                  }),
                              })
                    }
                    control={
                        <Select
                            value={dotAmountOf(dot.monthlyTokens)}
                            disabled={change.isPending}
                            onValueChange={key => {
                                const amount = dotAmounts.find(item => item.key === key)
                                if (amount !== undefined) save({ monthlyTokens: amount.tokens })
                            }}>
                            <SelectTrigger
                                aria-label={m.dot_monthly_label()}
                                className="min-w-32 justify-between">
                                <SelectValue>
                                    {(key: string) => amountLabels[key as DotAmount]()}
                                </SelectValue>
                            </SelectTrigger>
                            <SelectContent align="end">
                                {dotAmounts.map(({ key }) => (
                                    <SelectItem key={key} value={key}>
                                        {amountLabels[key]()}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    }
                />
                <SettingsRow
                    title={m.dot_quiet_label()}
                    description={m.dot_quiet_note({ name: dot.name })}
                    control={
                        <div className="flex flex-wrap items-center gap-2">
                            {dot.quiet === null
                                ? null
                                : (['from', 'to'] as const).map(end => (
                                      <Input
                                          key={end}
                                          type="time"
                                          aria-label={
                                              end === 'from'
                                                  ? m.dot_quiet_from_label()
                                                  : m.dot_quiet_to_label()
                                          }
                                          className="w-32"
                                          defaultValue={clock(dot.quiet![end])}
                                          onBlur={event => {
                                              const minute = minutesOf(event.target.value)
                                              if (minute !== null && minute !== dot.quiet![end])
                                                  save({ quiet: { ...dot.quiet!, [end]: minute } })
                                          }}
                                      />
                                  ))}
                            <Switch
                                aria-label={m.dot_quiet_label()}
                                checked={dot.quiet !== null}
                                disabled={change.isPending}
                                onCheckedChange={on =>
                                    save({ quiet: on ? { from: 1_260, to: 480 } : null })
                                }
                            />
                        </div>
                    }
                />
                <SettingsRow
                    className="flex-nowrap [&>span]:min-w-0"
                    htmlFor={`${id}-learning`}
                    title={m.dot_learning_label()}
                    control={
                        <Switch
                            id={`${id}-learning`}
                            checked={dot.learning}
                            disabled={change.isPending}
                            onCheckedChange={learning => save({ learning })}
                        />
                    }
                />
            </SettingsCard>
            <div className="flex flex-wrap gap-2 px-1">
                <Button variant="ghost" onClick={() => void exportMemory().catch(() => {})}>
                    {m.dot_export_button()}
                </Button>
                <Button variant="ghost" onClick={() => setAsking('forget')}>
                    {m.dot_forget_all_button()}
                </Button>
                <Button
                    variant="ghost"
                    className="text-destructive-foreground"
                    onClick={() => setAsking('remove')}>
                    {m.dot_remove_button({ name: dot.name })}
                </Button>
            </div>
            <Confirm
                open={asking === 'forget'}
                title={m.dot_forget_all_title({ name: dot.name })}
                description={m.dot_forget_all_description()}
                action={m.dot_forget_all_button()}
                pending={change.isPending}
                onClose={() => setAsking(undefined)}
                onConfirm={() =>
                    change.mutate(
                        { path: '/memory', method: 'DELETE' },
                        { onSuccess: () => setAsking(undefined) }
                    )
                }
            />
            <RemoveDot dot={dot} open={asking === 'remove'} onClose={() => setAsking(undefined)} />
        </div>
    )
}

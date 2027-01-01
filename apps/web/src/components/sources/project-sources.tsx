// cspell:words officedocument opendocument openxmlformats presentationml spreadsheetml wordprocessingml
import { projectSourceLimits, readSourceAddress } from '@postdot/core'
import { Button } from '@postdot/ui/components/button'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@postdot/ui/components/dropdown-menu'
import { IconButton } from '@postdot/ui/components/icon-button'
import { Input } from '@postdot/ui/components/input'
import { Switch } from '@postdot/ui/components/switch'
import { Textarea } from '@postdot/ui/components/textarea'
import { cn } from '@postdot/ui/lib/utils'
import { ArrowLeftIcon } from '@solar-icons/react/linear/arrow-left'
import { ArrowRightUpIcon } from '@solar-icons/react/linear/arrow-right-up'
import { MenuDotsIcon } from '@solar-icons/react/linear/menu-dots'
import { NotesMinimalisticIcon } from '@solar-icons/react/linear/notes-minimalistic'
import { PaperclipIcon } from '@solar-icons/react/linear/paperclip'
import { PenIcon } from '@solar-icons/react/linear/pen'
import { RestartIcon } from '@solar-icons/react/linear/restart'
import { TrashBinMinimalisticIcon } from '@solar-icons/react/linear/trash-bin-minimalistic'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import {
    useEffect,
    useId,
    useRef,
    useState,
    type ComponentType,
    type FormEvent,
    type ReactNode,
} from 'react'

import { useAssistantWorkspace } from '@/components/assistant-workspace-context'
import {
    SettingsCard,
    SettingsErrorState,
    SettingsLoadingState,
} from '@/components/settings-layout'
import { GitHubIcon, GitHubPanel } from '@/components/sources/github-panel'
import { GoogleDriveIcon, GoogleDrivePanel } from '@/components/sources/google-drive-panel'
import { NotionIcon, NotionPanel } from '@/components/sources/notion-panel'
import { PrivateMark, serviceNames, type ServiceId } from '@/components/sources/service-parts'
import { SlackIcon, SlackPanel } from '@/components/sources/slack-panel'
import { SourceIcon } from '@/components/sources/source-icon'
import { SourceDocumentView } from '@/components/sources/source-pages'
import { api, formatApiError } from '@/lib/api'
import { useProjectDashboard } from '@/lib/dashboard-context'
import { botWords } from '@/lib/dots'
import { useLanguage } from '@/lib/i18n'
import { projectQueryKeys } from '@/lib/project-query-keys'
import {
    documentTitle,
    inReadingOrder,
    needsService,
    sourcePlaceLabel,
    sourceRefusal,
    sourceSize,
    sourceState,
    type ProjectSourceRow,
} from '@/lib/sources'
import { withFixedSpaces } from '@/lib/typography'
import * as m from '@/paraglide/messages.js'

const panels = {
    github: GitHubPanel,
    notion: NotionPanel,
    'google-drive': GoogleDrivePanel,
    slack: SlackPanel,
} as const
const serviceIcons: Readonly<Record<ServiceId, ComponentType<{ readonly className?: string }>>> = {
    github: GitHubIcon,
    notion: NotionIcon,
    'google-drive': GoogleDriveIcon,
    slack: SlackIcon,
}

/** How long a removed source keeps its line, with the way to take it back. */
const undoMs = 12_000

/**
 * What the Assistant and the bots of a project may read: its sites, its repositories, files and
 * notes. An address is added in the field that is always there; everything else happens on the line
 * of a source.
 */
export function ProjectSources({
    sourceId,
    service,
    refused,
    documentId,
    documentOffset,
    documentLength,
}: {
    readonly sourceId: string | undefined
    /** The service to open at first: the person comes back from its page. */
    readonly service: ServiceId | undefined
    /** Why its page sent them back without a connection. */
    readonly refused: string | undefined
    /** A document to read inside Postdot, from a citation or the list below. */
    readonly documentId: string | undefined
    readonly documentOffset: number | undefined
    readonly documentLength: number | undefined
}) {
    useLanguage()
    const { project, access } = useProjectDashboard()
    const client = useQueryClient()
    const navigate = useNavigate()
    const queryKey = projectQueryKeys.sources(project.id)
    const query = useQuery({
        queryKey,
        queryFn: () => api.listProjectSources(project.id),
        // A reading ends on the server: the line follows it.
        refetchInterval: ({ state }) =>
            state.data?.sources.some(source => source.state === 'reading') ? 2_500 : false,
    })
    const refresh = () => client.invalidateQueries({ queryKey })
    const canManage = query.data?.canManage === true && access.canWrite()
    const sources = query.data?.sources ?? []
    const shown = sources.find(source => source.id === sourceId)

    const [removed, setRemoved] = useState<readonly ProjectSourceRow[]>([])
    const timers = useRef(new Set<ReturnType<typeof setTimeout>>())
    useEffect(() => {
        const running = timers.current
        return () => running.forEach(clearTimeout)
    }, [])
    const [problem, setProblem] = useState<string | null>(null)
    /** The panel of a service, and the connection it gives access to again. */
    const [open, setOpen] = useState<{
        readonly service: ServiceId
        readonly reconnect?: string
        readonly refused?: string | undefined
    } | null>(service === undefined ? null : { service, refused })
    const forget = (id: string) => setRemoved(rows => rows.filter(row => row.id !== id))

    /** Does something to a source and reads the list again; says what went wrong. */
    async function act(work: () => Promise<unknown>): Promise<boolean> {
        setProblem(null)
        try {
            await work()
            return true
        } catch (error) {
            access.reportRefusal(error)
            setProblem(sourceRefusal(error))
            return false
        } finally {
            await refresh()
        }
    }
    async function remove(source: ProjectSourceRow) {
        if (!(await act(() => api.deleteProjectSource(project.id, source.id)))) return
        setRemoved(rows => [...rows.filter(row => row.id !== source.id), source])
        timers.current.add(setTimeout(() => forget(source.id), undoMs))
        if (sourceId !== undefined)
            void navigate({
                to: '/dashboard/projects/$projectId/bots',
                params: { projectId: project.id },
            })
    }
    async function restore(source: ProjectSourceRow) {
        await act(() => api.restoreProjectSource(project.id, source.id))
        forget(source.id)
    }
    const actions = (source: ProjectSourceRow): SourceActions => ({
        canManage,
        onRead: () => void act(() => api.refreshProjectSource(project.id, source.id)),
        onRename: name => act(() => api.updateProjectSource(project.id, source.id, { name })),
        onRemove: () => void remove(source),
        onService: service =>
            setOpen(
                source.connectionId === null
                    ? { service }
                    : { service, reconnect: source.connectionId }
            ),
    })

    const Panel = open === null ? undefined : panels[open.service]
    const known = new Set(sources.map(source => source.id))
    const rows = [
        ...sources.map(source => ({ source, gone: false })),
        ...removed.filter(row => !known.has(row.id)).map(source => ({ source, gone: true })),
    ].sort((a, b) => a.source.createdAt - b.source.createdAt)

    return (
        <>
            {query.isPending ? (
                <SettingsLoadingState label={m.common_loading()} />
            ) : query.isError ? (
                <SettingsErrorState
                    message={formatApiError(query.error)}
                    onRetry={() => void query.refetch()}
                    retryLabel={m.common_retry()}
                />
            ) : shown !== undefined ? (
                <SourceView
                    key={shown.id}
                    source={shown}
                    citedDocumentId={documentId}
                    citedOffset={documentOffset}
                    citedLength={documentLength}
                    problem={problem}
                    {...actions(shown)}
                    onOurs={ours => act(() => api.setProjectSourceOurs(project.id, shown.id, ours))}
                    onWrite={text =>
                        act(async () => {
                            await api.updateProjectSource(project.id, shown.id, { text })
                            await client.invalidateQueries({ queryKey: [...queryKey, shown.id] })
                        })
                    }
                />
            ) : (
                <section aria-labelledby="project-sources" className="space-y-3">
                    <div className="space-y-1">
                        <h2 id="project-sources" className="text-base font-semibold">
                            {m.project_bots_read_title()}
                        </h2>
                        <p className="text-sm text-muted-foreground">
                            {m.source_description({
                                bots: botWords().bots,
                                project: project.name,
                            })}
                            {sources.some(source => source.address !== null)
                                ? ` ${m.source_daily_note()}`
                                : null}
                        </p>
                    </div>
                    {canManage ? (
                        <AddSource
                            empty={rows.length === 0}
                            website={project.websiteUrl ?? null}
                            onAdded={refresh}
                        />
                    ) : null}
                    {problem === null ? null : (
                        <p role="alert" className="text-sm text-destructive-foreground">
                            {problem}
                        </p>
                    )}
                    {rows.length > 0 ? (
                        <SettingsCard>
                            <ul>
                                {rows.map(({ source, gone }) =>
                                    gone ? (
                                        <li
                                            key={source.id}
                                            role="status"
                                            className="flex min-h-14 items-center justify-between gap-3 px-4 py-2 text-sm text-muted-foreground">
                                            <span className="min-w-0 break-words">
                                                {m.source_removed_message({ name: source.name })}
                                            </span>
                                            <Button
                                                variant="ghost"
                                                onClick={() => void restore(source)}>
                                                {m.common_undo()}
                                            </Button>
                                        </li>
                                    ) : (
                                        <SourceRow
                                            key={source.id}
                                            source={source}
                                            {...actions(source)}
                                        />
                                    )
                                )}
                            </ul>
                        </SettingsCard>
                    ) : canManage ? null : (
                        <p className="text-sm text-muted-foreground">{m.source_empty_message()}</p>
                    )}
                    {canManage ? (
                        <AddWords
                            open={open?.service}
                            onAdded={refresh}
                            onService={service => setOpen({ service })}
                        />
                    ) : null}
                    {canManage && Panel !== undefined ? (
                        <Panel
                            key={`${open?.service}:${open?.reconnect}`}
                            sources={sources}
                            reconnect={open?.reconnect}
                            refused={open?.refused}
                            onChanged={refresh}
                            onClose={() => setOpen(null)}
                        />
                    ) : null}
                </section>
            )}
        </>
    )
}

interface SourceActions {
    readonly canManage: boolean
    readonly onRead: () => void
    readonly onRename: (name: string) => Promise<boolean>
    readonly onRemove: () => void
    readonly onService: (service: ServiceId) => void
}

const Busy = () => (
    <span
        aria-hidden="true"
        className="me-1.5 inline-block size-3 shrink-0 animate-spin rounded-full border-[1.5px] border-current border-e-transparent align-[-1px] motion-reduce:animate-none"
    />
)

function StateLine({ source }: { readonly source: ProjectSourceRow }) {
    const { locale } = useLanguage()
    const { project } = useProjectDashboard()
    const { busy, problem, text } = sourceState(source, project.timeZone, locale)
    return (
        <p
            role={busy ? 'status' : undefined}
            className="text-[13px] break-words text-muted-foreground">
            {busy ? <Busy /> : null}
            {problem === null ? null : (
                <span className="font-medium text-state-failed">{problem} </span>
            )}
            {text}
        </p>
    )
}

/** What can be done with a source, on its line and on its page. */
function SourceMenu({
    source,
    canManage,
    onRead,
    onRename,
    onRemove,
}: Omit<SourceActions, 'onRename' | 'onService'> & {
    readonly source: ProjectSourceRow
    readonly onRename: () => void
}) {
    const { address, kind, name, state } = source
    if (!canManage && address === null) return null
    return (
        <DropdownMenu>
            <DropdownMenuTrigger
                render={
                    <IconButton
                        label={`${m.performance_more_actions()}, ${name}`}
                        variant="ghost"
                        size="icon"
                        className="shrink-0 text-muted-foreground">
                        <MenuDotsIcon aria-hidden="true" />
                    </IconButton>
                }
            />
            <DropdownMenuContent align="end">
                {canManage && address !== null ? (
                    <DropdownMenuItem disabled={state === 'reading'} onClick={onRead}>
                        <RestartIcon aria-hidden="true" />
                        {m.source_read_again_button()}
                    </DropdownMenuItem>
                ) : null}
                {canManage ? (
                    <DropdownMenuItem onClick={onRename}>
                        <PenIcon aria-hidden="true" />
                        {m.project_tags_rename()}
                    </DropdownMenuItem>
                ) : null}
                {address === null ? null : (
                    <DropdownMenuItem
                        render={
                            <a href={address} target="_blank" rel="noopener noreferrer nofollow" />
                        }>
                        <ArrowRightUpIcon aria-hidden="true" className="rtl:-scale-x-100" />
                        {kind === 'repository'
                            ? m.source_open_repository_button()
                            : m.source_open_site_button()}
                    </DropdownMenuItem>
                )}
                {canManage ? (
                    <DropdownMenuItem variant="destructive" onClick={onRemove}>
                        <TrashBinMinimalisticIcon aria-hidden="true" />
                        {m.common_remove()}
                    </DropdownMenuItem>
                ) : null}
            </DropdownMenuContent>
        </DropdownMenu>
    )
}

/** The name, written over in its place. */
function RenameForm({
    source,
    onRename,
    onClose,
}: {
    readonly source: ProjectSourceRow
    readonly onRename: (name: string) => Promise<boolean>
    readonly onClose: () => void
}) {
    const [name, setName] = useState(source.name)
    return (
        <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={event => {
                event.preventDefault()
                if (name.trim() === '' || name.trim() === source.name) return onClose()
                void onRename(name.trim()).then(done => done && onClose())
            }}>
            <Input
                autoFocus
                aria-label={m.dot_name_label()}
                className="h-9 min-w-40 flex-1"
                maxLength={160}
                value={name}
                onChange={event => setName(event.target.value)}
                onKeyDown={event => {
                    if (event.key !== 'Escape') return
                    event.stopPropagation()
                    onClose()
                }}
            />
            <Button type="submit" size="sm">
                {m.common_save()}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={onClose}>
                {m.common_cancel()}
            </Button>
        </form>
    )
}

function SourceRow({
    source,
    canManage,
    onRead,
    onRename,
    onRemove,
    onService,
}: SourceActions & { readonly source: ProjectSourceRow }) {
    const [renaming, setRenaming] = useState(false)
    const { project } = useProjectDashboard()
    const place = sourcePlaceLabel(source)
    const needs = needsService(source)
    return (
        <li
            data-source={source.id}
            data-state={source.state}
            className="relative flex items-start gap-3 px-4 py-3 hover:bg-surface-hover">
            <SourceIcon kind={source.kind} address={source.address} className="mt-0.5" />
            <div className="min-w-0 flex-1 space-y-0.5">
                {renaming ? (
                    <div className="relative z-10">
                        <RenameForm
                            source={source}
                            onRename={onRename}
                            onClose={() => setRenaming(false)}
                        />
                    </div>
                ) : (
                    <p className="flex flex-wrap items-baseline gap-x-2">
                        <Link
                            to="/dashboard/projects/$projectId/bots"
                            params={{ projectId: project.id }}
                            search={{ source: source.id }}
                            className="min-w-0 rounded-sm text-sm font-medium break-words outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset">
                            <bdi>{source.name}</bdi>
                        </Link>
                        {source.connectionId === null ? null : <PrivateMark />}
                        {place === source.name ? null : (
                            <span className="min-w-0 truncate text-[13px] text-muted-foreground">
                                <bdi>{place}</bdi>
                            </span>
                        )}
                    </p>
                )}
                <StateLine source={source} />
            </div>
            <div className="relative z-10 flex items-center gap-1 self-center">
                {canManage && source.state === 'failed' && source.address !== null ? (
                    <Button
                        variant="secondary"
                        size="sm"
                        onClick={needs === null ? onRead : () => onService(needs.service)}>
                        {needs?.because === 'expired'
                            ? m.service_reconnect_button()
                            : needs?.because === 'private'
                              ? m.provider_connect_title({ provider: 'GitHub' })
                              : m.source_read_again_button()}
                    </Button>
                ) : null}
                <SourceMenu
                    source={source}
                    canManage={canManage}
                    onRead={onRead}
                    onRename={() => setRenaming(true)}
                    onRemove={onRemove}
                />
            </div>
        </li>
    )
}

const readableFiles =
    '.txt,.md,.markdown,.csv,.pdf,.docx,.xlsx,.pptx,.odt,.ods,.odp,.epub,.html,.htm,.rtf,text/plain,text/markdown,text/csv,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.openxmlformats-officedocument.presentationml.presentation,application/vnd.oasis.opendocument.text,application/vnd.oasis.opendocument.spreadsheet,application/vnd.oasis.opendocument.presentation,application/epub+zip,text/html,application/xhtml+xml,application/rtf,text/rtf'

/** Adds a source and says what went wrong. */
function useAdding(onAdded: () => Promise<unknown>) {
    const { project, access } = useProjectDashboard()
    const [pending, setPending] = useState(false)
    const [problem, setProblem] = useState<string | null>(null)
    async function add(input: Parameters<typeof api.createProjectSource>[1]): Promise<boolean> {
        setPending(true)
        setProblem(null)
        try {
            await api.createProjectSource(project.id, input)
            await onAdded()
            return true
        } catch (error) {
            access.reportRefusal(error)
            setProblem(sourceRefusal(error))
            return false
        } finally {
            setPending(false)
        }
    }
    return { add, pending, problem, setProblem }
}

/** The field that is always there, and under it what the address is before it is added. */
function AddSource({
    empty,
    website,
    onAdded,
}: {
    readonly empty: boolean
    /** The website of the project, offered while there is nothing yet. */
    readonly website: string | null
    readonly onAdded: () => Promise<unknown>
}) {
    const [typed, setTyped] = useState('')
    const [whole, setWhole] = useState(true)
    const { add, pending, problem, setProblem } = useAdding(onAdded)
    const problemId = useId()
    const found = readSourceAddress(typed)
    const site = website === null ? null : readSourceAddress(website)

    async function submit(event: FormEvent) {
        event.preventDefault()
        if (found === null) {
            if (typed.trim() !== '') setProblem(m.source_error_address_message())
            return
        }
        const input =
            found.kind === 'repository'
                ? { kind: 'repository' as const, address: found.address }
                : found.page === null || whole
                  ? { kind: 'site' as const, address: found.site }
                  : { kind: 'page' as const, address: found.page }
        if (await add(input)) {
            setTyped('')
            setWhole(true)
        }
    }

    return (
        <div className="space-y-3">
            <form className="relative" onSubmit={event => void submit(event)}>
                <Input
                    aria-label={m.source_address_label()}
                    aria-invalid={problem !== null && typed !== ''}
                    aria-describedby={problem === null ? undefined : problemId}
                    placeholder={m.source_address_label()}
                    autoCapitalize="none"
                    autoComplete="url"
                    autoCorrect="off"
                    inputMode="url"
                    spellCheck={false}
                    dir={typed === '' ? undefined : 'ltr'}
                    className="h-12 bg-surface-raised pe-24 page-sm:pe-32 placeholder:text-ellipsis pointer-coarse:h-14"
                    value={typed}
                    onChange={event => {
                        setTyped(event.target.value)
                        setProblem(null)
                    }}
                />
                <Button
                    type="submit"
                    className={cn(
                        'absolute top-1/2 h-9 -translate-y-1/2',
                        // The address reads left to right in every language: the button follows it.
                        typed === '' ? 'end-1.5' : 'right-1.5'
                    )}
                    variant={found === null ? 'secondary' : 'default'}
                    disabled={pending || typed.trim() === ''}>
                    {m.common_add()}
                </Button>
            </form>
            {problem === null ? null : (
                <p id={problemId} role="alert" className="text-sm text-destructive-foreground">
                    {problem}
                </p>
            )}
            {found !== null ? (
                <SettingsCard>
                    <div role="status" className="flex items-start gap-3 px-4 py-3">
                        <SourceIcon
                            kind={found.kind === 'repository' ? 'repository' : 'site'}
                            address={found.kind === 'repository' ? found.address : found.site}
                            className="mt-0.5"
                        />
                        <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium">
                                {found.kind === 'repository'
                                    ? m.source_repository_label({
                                          service: found.service === 'github' ? 'GitHub' : 'GitLab',
                                      })
                                    : m.source_site_label()}
                            </p>
                            <p className="text-[13px] break-words text-muted-foreground">
                                {found.kind === 'repository' ? (
                                    m.source_repository_note()
                                ) : (
                                    <bdi dir="ltr">{found.host}</bdi>
                                )}
                            </p>
                            {found.kind === 'web' && found.page !== null ? (
                                <WholeOrPage whole={whole} onChange={setWhole} />
                            ) : null}
                        </div>
                    </div>
                </SettingsCard>
            ) : empty && site?.kind === 'web' ? (
                <SettingsCard>
                    <div className="flex items-center gap-3 px-4 py-3">
                        <SourceIcon kind="site" address={site.site} />
                        <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium">
                                <bdi dir="ltr">{site.host}</bdi>
                            </p>
                            <p className="text-[13px] text-muted-foreground">
                                {m.source_project_site_label()}
                            </p>
                        </div>
                        <Button
                            variant="secondary"
                            aria-label={`${m.common_add()}, ${site.host}`}
                            disabled={pending}
                            onClick={() => void add({ kind: 'site', address: site.site })}>
                            {m.common_add()}
                        </Button>
                    </div>
                </SettingsCard>
            ) : null}
        </div>
    )
}

/** A file, a note, or a service to connect: what has no address to write. */
function AddWords({
    open,
    onAdded,
    onService,
}: {
    /** The service whose panel is open. */
    readonly open: ServiceId | undefined
    readonly onAdded: () => Promise<unknown>
    readonly onService: (service: ServiceId) => void
}) {
    const [writing, setWriting] = useState(false)
    const [note, setNote] = useState('')
    const { add, pending, problem, setProblem } = useAdding(onAdded)
    const files = useRef<HTMLInputElement>(null)

    async function send(file: File) {
        if (file.size > projectSourceLimits.maxFileBytes)
            return setProblem(m.source_error_large_message())
        const bytes = new Uint8Array(await file.arrayBuffer())
        let binary = ''
        for (let at = 0; at < bytes.length; at += 32_768)
            binary += String.fromCharCode(...bytes.subarray(at, at + 32_768))
        await add({ file: { name: file.name, base64: btoa(binary) } })
    }

    return (
        <div className="space-y-3">
            {problem === null ? null : (
                <p role="alert" className="text-sm text-destructive-foreground">
                    {problem}
                </p>
            )}
            {writing ? (
                <SettingsCard>
                    <form
                        className="space-y-2 px-4 py-3"
                        onSubmit={event => {
                            event.preventDefault()
                            if (note.trim() === '') return
                            void add({ kind: 'note', text: note.trim() }).then(done => {
                                if (!done) return
                                setNote('')
                                setWriting(false)
                            })
                        }}>
                        <Textarea
                            autoFocus
                            aria-label={m.source_note_label()}
                            placeholder={m.source_note_hint()}
                            dir="auto"
                            rows={4}
                            maxLength={projectSourceLimits.maxNoteChars}
                            value={note}
                            onChange={event => setNote(event.target.value)}
                        />
                        <div className="flex gap-2">
                            <Button
                                type="submit"
                                size="sm"
                                disabled={pending || note.trim() === ''}>
                                {m.common_add()}
                            </Button>
                            <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() => setWriting(false)}>
                                {m.common_cancel()}
                            </Button>
                        </div>
                    </form>
                </SettingsCard>
            ) : (
                <div className="-mx-2 flex flex-wrap gap-1">
                    <input
                        ref={files}
                        type="file"
                        accept={readableFiles}
                        aria-label={m.source_file_label()}
                        className="hidden"
                        onChange={event => {
                            const [file] = event.currentTarget.files ?? []
                            event.currentTarget.value = ''
                            if (file) void send(file)
                        }}
                    />
                    <Button
                        variant="ghost"
                        className="text-muted-foreground"
                        disabled={pending}
                        onClick={() => files.current?.click()}>
                        <PaperclipIcon aria-hidden="true" />
                        {m.source_file_label()}
                    </Button>
                    <Button
                        variant="ghost"
                        className="text-muted-foreground"
                        disabled={pending}
                        onClick={() => setWriting(true)}>
                        <NotesMinimalisticIcon aria-hidden="true" />
                        {m.source_note_label()}
                    </Button>
                    {(Object.keys(serviceIcons) as ServiceId[]).map(service => {
                        const Mark = serviceIcons[service]
                        return (
                            <Button
                                key={service}
                                variant="ghost"
                                className="text-muted-foreground aria-expanded:text-foreground"
                                aria-expanded={open === service}
                                onClick={() => onService(service)}>
                                <Mark className="size-4" />
                                {serviceNames[service]}
                            </Button>
                        )
                    })}
                </div>
            )}
        </div>
    )
}

/** The address leads to one page: the whole site, or that page only. */
function WholeOrPage({
    whole,
    onChange,
}: {
    readonly whole: boolean
    readonly onChange: (whole: boolean) => void
}) {
    const name = useId()
    const option = (value: boolean, label: string): ReactNode => (
        <label
            className={cn(
                'flex min-h-9 flex-1 cursor-pointer items-center justify-center rounded-md px-3 py-1.5 text-center text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring pointer-coarse:min-h-11',
                whole === value
                    ? 'bg-action text-action-foreground'
                    : 'text-muted-foreground hover:text-foreground'
            )}>
            <input
                type="radio"
                name={name}
                className="sr-only"
                checked={whole === value}
                onChange={() => onChange(value)}
            />
            {label}
        </label>
    )
    return (
        <div
            role="radiogroup"
            aria-label={m.source_site_label()}
            className="mt-3 flex gap-0.5 rounded-md bg-surface-control">
            {option(true, m.source_whole_site_label())}
            {option(false, m.source_one_page_label())}
        </div>
    )
}

/** One source: how it is, whether it is ours, and what was read of it. */
function SourceView({
    source,
    problem,
    citedDocumentId,
    citedOffset,
    citedLength,
    canManage,
    onRead,
    onRename,
    onRemove,
    onOurs,
    onWrite,
}: SourceActions & {
    readonly source: ProjectSourceRow
    readonly problem: string | null
    readonly citedDocumentId: string | undefined
    readonly citedOffset: number | undefined
    readonly citedLength: number | undefined
    readonly onOurs: (ours: boolean) => Promise<boolean>
    readonly onWrite: (text: string) => Promise<boolean>
}) {
    const { locale } = useLanguage()
    const { project } = useProjectDashboard()
    const { enabled } = useAssistantWorkspace()
    const [renaming, setRenaming] = useState(false)
    const [saving, setSaving] = useState(false)
    const [openDocumentId, setOpenDocumentId] = useState<string | undefined>(citedDocumentId)
    const [citation, setCitation] = useState<{
        readonly offset?: number
        readonly length?: number
    } | null>(citedDocumentId === undefined ? null : { offset: citedOffset, length: citedLength })
    useEffect(() => {
        setOpenDocumentId(citedDocumentId)
        setCitation(
            citedDocumentId === undefined ? null : { offset: citedOffset, length: citedLength }
        )
    }, [citedDocumentId, citedOffset, citedLength])
    const switchId = useId()
    const place = sourcePlaceLabel(source)
    const detail = useQuery({
        queryKey: [...projectQueryKeys.sources(project.id), source.id, source.lastReadAt],
        queryFn: () => api.getProjectSource(project.id, source.id),
    })
    const repository = source.kind === 'repository'
    const read = detail.data?.documents ?? []
    const documents = repository ? inReadingOrder(read) : read
    const words = { bot: botWords().bot, level: m.permission_level_alone_label() }
    return (
        <div className="space-y-6">
            <header className="flex items-start gap-2">
                <Link
                    to="/dashboard/projects/$projectId/bots"
                    params={{ projectId: project.id }}
                    aria-label={m.project_bots_tab()}
                    className="-ms-2 grid size-9 shrink-0 place-items-center rounded-md outline-none hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-ring">
                    <ArrowLeftIcon aria-hidden="true" className="size-5 rtl:-scale-x-100" />
                </Link>
                <div className="min-w-0 flex-1 space-y-0.5 pt-1">
                    {renaming ? (
                        <RenameForm
                            source={source}
                            onRename={onRename}
                            onClose={() => setRenaming(false)}
                        />
                    ) : (
                        <h2 className="text-lg leading-7 font-semibold break-words">
                            <bdi>{source.name}</bdi>
                        </h2>
                    )}
                    {place === source.name ? null : (
                        <p className="text-[13px] break-words text-muted-foreground">
                            <bdi>{place}</bdi>
                        </p>
                    )}
                    <StateLine source={source} />
                </div>
                {canManage && source.address !== null ? (
                    <Button
                        variant="secondary"
                        disabled={source.state === 'reading'}
                        onClick={onRead}>
                        {m.source_read_again_button()}
                    </Button>
                ) : null}
                <SourceMenu
                    source={source}
                    canManage={canManage}
                    onRead={onRead}
                    onRename={() => setRenaming(true)}
                    onRemove={onRemove}
                />
            </header>
            {problem === null ? null : (
                <p role="alert" className="text-sm text-destructive-foreground">
                    {problem}
                </p>
            )}
            {enabled ? (
                <div className="space-y-2">
                    <SettingsCard>
                        <div className="flex items-start gap-6 px-4 py-3">
                            <div className="min-w-0 flex-1">
                                <label htmlFor={switchId} className="text-sm font-medium">
                                    {m.source_ours_label()}
                                </label>
                                <p
                                    id={`${switchId}-hint`}
                                    className="mt-0.5 text-[13px] text-muted-foreground">
                                    {withFixedSpaces(
                                        repository
                                            ? m.source_ours_repository_description(words)
                                            : m.source_ours_description(words)
                                    )}
                                </p>
                            </div>
                            <Switch
                                id={switchId}
                                aria-describedby={`${switchId}-hint`}
                                className="mt-0.5"
                                checked={source.ours}
                                disabled={!canManage || saving}
                                onCheckedChange={ours => {
                                    setSaving(true)
                                    void onOurs(ours).finally(() => setSaving(false))
                                }}
                            />
                        </div>
                    </SettingsCard>
                    <p className="px-1 text-[13px] text-muted-foreground">
                        {withFixedSpaces(
                            [
                                ...(source.ours ? [] : [m.source_ours_off_hint(words)]),
                                ...(repository ? [m.source_ours_issues_hint(words)] : []),
                            ].join(' ')
                        )}
                    </p>
                </div>
            ) : null}
            {openDocumentId === undefined ? null : (
                <SourceDocumentView
                    key={`${openDocumentId}:${citation?.offset ?? ''}:${citation?.length ?? ''}`}
                    projectId={project.id}
                    sourceId={source.id}
                    documentId={openDocumentId}
                    title={documentTitle(
                        documents.find(document => document.id === openDocumentId) ?? {
                            path: '',
                            title: source.name,
                        }
                    )}
                    {...(citation?.offset === undefined
                        ? {}
                        : { offset: citation.offset, length: citation.length })}
                    onClose={() => {
                        setOpenDocumentId(undefined)
                        setCitation(null)
                    }}
                />
            )}
            {source.kind === 'note' ? (
                detail.data === undefined ? null : (
                    <NoteText
                        key={detail.data.text}
                        text={detail.data.text ?? ''}
                        canManage={canManage}
                        onWrite={onWrite}
                    />
                )
            ) : detail.isPending && source.documentCount > 0 ? (
                <SettingsLoadingState label={m.common_loading()} />
            ) : documents.length > 0 ? (
                <section aria-labelledby={`${switchId}-pages`} className="space-y-2">
                    <h3
                        id={`${switchId}-pages`}
                        className="px-1 text-[13px] font-medium text-muted-foreground">
                        {sourceSize(source) ?? m.source_read_in_postdot_button()}
                    </h3>
                    <SettingsCard>
                        <ul lang={locale}>
                            {documents.map(document => {
                                const inside =
                                    source.connectionId !== null || source.kind === 'file'
                                const outside = /^https?:\/\//u.test(document.address)
                                return (
                                    <li key={document.id}>
                                        {inside ? (
                                            <div
                                                className={cn(
                                                    'flex min-h-10 items-center gap-4 px-4 py-2 text-sm',
                                                    openDocumentId === document.id &&
                                                        'bg-surface-hover'
                                                )}>
                                                <button
                                                    type="button"
                                                    aria-label={`${m.source_read_in_postdot_button()}, ${documentTitle(document)}, ${source.name}`}
                                                    aria-current={
                                                        openDocumentId === document.id
                                                            ? true
                                                            : undefined
                                                    }
                                                    onClick={() => {
                                                        setCitation(null)
                                                        setOpenDocumentId(document.id)
                                                    }}
                                                    className="min-w-0 flex-1 cursor-pointer text-start outline-none focus-visible:ring-2 focus-visible:ring-ring">
                                                    <bdi className="break-words">
                                                        {documentTitle(document)}
                                                    </bdi>
                                                </button>
                                                {outside ? (
                                                    <a
                                                        href={document.address}
                                                        target="_blank"
                                                        rel="noopener noreferrer nofollow"
                                                        aria-label={`${m.media_open_action()}, ${documentTitle(document)}, ${source.name}`}
                                                        className="grid size-8 shrink-0 place-items-center rounded-md text-muted-foreground outline-none hover:bg-surface-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
                                                        <ArrowRightUpIcon
                                                            aria-hidden="true"
                                                            className="size-4 shrink-0 rtl:-scale-x-100"
                                                        />
                                                    </a>
                                                ) : null}
                                            </div>
                                        ) : (
                                            <a
                                                href={document.address}
                                                target="_blank"
                                                rel="noopener noreferrer nofollow"
                                                className="flex min-h-10 items-center justify-between gap-4 px-4 py-2 text-sm outline-none hover:bg-surface-hover focus-visible:bg-surface-hover">
                                                <bdi className="min-w-0 break-words">
                                                    {documentTitle(document)}
                                                </bdi>
                                                <ArrowRightUpIcon
                                                    aria-hidden="true"
                                                    className="size-4 shrink-0 text-muted-foreground rtl:-scale-x-100"
                                                />
                                            </a>
                                        )}
                                    </li>
                                )
                            })}
                        </ul>
                    </SettingsCard>
                </section>
            ) : null}
        </div>
    )
}

/** A note is read first, and written over in its place. */
function NoteText({
    text,
    canManage,
    onWrite,
}: {
    readonly text: string
    readonly canManage: boolean
    readonly onWrite: (text: string) => Promise<boolean>
}) {
    const [draft, setDraft] = useState<string | null>(null)
    return (
        <SettingsCard>
            {draft === null ? (
                <div className="flex items-start gap-2 px-4 py-3">
                    <p
                        dir="auto"
                        className="min-w-0 flex-1 text-sm break-words whitespace-pre-wrap">
                        {text}
                    </p>
                    {canManage ? (
                        <IconButton
                            label={m.common_edit()}
                            variant="ghost"
                            size="icon"
                            className="text-muted-foreground"
                            onClick={() => setDraft(text)}>
                            <PenIcon aria-hidden="true" />
                        </IconButton>
                    ) : null}
                </div>
            ) : (
                <form
                    className="space-y-2 px-4 py-3"
                    onSubmit={event => {
                        event.preventDefault()
                        if (draft.trim() !== '')
                            void onWrite(draft.trim()).then(done => done && setDraft(null))
                    }}>
                    <Textarea
                        autoFocus
                        aria-label={m.source_note_label()}
                        dir="auto"
                        rows={8}
                        maxLength={projectSourceLimits.maxNoteChars}
                        value={draft}
                        onChange={event => setDraft(event.target.value)}
                    />
                    <div className="flex gap-2">
                        <Button type="submit" size="sm" disabled={draft.trim() === ''}>
                            {m.common_save()}
                        </Button>
                        <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => setDraft(null)}>
                            {m.common_cancel()}
                        </Button>
                    </div>
                </form>
            )}
        </SettingsCard>
    )
}

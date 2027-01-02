import { serviceOfCard, type AssistantBlock, type BlockPlace } from '@postdot/core'
import { Button, buttonVariants } from '@postdot/ui/components/button'
import { Input } from '@postdot/ui/components/input'
import { CheckIcon } from '@solar-icons/react/linear/check'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useEffect, useEffectEvent, useId, useMemo, useState, type ReactNode } from 'react'

import { ChannelAvatar } from '@/components/identity-visuals'
import { GitHubConnect, GitHubIcon, Repositories } from '@/components/sources/github-panel'
import {
    GoogleDriveConnect,
    GoogleDriveFiles,
    GoogleDriveIcon,
} from '@/components/sources/google-drive-panel'
import { NotionConnect, NotionIcon, NotionPages } from '@/components/sources/notion-panel'
import {
    Outside,
    PrivateNote,
    Problem,
    SecretInput,
    serviceNames,
    ServiceProjectProvider,
    ServiceScope,
    serviceRefusal,
    useServices,
    type ServiceConnection,
    type ServiceId,
} from '@/components/sources/service-parts'
import { SlackChannels, SlackConnect, SlackIcon } from '@/components/sources/slack-panel'
import { api, ApiError, formatApiError } from '@/lib/api'
import { copyToClipboard } from '@/lib/clipboard'
import { useDashboardGlobal } from '@/lib/dashboard-context'
import { formatList } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import { projectQueryKeys } from '@/lib/project-query-keys'
import { projectResourceQueries } from '@/lib/project-resources'
import { sourceState } from '@/lib/sources'
import { withFixedSpaces } from '@/lib/typography'
import * as m from '@/paraglide/messages.js'
import { getLocale } from '@/paraglide/runtime.js'
import { connectionFields, connectionValues } from '@/providers/connection-fields'
import { providerRegistry } from '@/providers/registry'

type ConnectBlock = Extract<AssistantBlock, { kind: 'connect' }>

/**
 * Something to connect, in the conversation. What is typed goes from here to the route that keeps
 * it: no message and no model ever holds it. The card reads what is connected, so it says the same
 * thing tomorrow, and when it was done somewhere else.
 */
export function ConnectCard({
    block,
    place,
    onConnected,
}: {
    readonly block: ConnectBlock
    readonly place: BlockPlace
    /** Tells the conversation, where nobody else does; absent while it cannot hear. */
    readonly onConnected?: ((said: string) => void) | undefined
}) {
    /** Said once, and only about what was connected on this card, now. */
    const [news, setNews] = useState<string | null>(null)
    const tell = useEffectEvent((said: string) => {
        setNews(null)
        onConnected?.(said)
    })
    const hears = onConnected !== undefined
    useEffect(() => {
        if (news !== null && hears) tell(news)
    }, [news, hears])
    const props = { block, place, onDone: setNews }
    const service = serviceOfCard(block.what)
    return service !== undefined ? (
        <ServiceCard {...props} service={service} />
    ) : (
        <AccountCard {...props} />
    )
}

interface CardProps {
    readonly block: ConnectBlock
    readonly place: BlockPlace
    readonly onDone: (said: string) => void
}

function Frame({
    icon,
    title,
    about,
    scope,
    children,
}: {
    readonly icon: ReactNode
    readonly title: string
    /** The repository it is for. */
    readonly about?: string | undefined
    /** Who will read it. */
    readonly scope?: ReactNode
    readonly children?: ReactNode
}) {
    return (
        <section
            aria-label={about === undefined ? title : `${title}, ${about}`}
            className="max-w-[30rem] min-w-0 space-y-3 rounded-md bg-surface-raised p-4">
            <header className="flex items-start gap-2.5">
                {icon}
                <p className="min-w-0 flex-1 truncate text-sm font-medium">
                    {title}
                    {about === undefined ? null : (
                        <bdi dir="ltr" className="ms-2 font-normal">
                            {about}
                        </bdi>
                    )}
                    {scope}
                </p>
            </header>
            {children}
        </section>
    )
}

const Done = ({ name, children }: { readonly name: string; readonly children?: ReactNode }) => (
    <div className="flex gap-2 text-sm">
        <CheckIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />
        <div className="min-w-0 space-y-0.5">
            <p role="status" className="break-words">
                {withFixedSpaces(m.connect_done_message({ name }))}
            </p>
            {children}
        </div>
    </div>
)

const Loading = () => (
    <p role="status" className="text-sm text-muted-foreground">
        {m.common_loading()}
    </p>
)

const marks = {
    github: GitHubIcon,
    notion: NotionIcon,
    'google-drive': GoogleDriveIcon,
    slack: SlackIcon,
} as const

function ServiceCard({
    block: { projectId, projectName, about, askedAt },
    service,
    place,
    onDone,
}: CardProps & { readonly service: ServiceId }) {
    const { locale } = useLanguage()
    const client = useQueryClient()
    const services = useServices(projectId)
    const sources = useQuery({
        queryKey: projectQueryKeys.sources(projectId),
        queryFn: () => api.listProjectSources(projectId),
        refetchInterval: ({ state }) =>
            state.data?.sources.some(source => source.state === 'reading') ? 2_500 : false,
    })
    /** Something was done on this card: the news is told once it is read. */
    const [here, setHere] = useState(false)
    const [choosing, setChoosing] = useState(false)
    const [adding, setAdding] = useState(false)
    const [problem, setProblem] = useState<string | null>(null)
    const name = serviceNames[service]
    const rows = sources.data?.sources ?? []
    const connection = services.data?.connections.find(row => row.service === service)
    const before = rows.find(
        row => row.address?.toLowerCase() === `https://github.com/${about}`.toLowerCase()
    )
    const given = rows.filter(
        row =>
            row.connectionId !== null &&
            row.connectionId === connection?.id &&
            (about === undefined ? row.createdAt >= askedAt : row === before)
    )
    // It answers once it is read: before that, the conversation could not use it.
    // A failed first read is not usable either, so it never earns the done message.
    const read =
        given.length > 0 && given.every(({ state }) => state === 'ready' || state === 'partly_read')
    const failed = given.some(({ state }) => state === 'failed')
    const names = formatList(
        given.map(source => source.name),
        getLocale(),
        'unit'
    )
    const tell = useEffectEvent(() => {
        setHere(false)
        onDone(m.connect_done_message({ name: `${name} (${names})` }))
    })
    useEffect(() => {
        if (here && read) tell()
    }, [here, read])
    const project = useMemo(
        () => ({ id: projectId, name: projectName, onRefused: () => {} }),
        [projectId, projectName]
    )
    // Asked again further down, it is answered there.
    if (place.again && given.length === 0) return null
    const refresh = async () => {
        setHere(true)
        await client.invalidateQueries({ queryKey: projectQueryKeys.services(projectId) })
        await client.invalidateQueries({ queryKey: projectQueryKeys.sources(projectId) })
    }
    async function add(connectionId: string) {
        setAdding(true)
        setProblem(null)
        try {
            // Added before as a public one, it could not be read: the connection takes its place.
            if (before !== undefined) await api.deleteProjectSource(projectId, before.id)
            await api.addGitHubSource(projectId, connectionId, about!)
        } catch (error) {
            setProblem(
                error instanceof ApiError && error.code === 'not_found'
                    ? m.github_not_shared_message()
                    : serviceRefusal(service, error)
            )
        } finally {
            await refresh()
            setAdding(false)
        }
    }
    /** The repository that was asked for is added as soon as the key opens it. */
    async function connected() {
        await refresh()
        const { connections } = await client.fetchQuery({
            queryKey: projectQueryKeys.services(projectId),
            queryFn: () => api.listProjectServices(projectId),
            staleTime: 2_000,
        })
        const held = connections.find(row => row.service === service && row.state === 'active')
        if (about !== undefined && held !== undefined) await add(held.id)
    }
    const Mark = marks[service]
    const choose = (held: ServiceConnection) =>
        service === 'github' ? (
            <Repositories connection={held} sources={rows} onChanged={refresh} />
        ) : service === 'google-drive' ? (
            <GoogleDriveFiles connection={held} sources={rows} onChanged={refresh} />
        ) : service === 'slack' ? (
            <SlackChannels connection={held} sources={rows} onChanged={refresh} />
        ) : (
            <NotionPages connection={held} sources={rows} onChanged={refresh} />
        )
    return (
        <ServiceProjectProvider value={project}>
            <Frame
                icon={<Mark />}
                title={name}
                about={about}
                scope={<ServiceScope project={projectName} />}>
                {services.isError || sources.isError ? (
                    <Problem
                        onRetry={() => {
                            void services.refetch()
                            void sources.refetch()
                        }}>
                        {serviceRefusal(service, services.error ?? sources.error)}
                    </Problem>
                ) : services.data === undefined || sources.data === undefined ? (
                    <Loading />
                ) : given.length > 0 && failed && !choosing ? (
                    <div className="space-y-1">
                        {given.map(source => {
                            const { problem, text } = sourceState(
                                source,
                                Intl.DateTimeFormat().resolvedOptions().timeZone,
                                locale
                            )
                            return (
                                <p key={source.id} className="text-sm text-muted-foreground">
                                    {problem === null ? text : `${problem} ${text}`}
                                </p>
                            )
                        })}
                    </div>
                ) : given.length > 0 && !choosing ? (
                    <Done name={names}>
                        {given.map(source => {
                            const { problem, text } = sourceState(
                                source,
                                Intl.DateTimeFormat().resolvedOptions().timeZone,
                                locale
                            )
                            return (
                                <p key={source.id} className="text-[13px] text-muted-foreground">
                                    {problem === null ? text : `${problem} ${text}`}
                                </p>
                            )
                        })}
                        {about === undefined ? (
                            <Button
                                variant="link"
                                size="sm"
                                className="h-auto p-0 pointer-coarse:min-h-10"
                                onClick={() => setChoosing(true)}>
                                {service === 'github'
                                    ? m.github_find_label()
                                    : service === 'notion'
                                      ? m.notion_find_label()
                                      : m.drive_choose_button()}
                            </Button>
                        ) : null}
                    </Done>
                ) : connection?.state !== 'active' ? (
                    service === 'github' ? (
                        <GitHubConnect
                            about={about}
                            connectionId={connection?.id}
                            onConnected={connected}
                        />
                    ) : service === 'google-drive' ? (
                        <GoogleDriveConnect connectionId={connection?.id} onConnected={connected} />
                    ) : service === 'slack' ? (
                        <SlackConnect connectionId={connection?.id} onConnected={connected} />
                    ) : (
                        <NotionConnect connectionId={connection?.id} onConnected={connected} />
                    )
                ) : about !== undefined && !choosing ? (
                    <div className="space-y-3">
                        {problem === null ? null : <Problem>{problem}</Problem>}
                        <div className="flex flex-wrap gap-2">
                            <Button disabled={adding} onClick={() => void add(connection.id)}>
                                {problem === null ? m.common_add() : m.common_retry()}
                            </Button>
                            {problem === null ? null : (
                                <Button variant="ghost" onClick={() => setChoosing(true)}>
                                    {m.github_find_label()}
                                </Button>
                            )}
                        </div>
                    </div>
                ) : (
                    choose(connection)
                )}
            </Frame>
        </ServiceProjectProvider>
    )
}

/** An account that posts: with a key typed here, or approved on the page of the network. */
function AccountCard({ block, place, onDone }: CardProps) {
    const { projectId, what: network, askedAt } = block
    const client = useQueryClient()
    const channels = useQuery(projectResourceQueries.channels(projectId))
    const connections = useQuery(projectResourceQueries.connections(projectId))
    const presets = useQuery({
        queryKey: ['channel-profile-presets'],
        queryFn: () => api.listChannelProfilePresets(),
        staleTime: 300_000,
    })
    const [typed, setTyped] = useState<Readonly<Record<string, string>>>({})
    const [pending, setPending] = useState(false)
    const [problem, setProblem] = useState<string | null>(null)
    /** The page of the network that is open in another tab. */
    const [asked, setAsked] = useState<{
        readonly channelId: string
        readonly linkId: string
        readonly url: string
    } | null>(null)
    const { isInstanceAdmin } = useDashboardGlobal()
    const [copied, setCopied] = useState(false)
    const id = useId()
    const definition = providerRegistry.get(network)
    const label = definition?.name ?? network
    const form = presets.data?.presets.find(preset => preset.id === network)?.connection
    const ofNetwork = (channels.data?.channels ?? []).filter(
        channel =>
            channel.state === 'active' &&
            channel.executionMode !== 'manual' &&
            channel.execution.kind === 'built_in' &&
            channel.execution.contractId === network
    )
    const active = new Map(
        (connections.data?.connections ?? [])
            .filter(({ state }) => state === 'active')
            .map(connection => [connection.channelId, connection])
    )
    const done = ofNetwork.find(
        channel =>
            channel.id === block.channelId || (active.get(channel.id)?.createdAt ?? 0) >= askedAt
    )
    const account = done === undefined ? undefined : active.get(done.id)

    async function finish(said: string) {
        setAsked(null)
        setTyped({})
        onDone(said)
        await client.invalidateQueries({ queryKey: projectQueryKeys.data(projectId) })
    }
    const check = useEffectEvent(async (link: NonNullable<typeof asked>) => {
        const { link: now } = await api.readConnectionLink(projectId, link.channelId, link.linkId)
        if (now.state === 'connected') return finish(m.connect_done_message({ name: label }))
        if (now.state === 'expired' || now.lastOutcome !== null) {
            setAsked(null)
            setProblem(m.connect_refused_message())
        }
    })
    useEffect(() => {
        if (asked === null) return
        // The network blinked: the next look tells.
        const timer = setInterval(() => void check(asked).catch(() => {}), 3_000)
        return () => clearInterval(timer)
    }, [asked])

    if (place.again && account === undefined) return null
    const fields = connectionFields(definition?.connectionFields, form?.fields ?? [])
    // What they already said of the account is filled in; they may write over it.
    const open = fields.find(({ secret, required }) => required && !secret)?.name
    const filled =
        open === undefined || block.account === undefined
            ? typed
            : { [open]: block.account, ...typed }
    const values = connectionValues(fields, filled)

    async function connect() {
        if (form === undefined || values === null) return
        setPending(true)
        setProblem(null)
        // Opened by the press itself: a browser stops a tab that comes later.
        const tab = form.method === 'link' ? window.open('', '_blank') : null
        try {
            const channelId =
                block.channelId ??
                ofNetwork.find(channel => !active.has(channel.id))?.id ??
                (await api.createChannel(projectId, label, network as never)).channel.id
            if (form.method === 'token') {
                await api.connectWithKey(projectId, channelId, network, values)
                await finish(m.connect_done_message({ name: label }))
                return
            }
            const { link, url } = await api.createConnectionLink(
                projectId,
                channelId,
                values as Record<string, string>
            )
            setAsked({ channelId, linkId: link.id, url })
            if (tab !== null) {
                tab.opener = null
                tab.location.href = url
            }
        } catch (error) {
            tab?.close()
            setProblem(
                error instanceof ApiError && error.status < 500 && error.status !== 403
                    ? m.connect_refused_message()
                    : formatApiError(error)
            )
            // A channel made for this waits for its account.
            await client.invalidateQueries({ queryKey: projectQueryKeys.channels(projectId) })
        } finally {
            setPending(false)
        }
    }
    const failed = channels.error ?? connections.error ?? presets.error
    return (
        <Frame
            icon={
                <ChannelAvatar
                    size="sm"
                    channel={{ id: network, name: label, profileId: network, imageUrl: null }}
                />
            }
            title={label}>
            {failed !== null ? (
                <Problem
                    onRetry={() => {
                        void channels.refetch()
                        void connections.refetch()
                        void presets.refetch()
                    }}>
                    {formatApiError(failed)}
                </Problem>
            ) : channels.isPending || connections.isPending || presets.isPending ? (
                <Loading />
            ) : account !== undefined ? (
                <Done name={account.destination?.name ?? account.externalAccountName ?? label} />
            ) : form === undefined || !form.ready ? (
                <div className="space-y-3">
                    <p className="text-sm text-muted-foreground">
                        {withFixedSpaces(m.channel_platform_setup_missing({ platform: label }))}
                    </p>
                    {isInstanceAdmin ? (
                        <Link
                            to="/dashboard/settings/provider-applications"
                            search={{ projectId, workspaceId: undefined }}
                            className={buttonVariants({ variant: 'secondary' })}>
                            {m.channel_setup_platform({ platform: label })}
                        </Link>
                    ) : null}
                </div>
            ) : asked !== null ? (
                <div className="space-y-3">
                    <p role="status" className="text-sm">
                        {withFixedSpaces(m.connect_finish_message())}
                    </p>
                    <div className="flex flex-wrap gap-2">
                        <Outside href={asked.url}>
                            {m.connect_open_again_button({ provider: label })}
                        </Outside>
                        <Button
                            variant="ghost"
                            onClick={() => void copyToClipboard(asked.url).then(setCopied)}>
                            {copied ? m.access_copied() : m.connect_copy_link_button()}
                        </Button>
                    </div>
                </div>
            ) : (
                <form
                    noValidate
                    aria-busy={pending}
                    className="space-y-3"
                    onSubmit={event => {
                        event.preventDefault()
                        void connect()
                    }}>
                    {fields.map(field => {
                        const Field = field.secret ? SecretInput : Input
                        const fieldId = `${id}-${field.name}`
                        return (
                            <div key={field.name} className="space-y-1.5">
                                <label htmlFor={fieldId} className="block text-sm">
                                    {field.label}
                                </label>
                                <Field
                                    id={fieldId}
                                    dir="ltr"
                                    autoComplete="off"
                                    spellCheck={false}
                                    disabled={pending}
                                    aria-describedby={
                                        field.help === undefined ? undefined : `${fieldId}-help`
                                    }
                                    value={filled[field.name] ?? ''}
                                    onChange={event => {
                                        const { value } = event.target
                                        setTyped(now => ({ ...now, [field.name]: value }))
                                        setProblem(null)
                                    }}
                                />
                                {field.help === undefined ? null : (
                                    <p
                                        id={`${fieldId}-help`}
                                        className="text-[13px] text-muted-foreground">
                                        {withFixedSpaces(field.help)}
                                    </p>
                                )}
                            </div>
                        )
                    })}
                    {problem === null ? null : <Problem>{problem}</Problem>}
                    <Button type="submit" size="lg" disabled={pending || values === null}>
                        {m.provider_connect_title({ provider: label })}
                    </Button>
                    {fields.some(({ secret }) => secret) ? <PrivateNote /> : null}
                </form>
            )}
        </Frame>
    )
}

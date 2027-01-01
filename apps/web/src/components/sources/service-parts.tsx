// cspell:ignore lpignore
import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogClose,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { IconButton } from '@postdot/ui/components/icon-button'
import { Input } from '@postdot/ui/components/input'
import { ArrowRightUpIcon } from '@solar-icons/react/linear/arrow-right-up'
import { CloseIcon } from '@solar-icons/react/linear/close'
import { LockKeyholeMinimalisticIcon } from '@solar-icons/react/linear/lock-keyhole-minimalistic'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
    createContext,
    useContext,
    useId,
    useMemo,
    useState,
    type ComponentProps,
    type ReactNode,
} from 'react'

import { SettingsCard } from '@/components/settings-layout'
import { api, ApiError } from '@/lib/api'
import { useProjectDashboard } from '@/lib/dashboard-context'
import { projectQueryKeys } from '@/lib/project-query-keys'
import { sourceRefusal, type ProjectSourceRow } from '@/lib/sources'
import { withFixedSpaces } from '@/lib/typography'
import * as m from '@/paraglide/messages.js'

/**
 * What GitHub and Notion have in common, on the page of a project and on a card of a conversation:
 * steps, a key that is typed once, and what the connection may read.
 */
type Services = Awaited<ReturnType<(typeof api)['listProjectServices']>>
export type ServiceConnection = Services['connections'][number]

export const serviceNames = { github: 'GitHub', notion: 'Notion' } as const
export type ServiceId = keyof typeof serviceNames

interface ServiceProject {
    readonly id: string
    readonly name: string
    /** The dashboard learns from a refusal that somebody lost their place in the project. */
    readonly onRefused: (error: unknown) => void
}
const ServiceProjectContext = createContext<ServiceProject | null>(null)
export const ServiceProjectProvider = ServiceProjectContext.Provider

export function useServiceProject(): ServiceProject {
    const project = useContext(ServiceProjectContext)
    if (project === null) throw new Error('A service needs its project')
    return project
}

export const serviceRefusal = (service: ServiceId, error: unknown): string => {
    const name = { service: serviceNames[service] }
    const said: Readonly<Record<string, () => string>> = {
        invalid_token: () => m.service_error_key_message(name),
        excess_permissions: m.service_error_rights_message,
        unavailable: () => m.service_error_unreachable_message(name),
        reconnect: () => m.service_expired_label(name),
        forbidden: m.notion_other_person_message,
    }
    const known = error instanceof ApiError ? error.code : undefined
    if (known === 'forbidden' && service !== 'notion') return sourceRefusal(error)
    return said[known ?? '']?.() ?? sourceRefusal(error)
}

/** The connections of the project; `follow` reads them again while one is approved elsewhere. */
export function useServices(projectId: string, follow = false) {
    return useQuery({
        queryKey: projectQueryKeys.services(projectId),
        queryFn: () => api.listProjectServices(projectId),
        ...(follow ? { refetchInterval: 3_000 } : {}),
    })
}

/** Who will read it, and that nothing is written there. */
export const ServiceScope = ({ project }: { readonly project: string }) => (
    <span className="block truncate text-[13px] font-normal text-muted-foreground">
        {m.service_scope_label({ project })}
    </span>
)

/** One service on the page of the project, opened under what it reads. */
export function ServicePanel({
    service,
    icon,
    manageAddress,
    sources,
    reconnect,
    onChanged,
    onClose,
    connect,
    choose,
}: {
    readonly service: ServiceId
    readonly icon: ReactNode
    readonly manageAddress: string
    readonly sources: readonly ProjectSourceRow[]
    /** The connection whose access ended and is given again. */
    readonly reconnect: string | undefined
    readonly onChanged: () => Promise<unknown>
    readonly onClose: () => void
    readonly connect: (props: {
        readonly connectionId: string | undefined
        readonly onConnected: () => Promise<unknown>
    }) => ReactNode
    readonly choose: (connection: ServiceConnection) => ReactNode
}) {
    const { project, access } = useProjectDashboard()
    const client = useQueryClient()
    const services = useServices(project.id)
    const [again, setAgain] = useState(reconnect)
    const connection = services.data?.connections.find(row => row.service === service)
    const asked = again ?? (connection?.state === 'reconnect' ? connection.id : undefined)
    async function changed() {
        await client.invalidateQueries({ queryKey: projectQueryKeys.services(project.id) })
        await onChanged()
    }
    const about = useMemo(
        () => ({ id: project.id, name: project.name, onRefused: access.reportRefusal }),
        [project.id, project.name, access.reportRefusal]
    )
    const name = serviceNames[service]
    return (
        <ServiceProjectProvider value={about}>
            <SettingsCard>
                <section aria-label={name} className="space-y-3 px-4 py-3">
                    <header className="flex items-center gap-3">
                        {icon}
                        <h3 className="min-w-0 flex-1 truncate text-sm font-medium">
                            {name}
                            {connection === undefined ? null : (
                                <span className="ms-2 font-normal text-muted-foreground">
                                    <bdi>{connection.account}</bdi>
                                </span>
                            )}
                            <ServiceScope project={project.name} />
                        </h3>
                        {connection === undefined || asked !== undefined ? null : (
                            <Disconnect
                                service={service}
                                manageAddress={manageAddress}
                                connection={connection}
                                sources={sources}
                                onChanged={changed}
                                onReplace={() => setAgain(connection.id)}
                            />
                        )}
                        <IconButton
                            label={m.common_close()}
                            variant="ghost"
                            size="icon-sm"
                            className="-me-1.5 text-muted-foreground"
                            onClick={onClose}>
                            <CloseIcon aria-hidden="true" />
                        </IconButton>
                    </header>
                    {services.isPending ? (
                        <p role="status" className="text-sm text-muted-foreground">
                            {m.common_loading()}
                        </p>
                    ) : services.isError ? (
                        <Problem onRetry={() => void services.refetch()}>
                            {serviceRefusal(service, services.error)}
                        </Problem>
                    ) : connection === undefined || asked !== undefined ? (
                        connect({
                            connectionId: asked,
                            onConnected: async () => {
                                await changed()
                                setAgain(undefined)
                            },
                        })
                    ) : (
                        choose(connection)
                    )}
                </section>
            </SettingsCard>
        </ServiceProjectProvider>
    )
}

export function Problem({
    children,
    onRetry,
}: {
    readonly children: ReactNode
    readonly onRetry?: () => void
}) {
    return (
        <div role="alert" className="flex items-center justify-between gap-3 text-sm">
            <span className="text-destructive-foreground">{children}</span>
            {onRetry === undefined ? null : (
                <Button variant="secondary" size="sm" onClick={onRetry}>
                    {m.common_retry()}
                </Button>
            )}
        </div>
    )
}

/** A way out to the page where something is made, in another tab. */
export const Outside = ({
    href,
    children,
}: {
    readonly href: string
    readonly children: ReactNode
}) => (
    <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1 rounded-sm text-sm font-medium text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11">
        {children}
        <ArrowRightUpIcon aria-hidden="true" className="size-4 rtl:-scale-x-100" />
    </a>
)

/** Where the key is made, and the one thing to know there. */
export const MakeKey = ({
    href,
    label,
    children,
}: {
    readonly href: string
    readonly label: string
    readonly children: ReactNode
}) => (
    <div>
        <Outside href={href}>{label}</Outside>
        <p className="text-[13px] text-muted-foreground">{children}</p>
    </div>
)

/** What is typed here is no password of this site: no manager should keep or fill it. */
export const SecretInput = (props: Omit<ComponentProps<typeof Input>, 'type'>) => (
    <Input
        type="password"
        autoComplete="off"
        data-1p-ignore
        data-lpignore="true"
        dir={props.value ? 'ltr' : undefined}
        spellCheck={false}
        {...props}
    />
)

/** A key made elsewhere and pasted here. It goes to the server and is not kept on the page. */
export function KeyForm({
    service,
    reconnect,
    onKey,
}: {
    readonly service: ServiceId
    readonly reconnect: boolean
    readonly onKey: (key: string) => Promise<unknown>
}) {
    const { onRefused } = useServiceProject()
    const [key, setKey] = useState('')
    const [pending, setPending] = useState(false)
    const [problem, setProblem] = useState<string | null>(null)
    const id = useId()
    async function connect() {
        setPending(true)
        setProblem(null)
        try {
            await onKey(key.trim())
            setKey('')
        } catch (error) {
            onRefused(error)
            setProblem(serviceRefusal(service, error))
        } finally {
            setPending(false)
        }
    }
    return (
        <form
            className="space-y-2"
            onSubmit={event => {
                event.preventDefault()
                if (key.trim() !== '') void connect()
            }}>
            <div className="flex gap-2">
                <SecretInput
                    aria-label={m.service_key_label()}
                    placeholder={m.service_key_label()}
                    aria-invalid={problem !== null}
                    aria-describedby={problem === null ? `${id}-note` : `${id}-problem`}
                    className="sm:max-w-sm"
                    value={key}
                    onChange={event => {
                        setKey(event.target.value)
                        setProblem(null)
                    }}
                />
                <Button type="submit" size="lg" disabled={pending || key.trim() === ''}>
                    {reconnect
                        ? m.service_reconnect_button()
                        : m.provider_connect_title({ provider: serviceNames[service] })}
                </Button>
            </div>
            {problem === null ? null : (
                <p
                    id={`${id}-problem`}
                    role="alert"
                    className="text-sm text-destructive-foreground">
                    {problem}
                </p>
            )}
            <PrivateNote id={`${id}-note`} />
        </form>
    )
}

/** Where a key goes, said where it is typed. */
export const PrivateNote = ({ id }: { readonly id?: string }) => (
    <p id={id} className="flex items-center gap-1.5 text-[13px] text-muted-foreground">
        <LockKeyholeMinimalisticIcon aria-hidden="true" className="size-3.5 shrink-0" />
        {withFixedSpaces(m.connect_private_note())}
    </p>
)

export const PrivateMark = () => (
    <>
        <LockKeyholeMinimalisticIcon
            aria-hidden="true"
            className="size-3.5 shrink-0 self-center text-muted-foreground"
        />
        <span className="sr-only">{m.github_private_label()}</span>
    </>
)

function Disconnect({
    service,
    manageAddress,
    connection,
    sources,
    onChanged,
    onReplace,
}: {
    readonly service: ServiceId
    readonly manageAddress: string
    readonly connection: ServiceConnection
    readonly sources: readonly ProjectSourceRow[]
    readonly onChanged: () => Promise<unknown>
    readonly onReplace: () => void
}) {
    const { id, onRefused } = useServiceProject()
    const name = { service: serviceNames[service] }
    const [open, setOpen] = useState(false)
    const [pending, setPending] = useState(false)
    const [problem, setProblem] = useState<string | null>(null)
    const copies = sources.filter(({ connectionId }) => connectionId === connection.id)
    async function remove() {
        setPending(true)
        setProblem(null)
        try {
            await (service === 'github'
                ? api.removeGitHubConnection(id, connection.id)
                : api.removeNotionConnection(id, connection.id))
            setOpen(false)
            await onChanged()
        } catch (error) {
            onRefused(error)
            setProblem(serviceRefusal(service, error))
        } finally {
            setPending(false)
        }
    }
    return (
        <>
            <Button variant="ghost" size="sm" onClick={onReplace}>
                {service === 'notion' ? m.service_reconnect_button() : m.service_other_key_button()}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
                {m.service_disconnect_button()}
            </Button>
            <Dialog open={open} onOpenChange={setOpen}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>{m.service_disconnect_title(name)}</DialogTitle>
                        <DialogDescription>
                            {withFixedSpaces(
                                [
                                    ...(copies.length === 0
                                        ? []
                                        : [
                                              m.service_disconnect_copies_message({
                                                  names: copies.map(({ name }) => name).join(', '),
                                              }),
                                          ]),
                                    m.service_disconnect_key_message(name),
                                ].join(' ')
                            )}
                        </DialogDescription>
                    </DialogHeader>
                    <a
                        href={manageAddress}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-sm text-primary hover:underline">
                        {m.service_open_keys_button(name)}
                        <ArrowRightUpIcon aria-hidden="true" className="size-4 rtl:-scale-x-100" />
                    </a>
                    {problem === null ? null : <Problem>{problem}</Problem>}
                    <DialogFooter>
                        <DialogClose render={<Button variant="ghost" />}>
                            {m.common_cancel()}
                        </DialogClose>
                        <Button
                            variant="destructive"
                            disabled={pending}
                            onClick={() => void remove()}>
                            {m.service_disconnect_button()}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </>
    )
}

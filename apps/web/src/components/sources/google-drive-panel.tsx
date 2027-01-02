// cspell:words googledrive enableapi apiid
import googleDriveIcon from '@iconify-icons/simple-icons/googledrive'
import { Icon } from '@iconify/react'
import { projectServiceNames, projectSourceLimits } from '@postdot/core'
import { Button } from '@postdot/ui/components/button'
import { Input } from '@postdot/ui/components/input'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useEffectEvent, useId, useState, type ReactNode } from 'react'

import { CopyableSecretBox } from '@/components/secret-box'
import { SlowLoading } from '@/components/slow-loading'
import {
    announceDriveFilesChanged,
    subscribeDriveFilesChanged,
} from '@/components/sources/drive-files-sync'
import {
    ApprovalButton,
    Outside,
    PrivateNote,
    Problem,
    SecretInput,
    ServicePanel,
    serviceRefusal,
    useApproval,
    useServiceProject,
    useServices,
    type ServiceConnection,
    type ServicePanelProps,
} from '@/components/sources/service-parts'
import { api, ApiError } from '@/lib/api'
import { useDashboardGlobal, useDashboardUserId } from '@/lib/dashboard-context'
import { formatBytes } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import { projectQueryKeys } from '@/lib/project-query-keys'
import type { ProjectSourceRow } from '@/lib/sources'
import { withFixedSpaces } from '@/lib/typography'
import * as m from '@/paraglide/messages.js'

const service = 'google-drive'
const name = projectServiceNames[service]
const connectionsAddress = 'https://myaccount.google.com/connections'
const console = 'https://console.cloud.google.com/'
const servicesAddress = `${console}flows/enableapi?apiid=drive.googleapis.com,picker.googleapis.com,sheets.googleapis.com`
const consentAddress = `${console}auth/branding`
const audienceAddress = `${console}auth/audience`
const clientAddress = `${console}auth/clients/create`

export const GoogleDriveIcon = ({ className = 'size-[18px]' }: { readonly className?: string }) => (
    <Icon icon={googleDriveIcon} aria-hidden="true" className={`shrink-0 ${className}`} />
)

/** Connects Google Drive to the project, then takes the files chosen at Google. */
export function GoogleDrivePanel({ sources, onChanged, ...panel }: ServicePanelProps) {
    return (
        <ServicePanel
            {...panel}
            service={service}
            icon={<GoogleDriveIcon />}
            manageAddress={connectionsAddress}
            sources={sources}
            onChanged={onChanged}
            connect={props => <GoogleDriveConnect {...props} />}
            choose={connection => (
                <GoogleDriveFiles
                    key={connection.id}
                    connection={connection}
                    sources={sources}
                    onChanged={onChanged}
                />
            )}
        />
    )
}

export function GoogleDriveConnect({
    connectionId,
    onConnected,
}: {
    readonly connectionId: string | undefined
    readonly onConnected: () => Promise<unknown>
}) {
    const project = useServiceProject()
    const { isInstanceAdmin } = useDashboardGlobal()
    const services = useServices(project.id)
    const [changing, setChanging] = useState(false)
    const approval = useApproval(
        service,
        () => api.startGoogleDrive(project.id, connectionId),
        onConnected
    )
    if (services.data?.['google-drive'].oauthAvailable !== true || changing)
        return isInstanceAdmin ? (
            <Application onDone={() => setChanging(false)} />
        ) : (
            <p className="text-sm">
                {withFixedSpaces(m.channel_platform_setup_missing({ platform: name }))}
            </p>
        )
    return (
        <div className="space-y-3">
            {approval.problem === null ? null : <Problem>{approval.problem}</Problem>}
            <p role="status" className="text-sm">
                {withFixedSpaces(
                    approval.blocked !== null
                        ? m.service_tab_blocked_message({ service: 'Google' })
                        : approval.waiting
                          ? m.drive_waiting_message()
                          : connectionId === undefined
                            ? m.drive_access_note()
                            : m.drive_reconnect_description()
                )}
            </p>
            <div className="flex flex-wrap items-center gap-2">
                <ApprovalButton
                    approval={approval}
                    provider="Google"
                    variant={approval.waiting ? 'secondary' : 'default'}
                    label={
                        approval.waiting
                            ? m.connect_open_again_button({ provider: 'Google' })
                            : connectionId === undefined
                              ? m.provider_connect_title({ provider: name })
                              : m.service_reconnect_button()
                    }
                />
                {isInstanceAdmin ? (
                    <Button size="lg" variant="ghost" onClick={() => setChanging(true)}>
                        {m.drive_application_button()}
                    </Button>
                ) : null}
            </div>
        </div>
    )
}

/** Files chosen at Google are added on the return; a press adds one that could not be. */
export function GoogleDriveFiles({
    connection,
    sources,
    onChanged,
}: {
    readonly connection: ServiceConnection
    readonly sources: readonly ProjectSourceRow[]
    readonly onChanged: () => Promise<unknown>
}) {
    const project = useServiceProject()
    const client = useQueryClient()
    const { locale } = useLanguage()
    const mine = useDashboardUserId() === connection.connectedBy
    const [adding, setAdding] = useState(false)
    const [problem, setProblem] = useState<string | null>(null)
    const found = useQuery({
        queryKey: [
            ...projectQueryKeys.services(project.id),
            connection.id,
            'files',
            connection.expiresAt,
        ],
        queryFn: () => api.listGoogleDriveFiles(project.id, connection.id),
        enabled: mine,
    })
    const refreshFromOtherTab = useEffectEvent(() => {
        void found.refetch()
        void client.invalidateQueries({
            queryKey: projectQueryKeys.sources(project.id),
            refetchType: 'active',
        })
    })
    useEffect(() => {
        if (!mine) return
        return subscribeDriveFilesChanged(project.id, connection.id, refreshFromOtherTab)
    }, [mine, project.id, connection.id])
    const approval = useApproval(
        service,
        () => api.startGoogleDrive(project.id, connection.id),
        async () => {
            announceDriveFilesChanged(project.id, connection.id)
            await Promise.all([found.refetch(), onChanged()])
        }
    )
    if (!mine)
        return (
            <p className="text-sm text-muted-foreground">
                {withFixedSpaces(m.drive_other_person_message())}
            </p>
        )
    const files = found.data?.files ?? []
    const held = (address: string | null) => sources.some(source => source.address === address)
    const left = files.filter(({ address, problem }) => problem === null && !held(address))
    const nameOf = (id: string) =>
        files.find(file => file.id === id)?.title ?? m.drive_file_gone_label()
    async function add(ids: readonly string[]) {
        setAdding(true)
        setProblem(null)
        const notAdded: string[] = []
        let why = ''
        for (const id of ids) {
            try {
                await api.addGoogleDriveSource(project.id, connection.id, id)
            } catch (error) {
                project.onRefused(error)
                notAdded.push(nameOf(id))
                why = serviceRefusal(service, error)
                // The project limit ends the round: the rest cannot be added either.
                // Any other failure skips only this file and goes on with the next.
                if (error instanceof ApiError && error.code === 'source_limit_reached') {
                    for (const rest of ids.slice(ids.indexOf(id) + 1)) notAdded.push(nameOf(rest))
                    break
                }
            }
        }
        if (notAdded.length > 0)
            setProblem(
                ids.length === 1
                    ? why
                    : `${why} ${m.drive_not_added_message({ names: notAdded.join(', ') })}`
            )
        await onChanged()
        setAdding(false)
    }
    const trouble = problem ?? approval.problem
    return (
        <div className="space-y-3">
            {trouble === null ? null : <Problem>{trouble}</Problem>}
            {found.isPending ? (
                <SlowLoading />
            ) : found.isError ? (
                <Problem onRetry={() => void found.refetch()}>
                    {serviceRefusal(service, found.error)}
                </Problem>
            ) : (
                <>
                    <p className="text-[13px] text-muted-foreground">
                        {withFixedSpaces(m.drive_files_description({ project: project.name }))}
                    </p>
                    <ul className="-mx-4 max-h-80 overflow-y-auto">
                        {files.map(({ id, title, address, size, problem }) => (
                            <li key={id} className="flex min-h-11 items-center gap-2 px-4 py-1">
                                <span className="min-w-0 truncate text-sm">
                                    <bdi>{title ?? m.drive_file_gone_label()}</bdi>
                                </span>
                                <span className="ms-auto shrink-0">
                                    {problem === null && !held(address) ? (
                                        <Button
                                            variant="secondary"
                                            size="sm"
                                            aria-label={`${m.common_add()}, ${title}`}
                                            disabled={adding}
                                            onClick={() => void add([id])}>
                                            {m.common_add()}
                                        </Button>
                                    ) : problem === 'not_found' ? null : (
                                        <span className="px-3 text-[13px] text-muted-foreground">
                                            {problem === null
                                                ? m.service_added_label()
                                                : problem === 'too_large' && size !== null
                                                  ? m.drive_file_large_message({
                                                        size: formatBytes(size, locale),
                                                        limit: formatBytes(
                                                            projectSourceLimits.maxFileBytes,
                                                            locale
                                                        ),
                                                    })
                                                  : m.source_error_unsupported_message()}
                                        </span>
                                    )}
                                </span>
                            </li>
                        ))}
                    </ul>
                </>
            )}
            {approval.waiting ? (
                <p role="status" className="text-sm">
                    {withFixedSpaces(
                        approval.blocked === null
                            ? m.drive_waiting_message()
                            : m.service_tab_blocked_message({ service: 'Google' })
                    )}
                </p>
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
                {left.length > 1 ? (
                    <Button
                        size="lg"
                        disabled={adding}
                        onClick={() => void add(left.map(({ id }) => id))}>
                        {m.drive_add_all_button()}
                    </Button>
                ) : null}
                <ApprovalButton
                    approval={approval}
                    provider="Google"
                    variant={left.length > 1 ? 'ghost' : 'secondary'}
                    disabled={adding}
                    label={m.drive_choose_button()}
                />
            </div>
        </div>
    )
}

const Step = ({
    href,
    label,
    children,
}: {
    readonly href: string
    readonly label: string
    readonly children: ReactNode
}) => (
    <li className="space-y-1.5 ps-1 marker:text-muted-foreground">
        <Outside href={href}>{label}</Outside>
        <div className="space-y-2 text-[13px] text-muted-foreground">{children}</div>
    </li>
)

/** The application Google asks of every installation: made once, by an administrator, where it is missed. */
export function Application({ onDone }: { readonly onDone: () => void }) {
    const project = useServiceProject()
    const client = useQueryClient()
    const settings = useQuery({
        queryKey: ['google-drive-application'],
        queryFn: () => api.readGoogleDriveApplication(),
    })
    const id = useId()
    const [typed, setTyped] = useState<string | null>(null)
    const [secret, setSecret] = useState('')
    const [pending, setPending] = useState(false)
    const [problem, setProblem] = useState<string | null>(null)
    if (settings.isPending) return <SlowLoading />
    if (settings.isError)
        return (
            <Problem onRetry={() => void settings.refetch()}>
                {serviceRefusal(service, settings.error)}
            </Problem>
        )
    const { addressAccepted, callbackUrl, clientId } = settings.data
    if (!addressAccepted)
        return (
            <p className="text-sm">
                {withFixedSpaces(m.drive_address_message({ address: new URL(callbackUrl).origin }))}
            </p>
        )
    const identifier = (typed ?? clientId ?? '').trim()
    const complete = identifier !== '' && secret.trim() !== ''
    async function save() {
        setPending(true)
        setProblem(null)
        try {
            await api.saveGoogleDriveApplication(identifier, secret.trim())
            setSecret('')
            await client.invalidateQueries({ queryKey: ['google-drive-application'] })
            await client.invalidateQueries({ queryKey: projectQueryKeys.services(project.id) })
            onDone()
        } catch (error) {
            setProblem(serviceRefusal(service, error))
        } finally {
            setPending(false)
        }
    }
    return (
        <form
            className="space-y-4"
            onSubmit={event => {
                event.preventDefault()
                if (complete) void save()
            }}>
            <p className="text-sm">{withFixedSpaces(m.drive_application_description())}</p>
            <ol className="list-decimal space-y-3 ps-5 text-sm">
                <Step href={servicesAddress} label={m.drive_application_services_button()}>
                    {withFixedSpaces(m.drive_application_services_message())}
                </Step>
                <Step href={consentAddress} label={m.drive_application_consent_button()}>
                    {withFixedSpaces(
                        m.drive_application_consent_message({ product: 'Google Workspace' })
                    )}
                </Step>
                <Step href={audienceAddress} label={m.drive_application_audience_button()}>
                    <p>{withFixedSpaces(m.drive_application_audience_message())}</p>
                    <p>{withFixedSpaces(m.drive_application_weekly_message())}</p>
                </Step>
                <Step href={clientAddress} label={m.drive_application_client_button()}>
                    <p>{withFixedSpaces(m.drive_application_client_message())}</p>
                    <CopyableSecretBox text={callbackUrl} buttonProps={{ variant: 'secondary' }}>
                        {callbackUrl}
                    </CopyableSecretBox>
                </Step>
            </ol>
            <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                    <label htmlFor={`${id}-id`} className="block text-sm">
                        {m.provider_apps_client_id()}
                    </label>
                    <Input
                        id={`${id}-id`}
                        dir="ltr"
                        autoComplete="off"
                        spellCheck={false}
                        value={typed ?? clientId ?? ''}
                        onChange={event => setTyped(event.target.value)}
                    />
                </div>
                <div className="space-y-1.5">
                    <label htmlFor={`${id}-secret`} className="block text-sm">
                        {m.provider_apps_client_secret()}
                    </label>
                    <SecretInput
                        id={`${id}-secret`}
                        value={secret}
                        onChange={event => setSecret(event.target.value)}
                    />
                </div>
            </div>
            {problem === null ? null : <Problem>{problem}</Problem>}
            <div className="flex flex-wrap items-center gap-2">
                <Button type="submit" size="lg" disabled={!complete || pending}>
                    {m.common_save()}
                </Button>
                {clientId === null ? null : (
                    <Button type="button" size="lg" variant="ghost" onClick={onDone}>
                        {m.common_cancel()}
                    </Button>
                )}
            </div>
            <PrivateNote />
        </form>
    )
}

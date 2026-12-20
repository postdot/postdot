import { Alert, AlertDescription } from '@postdot/ui/components/alert'
import { Button, buttonVariants } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { Field, FieldDescription, FieldLabel } from '@postdot/ui/components/field'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@postdot/ui/components/select'
import { AddIcon } from '@solar-icons/react/linear/add'
import { LinkIcon } from '@solar-icons/react/linear/link'
import { SettingsIcon } from '@solar-icons/react/linear/settings'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { lazy, Suspense, useState } from 'react'

import { ChannelCadenceDialog } from '@/components/channel-cadence-dialog'
import {
    ChannelLifecycleDialog,
    type ChannelLifecycleAction,
} from '@/components/channel-lifecycle-dialog'
import { ChannelManagingProjectDialog } from '@/components/channel-managing-project-dialog'
import {
    ChannelRow,
    ChannelActionsMenu,
    channelHealthExpiresAt,
    channelHealthNeedsReconnect,
    channelStatus,
} from '@/components/channel-row'
import { ChannelScopeSwitch } from '@/components/channel-scope-switch'
import { ChannelSharingDialog } from '@/components/channel-sharing-dialog'
import { DashboardPageHeader } from '@/components/dashboard-page-header'
import { channelProfileLabel } from '@/components/dashboard-publication-parts'
import { EmptyState } from '@/components/empty-state'
import { channelHasBrandIcon } from '@/components/identity-visuals'
import { PageFrame } from '@/components/page-frame'
import {
    api,
    ApiError,
    formatApiError,
    type Channel,
    type ChannelCreationProfile,
    type ChannelCreationOutcome,
} from '@/lib/api'
import { useDashboardGlobal } from '@/lib/dashboard-context'
import { formatProjectDate } from '@/lib/date-time'
import { useLanguage } from '@/lib/i18n'
import { formatMessageNumber } from '@/lib/message-number'
import { useProviderSetup } from '@/lib/use-provider-setup'
import * as m from '@/paraglide/messages.js'

// The creation dialog builds a channel content preview, which reaches the uploader
// and its media picker. It stays out of the chunk this page loads until it opens.
const ChannelCreationDialog = lazy(() =>
    import('@/components/channel-creation-dialog').then(module => ({
        default: module.ChannelCreationDialog,
    }))
)

// Editing a channel's content rules reads the same presets and builder; it stays
// out of the chunk this list loads until a person opens it.
const ChannelProfileEditorDialog = lazy(() =>
    import('@/components/channel-profile-editor-dialog').then(module => ({
        default: module.ChannelProfileEditorDialog,
    }))
)

type WorkspaceChannels = Awaited<ReturnType<typeof api.listWorkspaceChannels>>
type WorkspaceChannel = WorkspaceChannels['channels'][number]

export function WorkspaceChannelsPage({ projectId }: { readonly projectId?: string }) {
    const global = useDashboardGlobal()
    useLanguage()
    if (!global.selectedWorkspaceId)
        return (
            <main className="min-w-0 px-4 py-8 page-sm:px-6 page-lg:px-8 page-lg:py-10">
                <DashboardPageHeader column="management" title={m.channels_title()} />
            </main>
        )
    return (
        <WorkspaceChannelContent
            key={global.selectedWorkspaceId}
            workspaceId={global.selectedWorkspaceId}
            isInstanceAdmin={global.isInstanceAdmin}
            workspaceName={
                global.workspaces.find(workspace => workspace.id === global.selectedWorkspaceId)
                    ?.name ?? null
            }
            projectId={projectId}
        />
    )
}
function WorkspaceChannelContent({
    isInstanceAdmin,
    workspaceId,
    workspaceName,
    projectId,
}: {
    readonly isInstanceAdmin: boolean
    workspaceId: string
    readonly workspaceName: string | null
    projectId?: string
}) {
    const { locale } = useLanguage()
    const [includeArchived, setIncludeArchived] = useState(false)
    const [clientFilter, setClientFilter] = useState('__all__')
    const [pickerOpen, setPickerOpen] = useState(false)
    const [pickerProjectId, setPickerProjectId] = useState<string | null>(null)
    const [dialogProjectId, setDialogProjectId] = useState<string | null>(null)
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [sharingChannelId, setSharingChannelId] = useState<string | null>(null)
    const [managingChannelId, setManagingChannelId] = useState<string | null>(null)
    const [profileChannelId, setProfileChannelId] = useState<string | null>(null)
    const [lifecycle, setLifecycle] = useState<{
        readonly action: ChannelLifecycleAction
        readonly channelId: string
    } | null>(null)
    const [actionPending, setActionPending] = useState(false)
    const [actionError, setActionError] = useState<string | null>(null)
    const [cadenceChannel, setCadenceChannel] = useState<WorkspaceChannel | null>(null)
    const queryClient = useQueryClient()
    const query = useQuery({
        queryKey: ['workspace-channels', workspaceId, true],
        staleTime: 0,
        queryFn: () => api.listWorkspaceChannels(workspaceId, true),
    })
    const data = query.data
    // What Postdot knows about each grant, so a channel that is about to lapse says so before a
    // post fails. A failed read leaves every row on the connection state it already had.
    const healthQuery = useQuery({
        queryKey: ['workspace-connection-health', workspaceId],
        staleTime: 30_000,
        queryFn: () => api.getConnectionHealth(workspaceId),
    })
    // The full entry, not only its state word: the row names the date the
    // connection stops working and offers the reconnect that prevents it.
    const healthByChannel = new Map(
        (healthQuery.data?.channels ?? []).map(entry => [entry.channelId, entry.health])
    )
    const clientsQuery = useQuery({
        queryKey: ['workspace-clients', workspaceId],
        queryFn: () => api.listWorkspaceClients(workspaceId),
    })
    const clients = clientsQuery.data?.clients ?? []
    const clientIdByProject = new Map(
        (data?.projects ?? []).map(project => [project.id, project.clientId])
    )
    const matchesClientFilter = (channel: WorkspaceChannel) => {
        if (clientFilter === '__all__') return true
        const usageClientIds = channel.usages
            .filter(usage => usage.state === 'active')
            .map(usage => clientIdByProject.get(usage.projectId) ?? null)
        if (clientFilter === '__none__') return usageClientIds.every(id => id === null)
        return usageClientIds.includes(clientFilter)
    }
    const visibleChannels =
        data?.channels.filter(
            channel =>
                (includeArchived || channel.state === 'active') && matchesClientFilter(channel)
        ) ?? []
    const archivedCount = data?.channels.filter(channel => channel.state === 'archived').length ?? 0
    const projects = data?.projects ?? []
    const sharingChannel = data?.channels.find(channel => channel.id === sharingChannelId) ?? null
    const managingChannel = data?.channels.find(channel => channel.id === managingChannelId) ?? null
    const profileChannel = data?.channels.find(channel => channel.id === profileChannelId) ?? null
    const lifecycleChannel =
        data?.channels.find(channel => channel.id === lifecycle?.channelId) ?? null
    const canCreate = projects.filter(p => p.canCreate)
    /**
     * The project an action on this channel runs through. The project routes own
     * channel lifecycle, and readiness is the installation's answer, so the project
     * that manages the channel answers for the whole list (audit H1).
     */
    function actionProjectId(channel: WorkspaceChannel): string | undefined {
        if (channel.management.kind === 'project' && channel.management.project !== null)
            return channel.management.project.id
        return (
            projectId ??
            channel.usages.find(usage => usage.state === 'active')?.projectId ??
            projects[0]?.id
        )
    }
    // Readiness is asked per project, so one readable project answers for the list.
    const readinessProjectId =
        projectId ??
        data?.channels.map(channel => actionProjectId(channel)).find(id => id !== undefined)
    const profileProjectId = profileChannel === null ? undefined : actionProjectId(profileChannel)
    const lifecycleProjectId =
        lifecycleChannel === null ? undefined : actionProjectId(lifecycleChannel)
    const setup = useProviderSetup({ isInstanceAdmin, projectId: readinessProjectId })
    async function refresh() {
        await Promise.all([
            queryClient.invalidateQueries({
                queryKey: ['workspace-channels', workspaceId],
                refetchType: 'active',
            }),
            queryClient.invalidateQueries({ queryKey: ['channel-sharing'], refetchType: 'none' }),
            queryClient.invalidateQueries({ queryKey: ['channel-cadence'], refetchType: 'none' }),
            ...projects.map(p =>
                queryClient.invalidateQueries({
                    queryKey: ['project', p.id, 'data'],
                    refetchType: 'none',
                })
            ),
        ])
    }
    async function create(
        name: string,
        profile: ChannelCreationProfile,
        executionMode?: 'automatic' | 'manual'
    ): Promise<ChannelCreationOutcome> {
        if (dialogProjectId === null)
            return { created: false, profileIssues: [], profileIssueCount: 0 }
        setPending(true)
        setError(null)
        try {
            await api.createChannel(dialogProjectId, name, profile, executionMode)
            await refresh()
            // The channel step is now done; refresh guide surfaces at once.
            void queryClient.invalidateQueries({ queryKey: ['onboarding-checklist'] })
            return { created: true, profileIssues: [], profileIssueCount: 0 }
        } catch (caught) {
            setError(formatApiError(caught))
            return {
                created: false,
                profileIssues: caught instanceof ApiError ? caught.profileIssues : [],
                profileIssueCount: caught instanceof ApiError ? caught.profileIssueCount : 0,
            }
        } finally {
            setPending(false)
        }
    }
    // The workspace list offers the lifecycle the project list offers (audit H1):
    // the same dialog, run through the project that manages the channel.
    async function runLifecycleAction(
        action: ChannelLifecycleAction,
        channel: Channel,
        name: string
    ): Promise<boolean> {
        const listed = data?.channels.find(candidate => candidate.id === channel.id)
        const projectForChannel = listed === undefined ? projectId : actionProjectId(listed)
        if (projectForChannel === undefined) return false
        setActionError(null)
        setActionPending(true)
        try {
            if (action === 'rename')
                await api.renameChannel(projectForChannel, channel.id, name, channel.revision)
            else if (action === 'archive')
                await api.archiveChannel(projectForChannel, channel.id, channel.revision)
            else if (action === 'restore')
                await api.restoreChannel(projectForChannel, channel.id, channel.revision)
            else await api.deleteChannel(projectForChannel, channel.id, channel.revision)
            await refresh()
            setLifecycle(null)
            return true
        } catch (caught) {
            setActionError(formatApiError(caught))
            return false
        } finally {
            setActionPending(false)
        }
    }
    return (
        <PageFrame
            column="management"
            title={m.channels_title()}
            action={
                canCreate.length ? (
                    <Button onClick={() => setPickerOpen(true)}>
                        <AddIcon aria-hidden="true" />
                        {m.channel_add()}
                    </Button>
                ) : undefined
            }
            headerChildren={<ChannelScopeSwitch scope="workspace" projectId={projectId} />}>
            <div className="space-y-5">
                <Dialog
                    open={pickerOpen}
                    onOpenChange={open => {
                        setPickerOpen(open)
                        if (!open) setPickerProjectId(null)
                    }}>
                    <DialogContent aria-describedby={undefined}>
                        <DialogHeader>
                            <DialogTitle>{m.channel_add()}</DialogTitle>
                            {workspaceName !== null ? (
                                <p className="text-sm text-muted-foreground">{workspaceName}</p>
                            ) : null}
                        </DialogHeader>
                        <Field className="gap-1.5">
                            <FieldLabel htmlFor="workspace-channel-initial-project">
                                {m.workspace_channel_initial_project()}
                            </FieldLabel>
                            <FieldDescription id="workspace-channel-initial-project-description">
                                {m.channel_transfer_description()}
                            </FieldDescription>
                            <Select
                                value={pickerProjectId}
                                onValueChange={setPickerProjectId}
                                items={canCreate.map(project => ({
                                    value: project.id,
                                    label: project.name,
                                }))}>
                                <SelectTrigger
                                    aria-describedby="workspace-channel-initial-project-description"
                                    id="workspace-channel-initial-project"
                                    className="w-full">
                                    <SelectValue placeholder={m.channel_transfer_choose()} />
                                </SelectTrigger>
                                <SelectContent>
                                    {canCreate.map(project => (
                                        <SelectItem key={project.id} value={project.id}>
                                            {project.name}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </Field>
                        <DialogFooter>
                            <Button
                                type="button"
                                variant="ghost"
                                onClick={() => setPickerOpen(false)}>
                                {m.common_cancel()}
                            </Button>
                            <Button
                                type="button"
                                disabled={pickerProjectId === null}
                                onClick={() => {
                                    setDialogProjectId(pickerProjectId)
                                    setPickerOpen(false)
                                    setPickerProjectId(null)
                                }}>
                                {m.channel_add()}
                            </Button>
                        </DialogFooter>
                    </DialogContent>
                </Dialog>
                {dialogProjectId !== null ? (
                    <Suspense fallback={null}>
                        <ChannelCreationDialog
                            key={dialogProjectId}
                            projectId={dialogProjectId}
                            defaultOpen={true}
                            targetLabel={(() => {
                                const projectName = projects.find(
                                    project => project.id === dialogProjectId
                                )?.name
                                return projectName === undefined
                                    ? undefined
                                    : m.channel_create_in_project({ project: projectName })
                            })()}
                            channels={
                                data?.channels.filter(
                                    channel =>
                                        channel.state === 'active' &&
                                        channel.usages.some(
                                            usage =>
                                                usage.projectId === dialogProjectId &&
                                                usage.state === 'active'
                                        )
                                ) ?? []
                            }
                            pending={pending}
                            onCreate={create}
                            onOpenChange={open => {
                                if (!open) setDialogProjectId(null)
                            }}
                        />
                    </Suspense>
                ) : null}
                {query.isPending ? (
                    <p className="text-sm text-muted-foreground" role="status">
                        {m.workspace_channels_loading()}
                    </p>
                ) : null}
                {query.isError || error ? (
                    <Alert variant="destructive" role="alert">
                        <AlertDescription>{error ?? formatApiError(query.error)}</AlertDescription>
                        <Button
                            variant="outline"
                            onClick={() => {
                                setError(null)
                                void query.refetch()
                            }}>
                            {m.common_retry()}
                        </Button>
                    </Alert>
                ) : null}
                {data && visibleChannels.length === 0 ? (
                    <EmptyState
                        icon={<LinkIcon aria-hidden="true" />}
                        title={m.workspace_channels_empty()}
                        description={m.workspace_channels_visibility()}
                        layout="default"
                    />
                ) : null}
                {visibleChannels.length ? (
                    <div className="divide-y divide-border/50 overflow-hidden rounded-lg border border-border/60 bg-surface-raised shadow-surface">
                        {visibleChannels.map(channel => {
                            const manager = channel.management
                            const managerLabel =
                                manager.kind === 'workspace'
                                    ? m.channel_share_manager_workspace()
                                    : manager.project
                                      ? m.channel_share_manager_project({
                                            project: manager.project.name,
                                        })
                                      : m.channel_share_manager_other()
                            const usedBy = channel.usages
                                .filter(usage => usage.state === 'active')
                                .map(usage => usage.name)
                            const manual =
                                channel.executionMode === 'manual' ||
                                channel.profileId === 'manual-message'
                            const platformName = channelHasBrandIcon(channel.profileId)
                                ? channelProfileLabel(channel.profileId)
                                : undefined
                            const needsSetup =
                                !manual &&
                                channel.connectionState !== 'active' &&
                                setup.needsSetupFor(channel.profileId)
                            // Who manages the channel already names it when that project
                            // is also its only user; saying it twice is noise.
                            const managerProject =
                                manager.kind === 'project' ? manager.project : null
                            const managedByThisProject = managerProject !== null
                            const usage =
                                usedBy.length === 1
                                    ? managedByThisProject && usedBy[0] === managerProject.name
                                        ? []
                                        : [m.channels_used_by({ projects: usedBy[0]! })]
                                    : usedBy.length > 1
                                      ? [
                                            m.channels_used_by_count({
                                                count: formatMessageNumber(usedBy.length),
                                            }),
                                        ]
                                      : []
                            const health = healthByChannel.get(channel.id) ?? null
                            const healthExpiresAt = channelHealthExpiresAt(health)
                            const healthNote =
                                healthExpiresAt === null
                                    ? null
                                    : m.common_expires_on({
                                          date: formatProjectDate(
                                              healthExpiresAt,
                                              Intl.DateTimeFormat().resolvedOptions().timeZone,
                                              locale
                                          ),
                                      })
                            const setupNote =
                                needsSetup && !isInstanceAdmin
                                    ? m.channel_setup_waiting({
                                          platform: channelProfileLabel(channel.profileId),
                                      })
                                    : null
                            const rowNotes = [setupNote, healthNote].filter(
                                (note): note is NonNullable<typeof note> => note !== null
                            )
                            const reconnectProjectId =
                                channel.canManage &&
                                channel.state !== 'archived' &&
                                channelHealthNeedsReconnect(health)
                                    ? actionProjectId(channel)
                                    : undefined
                            return (
                                <ChannelRow
                                    key={channel.id}
                                    channel={channel}
                                    status={channelStatus({
                                        archived: channel.state === 'archived',
                                        connectionState: channel.connectionState,
                                        health,
                                        manual,
                                        needsSetup,
                                    })}
                                    secondary={[
                                        !manual
                                            ? channelProfileLabel(channel.profileId)
                                            : platformName === undefined
                                              ? m.channel_platform_manual()
                                              : m.channel_platform_by_hand({
                                                    platform: platformName,
                                                }),
                                        managerLabel,
                                        ...usage,
                                    ]}
                                    note={
                                        rowNotes.length > 0 ? (
                                            <>
                                                {rowNotes.map(note => (
                                                    <span key={note}>{note}</span>
                                                ))}
                                            </>
                                        ) : null
                                    }
                                    action={
                                        needsSetup && isInstanceAdmin ? (
                                            <Link
                                                className={buttonVariants({
                                                    size: 'sm',
                                                    variant: 'outline',
                                                })}
                                                to="/dashboard/settings/provider-applications"
                                                search={{
                                                    projectId,
                                                    workspaceId: undefined,
                                                }}>
                                                <SettingsIcon aria-hidden="true" />
                                                {m.channel_setup_platform({
                                                    platform: channelProfileLabel(
                                                        channel.profileId
                                                    ),
                                                })}
                                            </Link>
                                        ) : reconnectProjectId !== undefined ? (
                                            <Link
                                                className={buttonVariants({
                                                    size: 'sm',
                                                    variant: 'outline',
                                                })}
                                                to="/dashboard/projects/$projectId/channels"
                                                params={{ projectId: reconnectProjectId }}
                                                hash={`publisher-connection-${channel.id}`}>
                                                {m.publication_reconnect_channel()}
                                            </Link>
                                        ) : undefined
                                    }
                                    menu={
                                        <ChannelActionsMenu
                                            channel={channel}
                                            disabled={false}
                                            canManage={channel.canManage}
                                            onEditProfile={
                                                channel.canManage
                                                    ? () => setProfileChannelId(channel.id)
                                                    : undefined
                                            }
                                            onLifecycleAction={
                                                channel.canManage
                                                    ? action => {
                                                          setActionError(null)
                                                          setLifecycle({
                                                              action,
                                                              channelId: channel.id,
                                                          })
                                                      }
                                                    : undefined
                                            }
                                            onShare={() => setSharingChannelId(channel.id)}
                                            onManageProjects={
                                                channel.canManage
                                                    ? () => setManagingChannelId(channel.id)
                                                    : undefined
                                            }
                                            onCadence={
                                                channel.canManage
                                                    ? () => setCadenceChannel(channel)
                                                    : undefined
                                            }
                                        />
                                    }
                                />
                            )
                        })}
                    </div>
                ) : null}
                {archivedCount > 0 || clients.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-2">
                        {archivedCount > 0 ? (
                            <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="self-start text-muted-foreground"
                                aria-pressed={includeArchived}
                                onClick={() => setIncludeArchived(value => !value)}>
                                {includeArchived
                                    ? m.workspace_channels_hide_archived()
                                    : m.workspace_channels_show_archived({
                                          count: formatMessageNumber(archivedCount),
                                      })}
                            </Button>
                        ) : null}
                        {clients.length > 0 ? (
                            <Select
                                items={Object.fromEntries([
                                    ['__all__', m.nav_all_clients_label()],
                                    ['__none__', m.nav_no_client_label()],
                                    ...clients.map(client => [client.id, client.name] as const),
                                ])}
                                value={clientFilter}
                                onValueChange={value => setClientFilter(value ?? '__all__')}>
                                <SelectTrigger
                                    aria-label={m.clients_filter_label()}
                                    className="w-48">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent align="start">
                                    <SelectItem value="__all__">
                                        {m.nav_all_clients_label()}
                                    </SelectItem>
                                    <SelectItem value="__none__">
                                        {m.nav_no_client_label()}
                                    </SelectItem>
                                    {clients.map(client => (
                                        <SelectItem key={client.id} value={client.id}>
                                            {client.name}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        ) : null}
                    </div>
                ) : null}
            </div>
            {sharingChannel ? (
                <ChannelSharingDialog
                    key={sharingChannel.id}
                    workspaceId={workspaceId}
                    candidates={projects.filter(project => project.canAttach)}
                    channel={sharingChannel}
                    open={true}
                    onOpenChange={open => {
                        if (!open) setSharingChannelId(null)
                    }}
                    onChanged={refresh}
                />
            ) : null}
            {managingChannel ? (
                <ChannelManagingProjectDialog
                    key={managingChannel.id}
                    channel={managingChannel}
                    workspaceId={workspaceId}
                    open={true}
                    onChanged={refresh}
                    onOpenChange={open => {
                        if (!open) setManagingChannelId(null)
                    }}
                />
            ) : null}
            {cadenceChannel ? (
                <ChannelCadenceDialog
                    workspaceId={workspaceId}
                    channel={cadenceChannel}
                    timeZone={projects[0]?.timeZone ?? 'UTC'}
                    onClose={() => setCadenceChannel(null)}
                    onChanged={refresh}
                />
            ) : null}
            {profileChannel !== null && profileProjectId !== undefined ? (
                <Suspense fallback={null}>
                    <ChannelProfileEditorDialog
                        key={profileChannel.id}
                        channel={{ ...profileChannel, projectId: profileProjectId }}
                        open={true}
                        pending={false}
                        onOpenChange={open => {
                            if (!open) setProfileChannelId(null)
                        }}
                        onRefreshProject={refresh}
                    />
                </Suspense>
            ) : null}
            {lifecycleChannel !== null && lifecycle !== null && lifecycleProjectId !== undefined ? (
                <ChannelLifecycleDialog
                    key={lifecycleChannel.id}
                    action={lifecycle.action}
                    channel={{ ...lifecycleChannel, projectId: lifecycleProjectId }}
                    projectId={lifecycleProjectId}
                    open={true}
                    pending={actionPending}
                    error={actionError}
                    onAction={runLifecycleAction}
                    onOpenChange={open => {
                        if (!open) setLifecycle(null)
                    }}
                />
            ) : null}
        </PageFrame>
    )
}

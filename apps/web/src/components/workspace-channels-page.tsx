import { Alert, AlertDescription } from '@postdot/ui/components/alert'
import { Button } from '@postdot/ui/components/button'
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
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { lazy, Suspense, useState } from 'react'

import { ChannelCadenceDialog } from '@/components/channel-cadence-dialog'
import { ChannelRow, ChannelActionsMenu, channelStatus } from '@/components/channel-row'
import { ChannelScopeSwitch } from '@/components/channel-scope-switch'
import { ChannelSharingDialog } from '@/components/channel-sharing-dialog'
import { DashboardPageHeader } from '@/components/dashboard-page-header'
import { channelProfileLabel } from '@/components/dashboard-publication-parts'
import { EmptyState } from '@/components/empty-state'
import { channelHasBrandIcon } from '@/components/identity-visuals'
import { ProjectPage } from '@/components/project-page'
import {
    api,
    ApiError,
    formatApiError,
    type ChannelCreationProfile,
    type ChannelCreationOutcome,
} from '@/lib/api'
import { useDashboardGlobal } from '@/lib/dashboard-context'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

// The creation dialog builds a channel content preview, which reaches the uploader
// and its media picker. It stays out of the chunk this page loads until it opens.
const ChannelCreationDialog = lazy(() =>
    import('@/components/channel-creation-dialog').then(module => ({
        default: module.ChannelCreationDialog,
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
            workspaceName={
                global.workspaces.find(workspace => workspace.id === global.selectedWorkspaceId)
                    ?.name ?? null
            }
            projectId={projectId}
        />
    )
}
function WorkspaceChannelContent({
    workspaceId,
    workspaceName,
    projectId,
}: {
    workspaceId: string
    readonly workspaceName: string | null
    projectId?: string
}) {
    const [includeArchived, setIncludeArchived] = useState(false)
    const [pickerOpen, setPickerOpen] = useState(false)
    const [pickerProjectId, setPickerProjectId] = useState<string | null>(null)
    const [dialogProjectId, setDialogProjectId] = useState<string | null>(null)
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [sharingChannelId, setSharingChannelId] = useState<string | null>(null)
    const [cadenceChannel, setCadenceChannel] = useState<WorkspaceChannel | null>(null)
    const queryClient = useQueryClient()
    const query = useQuery({
        queryKey: ['workspace-channels', workspaceId, true],
        staleTime: 0,
        queryFn: () => api.listWorkspaceChannels(workspaceId, true),
    })
    const data = query.data
    const visibleChannels =
        data?.channels.filter(channel => includeArchived || channel.state === 'active') ?? []
    const archivedCount = data?.channels.filter(channel => channel.state === 'archived').length ?? 0
    const projects = data?.projects ?? []
    const sharingChannel = data?.channels.find(channel => channel.id === sharingChannelId) ?? null
    const canCreate = projects.filter(p => p.canCreate)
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
    return (
        <ProjectPage
            width="wide"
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
                    <DialogContent aria-describedby={undefined} className="sm:max-w-md">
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
                            return (
                                <ChannelRow
                                    key={channel.id}
                                    channel={channel}
                                    status={channelStatus({
                                        archived: channel.state === 'archived',
                                        connectionState: channel.connectionState,
                                        manual,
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
                                        ...(usedBy.length === 1
                                            ? [m.channels_used_by({ projects: usedBy[0]! })]
                                            : usedBy.length > 1
                                              ? [m.channels_used_by_count({ count: usedBy.length })]
                                              : []),
                                    ]}
                                    menu={
                                        <ChannelActionsMenu
                                            channel={channel}
                                            disabled={false}
                                            canManage={channel.canManage}
                                            onShare={() => setSharingChannelId(channel.id)}
                                            sharingLabel={m.nav_projects()}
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
                            : m.workspace_channels_show_archived({ count: archivedCount })}
                    </Button>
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
            {cadenceChannel ? (
                <ChannelCadenceDialog
                    workspaceId={workspaceId}
                    channel={cadenceChannel}
                    timeZone={projects[0]?.timeZone ?? 'UTC'}
                    onClose={() => setCadenceChannel(null)}
                    onChanged={refresh}
                />
            ) : null}
        </ProjectPage>
    )
}

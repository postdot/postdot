import { Alert, AlertDescription, AlertTitle } from '@postdot/ui/components/alert'
import { Button } from '@postdot/ui/components/button'
import { IconButton } from '@postdot/ui/components/icon-button'
import { CloseIcon } from '@solar-icons/react/linear/close'
import { InfoCircleIcon } from '@solar-icons/react/linear/info-circle'
import { LinkIcon } from '@solar-icons/react/linear/link'
import { Link } from '@tanstack/react-router'
import { lazy, Suspense, useState } from 'react'

import {
    ChannelLifecycleDialog,
    type ChannelLifecycleAction,
} from '@/components/channel-lifecycle-dialog'
import { ChannelManagingProjectDialog } from '@/components/channel-managing-project-dialog'
import { ChannelPlatformDialog } from '@/components/channel-platform-dialog'
import { ChannelScopeSwitch } from '@/components/channel-scope-switch'
import { ChannelSharingDialog } from '@/components/channel-sharing-dialog'
import { EmptyState } from '@/components/empty-state'
import { PageFrame } from '@/components/page-frame'
import { ProjectChannelSetsSection } from '@/components/project-channel-sets-section'
import { ProjectSignaturesSection } from '@/components/project-signatures-section'
import { PublisherConnectionPanel } from '@/components/publisher-connection-panel'
import type { Channel } from '@/lib/api'
import {
    useDashboardGlobal,
    useIsLabsFeatureEnabled,
    useProjectDashboard,
} from '@/lib/dashboard-context'
import { useLanguage } from '@/lib/i18n'
import { useProjectPastPosts } from '@/lib/past-posts'
import { useProjectChannelActions } from '@/lib/project-channel-actions'
import { usePublicationComposer } from '@/lib/publication-composer-context'
import {
    hasRecoverablePublicationContent,
    readPublicationRecovery,
} from '@/lib/publication-recovery'
import type { PublisherCallbackResult } from '@/lib/publisher-connection-feedback'
import * as m from '@/paraglide/messages.js'
import { providerCallbackCopy, type ProviderSelection } from '@/providers/connection-callbacks'

import { useAssistantWorkspace } from './assistant-workspace-context'
import { ChannelAssistantInstruction } from './channel-assistant-instruction'
import { ChannelCadenceDialog } from './channel-cadence-dialog'
import { ChannelGifDialog } from './channel-gif-dialog'
import { PastPostsDialog, PastPostsRemovalDialog } from './past-posts-dialog'

// Both editors build a channel content preview, which reaches the uploader and its
// media picker. Nothing on the channels page shows one until a person asks for it,
// so the pair stays out of the chunk this route loads.
const ChannelCreationDialog = lazy(() =>
    import('@/components/channel-creation-dialog').then(module => ({
        default: module.ChannelCreationDialog,
    }))
)

const ChannelProfileEditorDialog = lazy(() =>
    import('@/components/channel-profile-editor-dialog').then(module => ({
        default: module.ChannelProfileEditorDialog,
    }))
)

interface ChannelManagementPageProps {
    readonly providerSelection?: ProviderSelection
    readonly onDismissPublisherFeedback?: () => Promise<void>
    readonly startCreating?: boolean
    readonly publisherFeedback?: {
        readonly channelId?: string
        readonly result: PublisherCallbackResult
    }
}

export function ChannelManagementPage({
    onDismissPublisherFeedback,
    publisherFeedback,
    providerSelection,
    startCreating = false,
}: ChannelManagementPageProps) {
    useLanguage()
    const SelectionDialog = providerSelection?.Dialog
    const { isInstanceAdmin, projects, session } = useDashboardGlobal()
    const { channels, connections, project, projectRole } = useProjectDashboard()
    const { postContent, postTitle, publicationTargets, sourceMedia } = usePublicationComposer()
    const {
        error,
        onArchiveChannel,
        onConnectCustomHttpPublisher,
        onConvertChannel,
        onPublisherConnected,
        onCreateChannel,
        onDeleteChannel,
        onDisconnectPublisher,
        onRefreshProject,
        onRenameChannel,
        onRestoreChannel,
        pending,
    } = useProjectChannelActions()
    const canEditProject = projectRole === 'owner' || projectRole === 'editor'
    const canResumeComposition =
        canEditProject &&
        (hasRecoverablePublicationContent({
            postContent,
            postTitle,
            publicationTargets,
            sourceMedia,
        }) ||
            readPublicationRecovery(project.id, session.user.id) !== null)
    const [profileChannel, setProfileChannel] = useState<Channel | null>(null)
    const { browserEnabled, sharedEnabled } = useAssistantWorkspace()
    const browserLabsEnabled = useIsLabsFeatureEnabled('assistant-browser')
    const canUseBrowser = browserEnabled && browserLabsEnabled
    const [instructionChannel, setInstructionChannel] = useState<Channel | null>(null)
    const [cadenceChannel, setCadenceChannel] = useState<Channel | null>(null)
    const [gifChannel, setGifChannel] = useState<Channel | null>(null)
    const [sharingChannel, setSharingChannel] = useState<Channel | null>(null)
    const [managingChannel, setManagingChannel] = useState<Channel | null>(null)
    const [pastPostsChannel, setPastPostsChannel] = useState<Channel | null>(null)
    const [undoneChannel, setUndoneChannel] = useState<Channel | null>(null)
    const pastPosts = useProjectPastPosts(project.id, channels.length > 0)
    const [platformChannel, setPlatformChannel] = useState<Channel | null>(null)
    const [lifecycle, setLifecycle] = useState<{
        readonly action: ChannelLifecycleAction
        readonly channel: Channel
    } | null>(null)

    async function handleLifecycleAction(
        action: ChannelLifecycleAction,
        channel: Channel,
        name: string
    ): Promise<boolean> {
        const completed =
            action === 'rename'
                ? await onRenameChannel(channel.id, name, channel.revision)
                : action === 'archive'
                  ? await onArchiveChannel(channel.id, channel.revision)
                  : action === 'restore'
                    ? await onRestoreChannel(channel.id, channel.revision)
                    : await onDeleteChannel(channel.id, channel.revision)
        if (completed) setLifecycle(null)
        return completed
    }

    return (
        <PageFrame
            column="management"
            action={
                canEditProject ? (
                    <Suspense fallback={null}>
                        <ChannelCreationDialog
                            projectId={project.id}
                            targetLabel={m.channel_create_in_project({ project: project.name })}
                            channels={channels}
                            onCreate={onCreateChannel}
                            pending={pending}
                            defaultOpen={startCreating}
                        />
                    </Suspense>
                ) : undefined
            }
            headerChildren={<ChannelScopeSwitch scope="project" projectId={project.id} />}
            title={m.channels_title()}>
            {providerSelection && SelectionDialog && canEditProject ? (
                <Suspense fallback={null}>
                    <SelectionDialog
                        key={providerSelection.selection}
                        projectId={project.id}
                        channelId={providerSelection.channelId}
                        channelName={
                            channels.find(channel => channel.id === providerSelection.channelId)
                                ?.name ?? providerSelection.providerName
                        }
                        selection={providerSelection.selection}
                        onClose={() => void onDismissPublisherFeedback?.()}
                        onConnected={async () => {
                            await onDismissPublisherFeedback?.()
                            await onRefreshProject()
                        }}
                    />
                </Suspense>
            ) : null}

            {error && lifecycle === null ? (
                <Alert
                    variant="destructive"
                    className="mb-6 rounded-md border-state-failed/35 bg-state-failed/10">
                    <AlertTitle>{m.channels_action_failed()}</AlertTitle>
                    <AlertDescription>{error}</AlertDescription>
                </Alert>
            ) : null}

            {publisherFeedback ? (
                <PublisherCallbackFeedback
                    canResumeComposition={canResumeComposition}
                    channelId={publisherFeedback.channelId}
                    onDismiss={onDismissPublisherFeedback}
                    onRefreshProject={onRefreshProject}
                    projectId={project.id}
                    result={publisherFeedback.result}
                />
            ) : null}

            <section id="channels" className="scroll-mt-20">
                {channels.length > 0 ? (
                    <PublisherConnectionPanel
                        channels={channels}
                        connections={connections}
                        pending={pending}
                        onEditProfile={setProfileChannel}
                        onLifecycleAction={(action, channel) => setLifecycle({ action, channel })}
                        onCadence={setCadenceChannel}
                        onGifSettings={isInstanceAdmin ? setGifChannel : undefined}
                        assistantProjectId={sharedEnabled ? project.id : undefined}
                        onAssistantInstruction={canUseBrowser ? setInstructionChannel : undefined}
                        onShare={canEditProject ? setSharingChannel : undefined}
                        onManageProjects={canEditProject ? setManagingChannel : undefined}
                        pastPosts={pastPosts}
                        onPastPosts={canEditProject ? setPastPostsChannel : undefined}
                        onRemovePastPosts={canEditProject ? setUndoneChannel : undefined}
                        onChoosePlatform={canEditProject ? setPlatformChannel : undefined}
                        onPublisherConnected={onPublisherConnected}
                        onConnectCustomHttpPublisher={onConnectCustomHttpPublisher}
                        onDisconnectPublisher={onDisconnectPublisher}
                        isInstanceAdmin={isInstanceAdmin}
                        readOnly={!canEditProject}
                    />
                ) : (
                    <EmptyState
                        className="mt-4"
                        description={m.channels_empty_description()}
                        icon={<LinkIcon aria-hidden="true" />}
                        layout="default"
                        title={m.channels_empty_title()}
                    />
                )}
            </section>

            <ProjectChannelSetsSection />
            <ProjectSignaturesSection />

            {platformChannel ? (
                <ChannelPlatformDialog
                    channel={platformChannel}
                    pending={pending}
                    onClose={() => setPlatformChannel(null)}
                    onConvert={onConvertChannel}
                />
            ) : null}
            {canUseBrowser && instructionChannel ? (
                <ChannelAssistantInstruction
                    channel={instructionChannel}
                    projectId={project.id}
                    onClose={() => setInstructionChannel(null)}
                />
            ) : null}
            {gifChannel ? (
                <ChannelGifDialog
                    projectId={project.id}
                    channel={gifChannel}
                    onClose={() => setGifChannel(null)}
                />
            ) : null}
            {pastPostsChannel ? (
                <PastPostsDialog
                    channel={pastPostsChannel}
                    projectId={project.id}
                    timeZone={project.timeZone}
                    onClose={() => setPastPostsChannel(null)}
                />
            ) : null}
            {undoneChannel ? (
                <PastPostsRemovalDialog
                    channel={undoneChannel}
                    projectId={project.id}
                    onClose={() => setUndoneChannel(null)}
                />
            ) : null}
            {cadenceChannel ? (
                <ChannelCadenceDialog
                    channel={cadenceChannel}
                    projectId={project.id}
                    timeZone={project.timeZone}
                    onClose={() => setCadenceChannel(null)}
                    onChanged={onRefreshProject}
                />
            ) : null}
            {canEditProject ? (
                <Suspense fallback={null}>
                    <ChannelProfileEditorDialog
                        channel={profileChannel}
                        open={profileChannel !== null}
                        pending={pending}
                        onOpenChange={open => {
                            if (!open) setProfileChannel(null)
                        }}
                        onRefreshProject={onRefreshProject}
                    />
                </Suspense>
            ) : null}
            {canEditProject ? (
                <ChannelManagingProjectDialog
                    channel={managingChannel}
                    open={managingChannel !== null}
                    projectId={project.id}
                    onChanged={onRefreshProject}
                    onOpenChange={open => {
                        if (!open) setManagingChannel(null)
                    }}
                />
            ) : null}
            {canEditProject ? (
                <ChannelSharingDialog
                    candidates={projects.filter(
                        candidate =>
                            candidate.workspaceId === project.workspaceId &&
                            candidate.id !== project.id
                    )}
                    channel={sharingChannel}
                    open={sharingChannel !== null}
                    projectId={project.id}
                    onChanged={onRefreshProject}
                    onOpenChange={open => {
                        if (!open) setSharingChannel(null)
                    }}
                />
            ) : null}
            {canEditProject ? (
                <ChannelLifecycleDialog
                    action={lifecycle?.action ?? null}
                    channel={lifecycle?.channel ?? null}
                    open={lifecycle !== null}
                    pending={pending}
                    error={error}
                    onAction={handleLifecycleAction}
                    onOpenChange={open => {
                        if (!open) setLifecycle(null)
                    }}
                />
            ) : null}
        </PageFrame>
    )
}

function PublisherCallbackFeedback({
    canResumeComposition,
    channelId,
    onDismiss,
    onRefreshProject,
    projectId,
    result,
}: {
    readonly canResumeComposition: boolean
    readonly channelId?: string
    readonly onDismiss?: () => Promise<void>
    readonly onRefreshProject: () => Promise<void>
    readonly projectId: string
    readonly result: PublisherCallbackResult
}) {
    const copy = publisherCallbackCopy(result)
    const targetId =
        channelId === undefined ? 'publisher-connections' : `publisher-connection-${channelId}`
    const hasTarget = channelId !== undefined
    const isSuccess = result === 'connected'

    async function handleRefresh() {
        try {
            await onRefreshProject()
            await onDismiss?.()
        } catch {
            // The dashboard context keeps the query error visible when refresh fails.
        }
    }

    return (
        <Alert
            className={
                isSuccess
                    ? 'mb-6 rounded-md border-state-published/35 bg-state-published/10'
                    : 'mb-6 rounded-md border-state-attention/35 bg-state-attention/10'
            }>
            <InfoCircleIcon aria-hidden="true" />
            <AlertTitle>{copy.title}</AlertTitle>
            <AlertDescription className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>{copy.description}</span>
                {canResumeComposition ? (
                    <Link
                        className="font-medium text-foreground underline-offset-4 hover:underline"
                        params={{ projectId }}
                        to="/dashboard/projects/$projectId/publications/new">
                        {m.publication_resume_composition()}
                    </Link>
                ) : isSuccess ? (
                    <Button
                        nativeButton={false}
                        render={
                            <Link
                                params={{ projectId }}
                                to="/dashboard/projects/$projectId/publications/new"
                            />
                        }
                        size="sm"
                        variant="ghost">
                        {m.publisher_callback_create_publication()}
                    </Button>
                ) : result === 'publisher_exists' ? (
                    <Button
                        className="h-auto p-0 font-medium text-foreground underline-offset-4 hover:bg-transparent hover:text-foreground hover:underline"
                        disabled={onDismiss === undefined}
                        onClick={() => void handleRefresh()}
                        size="sm"
                        variant="ghost">
                        {m.publisher_callback_refresh()}
                    </Button>
                ) : hasTarget ? (
                    <a
                        className="font-medium text-foreground underline-offset-4 hover:underline"
                        href={`#${targetId}`}>
                        {m.publisher_callback_view_connection()}
                    </a>
                ) : null}
            </AlertDescription>
            {onDismiss ? (
                <div className="absolute top-2 end-2">
                    <IconButton
                        label={m.common_close()}
                        onClick={() => void onDismiss()}
                        size="icon-xs"
                        variant="ghost">
                        <CloseIcon aria-hidden="true" />
                    </IconButton>
                </div>
            ) : null}
        </Alert>
    )
}

function publisherCallbackCopy(result: PublisherCallbackResult): {
    readonly description: string
    readonly title: string
} {
    switch (result) {
        case 'connected':
            return {
                description: m.publisher_callback_connected_description(),
                title: m.publisher_callback_connected_title(),
            }
        case 'already_used':
            return {
                description: m.publisher_callback_already_used_description(),
                title: m.publisher_callback_already_used_title(),
            }
        case 'authorization_denied':
            return {
                description: m.publisher_callback_authorization_denied_description(),
                title: m.publisher_callback_authorization_denied_title(),
            }
        case 'invalid_callback':
            return {
                description: m.publisher_callback_invalid_description(),
                title: m.publisher_callback_invalid_title(),
            }
        case 'invalid_destination':
            return {
                description: m.publisher_callback_invalid_destination_description(),
                title: m.publisher_callback_invalid_destination_title(),
            }
        case 'provider_unavailable':
            return {
                description: m.publisher_callback_provider_unavailable_description(),
                title: m.publisher_callback_provider_unavailable_title(),
            }
        case 'publisher_exists':
            return {
                description: m.publisher_callback_publisher_exists_description(),
                title: m.publisher_callback_publisher_exists_title(),
            }
        case 'channel_mismatch':
        case 'channel_missing':
        case 'channel_ambiguous':
        case 'insufficient_scopes':
        case 'missing_refresh_token':
            return providerCallbackCopy(result)
        case 'incompatible_profile':
            return {
                description: m.publisher_callback_incompatible_profile_description(),
                title: m.publisher_callback_incompatible_profile_title(),
            }
    }
}

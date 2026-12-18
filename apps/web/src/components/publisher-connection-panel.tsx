import { gifUploadSupported } from '@postdot/core'
import { Button, buttonVariants } from '@postdot/ui/components/button'
import { SettingsIcon } from '@solar-icons/react/linear/settings'
import { Link } from '@tanstack/react-router'
import { useState } from 'react'

import type { ChannelLifecycleAction } from '@/components/channel-lifecycle-dialog'
import { ChannelActionsMenu, ChannelRow, channelStatus } from '@/components/channel-row'
import { CustomHttpConnectionDialog } from '@/components/custom-http-connection-dialog'
import { channelProfileLabel } from '@/components/dashboard-publication-parts'
import type {
    Channel,
    ChannelListItem,
    CustomHttpAuthentication,
    ProviderApplicationProvider,
    PublisherConnection,
} from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import { useProviderSetup } from '@/lib/use-provider-setup'
import * as m from '@/paraglide/messages.js'
import { ProviderConnection } from '@/providers/connection'
import { providerRegistry } from '@/providers/registry'

interface PublisherConnectionPanelProps {
    readonly channels: readonly ChannelListItem[]
    readonly connections: readonly PublisherConnection[]
    readonly pending: boolean
    readonly onEditProfile: (channel: Channel) => void
    readonly onLifecycleAction: (action: ChannelLifecycleAction, channel: Channel) => void
    readonly assistantProjectId?: string | undefined
    readonly onAssistantInstruction?: (channel: Channel) => void
    readonly onCadence?: (channel: Channel) => void
    readonly onGifSettings?: (channel: Channel) => void
    readonly onShare?: (channel: Channel) => void
    readonly onManageProjects?: (channel: Channel) => void
    /** GH #146: offered on channels published by hand with generic rules. */
    readonly onChoosePlatform?: (channel: Channel) => void
    readonly onConnectCustomHttpPublisher: (
        channelId: string,
        input: {
            endpointUrl: string
            authentication: CustomHttpAuthentication
            externalAccountName?: string | null
            secret: string
        }
    ) => Promise<boolean>
    readonly onPublisherConnected: () => Promise<boolean>
    readonly onDisconnectPublisher: (channelId: string) => Promise<void>
    readonly isInstanceAdmin?: boolean
    readonly readOnly?: boolean
}

export function PublisherConnectionPanel({
    channels,
    connections,
    pending,
    onEditProfile,
    onLifecycleAction,
    onCadence,
    onGifSettings,
    onAssistantInstruction,
    assistantProjectId,
    onShare,
    onManageProjects,
    onChoosePlatform,
    onConnectCustomHttpPublisher,
    onPublisherConnected,
    onDisconnectPublisher,
    isInstanceAdmin = false,
    readOnly = false,
}: PublisherConnectionPanelProps) {
    useLanguage()
    const setup = useProviderSetup({
        enabled: !readOnly,
        isInstanceAdmin,
        projectId: channels[0]?.projectId,
    })
    const readinessProjectId = channels[0]?.projectId
    const [selectedProviderApplications, setSelectedProviderApplications] = useState<
        Partial<Record<ProviderApplicationProvider, string>>
    >({})

    const applicationsFor = setup.applicationsFor

    function selectedApplicationId(provider: ProviderApplicationProvider): string | undefined {
        const applications = applicationsFor(provider)
        if (applications.length < 2) return applications[0]?.id

        const selected = selectedProviderApplications[provider]
        if (
            selected !== undefined &&
            applications.some(application => application.id === selected)
        ) {
            return selected
        }

        return applications.find(application => application.isDefault)?.id ?? applications[0]?.id
    }

    function selectApplication(provider: ProviderApplicationProvider, applicationId: string) {
        setSelectedProviderApplications(current => ({
            ...current,
            [provider]: applicationId,
        }))
    }

    const connectionsByChannel = new Map(
        connections.map(connection => [connection.channelId, connection])
    )
    function needsPlatformSetup(channel: ChannelListItem): boolean {
        if (readOnly) return false
        if (connectionsByChannel.get(channel.id)?.state === 'active') return false
        return setup.needsSetup(channel)
    }
    if (channels.length === 0) return null

    return (
        <section
            id="publisher-connections"
            className="divide-y divide-border/50 overflow-hidden rounded-lg border border-border/60 bg-surface-raised shadow-surface">
            {channels.map(channel => {
                const canManageChannel = channel.canManage !== false
                const connection = connectionsByChannel.get(channel.id)
                const archived = channel.state === 'archived'
                const manual = channel.executionMode === 'manual'
                const definition = manual
                    ? undefined
                    : providerRegistry.forExecution(channel.execution)
                // A platform channel published by hand keeps its platform name (GH #146).
                const platformName =
                    channel.execution.kind === 'built_in'
                        ? channelProfileLabel(channel.profileId)
                        : undefined
                const platform =
                    channel.execution.kind === 'declarative_http'
                        ? m.channel_custom_profile()
                        : manual
                          ? platformName === undefined
                              ? m.channel_platform_manual()
                              : m.channel_platform_by_hand({ platform: platformName })
                          : channelProfileLabel(channel.profileId)
                const canConnect =
                    !manual && (connection === undefined || connection.state !== 'active')
                const needsSetup = needsPlatformSetup(channel)
                const provider =
                    channel.execution.kind === 'built_in' &&
                    isProviderApplicationProvider(channel.execution.contractId)
                        ? channel.execution.contractId
                        : undefined
                const readinessUnavailable = canConnect && setup.readinessUnavailable(channel)
                const status = channelStatus({
                    archived,
                    connectionState: connection?.state ?? 'none',
                    manual,
                    needsSetup,
                })
                const details = manual || archived ? [] : connectionDetails(connection)
                // An automated channel's platform is already named by its mark and its
                // connect action; only a by-hand or custom channel needs the words here.
                const platformDetail =
                    manual || channel.execution.kind === 'declarative_http' ? [platform] : []
                const note = archived
                    ? null
                    : readinessUnavailable
                      ? m.channel_platform_setup_unavailable()
                      : needsSetup && !isInstanceAdmin
                        ? m.channel_setup_waiting({ platform })
                        : !manual &&
                            channel.execution.kind === 'built_in' &&
                            definition === undefined &&
                            connection === undefined
                          ? m.publisher_unsupported_contract()
                          : connection !== undefined && connection.state !== 'active'
                            ? m.publisher_reconnection_required()
                            : null
                const manageable = !readOnly && canManageChannel && !archived
                // A newer shipped version of this channel's rules (GH #48).
                const rulesUpdate = manageable && channel.profileUpgradeAvailable === true

                return (
                    <ChannelRow
                        id={`publisher-connection-${channel.id}`}
                        key={channel.id}
                        channel={channel}
                        status={status}
                        secondary={[
                            ...(details.length > 0 ? details : platformDetail),
                            ...(channel.shared && !archived ? [m.channel_shared_badge()] : []),
                        ]}
                        note={
                            rulesUpdate ? (
                                <>
                                    {note ? <span>{note}</span> : null}
                                    <span>{m.channel_rules_update_available()}</span>
                                    <Button
                                        size="xs"
                                        variant="link"
                                        className="h-auto px-0"
                                        data-channel-rules-update
                                        disabled={pending}
                                        onClick={() => onEditProfile(channel)}>
                                        {m.channel_review_new_rules()}
                                    </Button>
                                </>
                            ) : (
                                note
                            )
                        }
                        action={
                            !manageable || !canConnect ? null : needsSetup ? (
                                isInstanceAdmin ? (
                                    <Link
                                        className={buttonVariants({
                                            size: 'sm',
                                            variant: 'outline',
                                        })}
                                        to="/dashboard/settings/provider-applications"
                                        search={{
                                            projectId: readinessProjectId,
                                            workspaceId: undefined,
                                        }}>
                                        <SettingsIcon aria-hidden="true" />
                                        {m.channel_setup_platform({ platform })}
                                    </Link>
                                ) : null
                            ) : provider !== undefined &&
                              setup.readiness[provider] !== 'ready' &&
                              applicationsFor(provider).length === 0 ? (
                                setup.readiness[provider] === 'unavailable' ? (
                                    isInstanceAdmin ? (
                                        <Link
                                            className={buttonVariants({
                                                size: 'sm',
                                                variant: 'outline',
                                            })}
                                            to="/dashboard/settings/diagnostics"
                                            search={{
                                                projectId: readinessProjectId,
                                                workspaceId: undefined,
                                            }}>
                                            {m.diagnostics_title()}
                                        </Link>
                                    ) : (
                                        <Button size="sm" variant="outline" onClick={setup.recheck}>
                                            {m.common_retry()}
                                        </Button>
                                    )
                                ) : (
                                    <p role="status" className="text-xs text-muted-foreground">
                                        {m.common_loading()}
                                    </p>
                                )
                            ) : definition !== undefined ? (
                                <ProviderConnection
                                    definition={definition}
                                    channel={channel}
                                    disabled={pending}
                                    reconnect={connection !== undefined}
                                    applications={
                                        definition.applicationProvider
                                            ? applicationsFor(definition.applicationProvider)
                                            : []
                                    }
                                    applicationId={
                                        definition.applicationProvider
                                            ? selectedApplicationId(definition.applicationProvider)
                                            : undefined
                                    }
                                    onApplicationChange={id => {
                                        if (definition.applicationProvider)
                                            selectApplication(definition.applicationProvider, id)
                                    }}
                                    onConnected={onPublisherConnected}
                                />
                            ) : channel.execution.kind === 'declarative_http' ? (
                                <CustomHttpConnectionDialog
                                    channel={channel}
                                    disabled={pending}
                                    onConnect={onConnectCustomHttpPublisher}
                                    reconnect={connection !== undefined}
                                />
                            ) : null
                        }
                        menu={
                            readOnly ? undefined : (
                                <ChannelActionsMenu
                                    channel={channel}
                                    canManage={canManageChannel}
                                    disabled={pending}
                                    onDisconnect={
                                        connection?.state === 'active' && !archived
                                            ? () => void onDisconnectPublisher(channel.id)
                                            : undefined
                                    }
                                    onEditProfile={() => onEditProfile(channel)}
                                    onLifecycleAction={action => onLifecycleAction(action, channel)}
                                    {...(assistantProjectId ? { assistantProjectId } : {})}
                                    onAssistantInstruction={
                                        manual && onAssistantInstruction
                                            ? () => onAssistantInstruction(channel)
                                            : undefined
                                    }
                                    onCadence={onCadence ? () => onCadence(channel) : undefined}
                                    onGifSettings={
                                        onGifSettings &&
                                        channel.execution.kind === 'built_in' &&
                                        gifUploadSupported(channel.execution.contractId)
                                            ? () => onGifSettings(channel)
                                            : undefined
                                    }
                                    onShare={
                                        onShare && !archived ? () => onShare(channel) : undefined
                                    }
                                    onManageProjects={
                                        onManageProjects && !archived && channel.canManage !== false
                                            ? () => onManageProjects(channel)
                                            : undefined
                                    }
                                    onChoosePlatform={
                                        onChoosePlatform &&
                                        manageable &&
                                        channel.execution.kind === 'manual'
                                            ? () => onChoosePlatform(channel)
                                            : undefined
                                    }
                                />
                            )
                        }
                    />
                )
            })}
        </section>
    )
}

/** The connected account, as people recognise it: handle, page or endpoint. */
function connectionDetails(connection: PublisherConnection | undefined): string[] {
    if (connection === undefined) return []
    if (connection.kind === 'custom_http') {
        const endpoint = connection.endpointUrl ?? m.publisher_custom_endpoint()
        return [endpoint]
    }
    const definition = providerRegistry.get(connection.providerId)
    const account =
        definition?.accountLabel(connection) ??
        connection.destination?.name ??
        connection.externalAccountName ??
        connection.externalAccountId
    return account ? [account] : []
}

/** Installation application identities are supplied by provider modules. */
function isProviderApplicationProvider(value: string): value is ProviderApplicationProvider {
    return providerRegistry.get(value)?.applicationProvider !== undefined
}

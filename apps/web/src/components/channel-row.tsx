import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@postdot/ui/components/dropdown-menu'
import { IconButton } from '@postdot/ui/components/icon-button'
import { ArchiveIcon } from '@solar-icons/react/linear/archive'
import { Buildings2Icon } from '@solar-icons/react/linear/buildings-2'
import { ChatRoundIcon } from '@solar-icons/react/linear/chat-round'
import { ChecklistMinimalisticIcon } from '@solar-icons/react/linear/checklist-minimalistic'
import { ClockCircleIcon } from '@solar-icons/react/linear/clock-circle'
import { HistoryIcon } from '@solar-icons/react/linear/history'
import { MenuDotsVerticalIcon } from '@solar-icons/react/linear/menu-dots-vertical'
import { Pen2Icon } from '@solar-icons/react/linear/pen-2'
import { RestartIcon } from '@solar-icons/react/linear/restart'
import { RoutingIcon } from '@solar-icons/react/linear/routing'
import { ShareIcon } from '@solar-icons/react/linear/share'
import { TrashBinMinimalisticIcon } from '@solar-icons/react/linear/trash-bin-minimalistic'
import { UnlinkIcon } from '@solar-icons/react/linear/unlink'
import { Link } from '@tanstack/react-router'
import type { ReactNode } from 'react'

import { ChannelAvatar } from '@/components/identity-visuals'
import { StatusText, type StatusTone } from '@/components/status-text'
import type { Channel, WorkspaceChannelConnectionState } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

import type { ChannelLifecycleAction } from './channel-lifecycle-dialog'

export type ChannelHealthState = 'healthy' | 'expires_soon' | 'reconnect_required' | 'failing'

/** The part of a connection-health entry a channel row acts on. */
export interface ChannelHealthSummary {
    readonly state: ChannelHealthState
    readonly tokenExpiresAt: number | null
    readonly reconnectAt: number | null
}

export type ChannelHealthInput = ChannelHealthState | ChannelHealthSummary | null | undefined

function healthStateOf(health: ChannelHealthInput): ChannelHealthState | null {
    if (health == null) return null
    return typeof health === 'string' ? health : health.state
}

/**
 * When this connection stops working unless a person acts: the reconnect deadline
 * when the API names one, otherwise the token expiry. A healthy connection and a
 * bare state word carry no date to show.
 */
export function channelHealthExpiresAt(health: ChannelHealthInput): number | null {
    if (health == null || typeof health === 'string' || health.state === 'healthy') return null
    return health.reconnectAt ?? health.tokenExpiresAt
}

/** Whether reconnecting is this row's single next action. */
export function channelHealthNeedsReconnect(health: ChannelHealthInput): boolean {
    const state = healthStateOf(health)
    return state === 'failing' || state === 'reconnect_required' || state === 'expires_soon'
}

/**
 * The word a channel row carries. A working connection is quiet: muted text, no coloured mark
 * on every row of a list. Colour is kept for the states a person has to act on.
 *
 * Health precedence is failing, then reconnect required, then expiring soon: a
 * connection that has stopped answering is never dressed up as a milder expiry
 * warning just because its token is also running out.
 */
export function channelStatus({
    archived,
    connectionState,
    health,
    manual,
    needsSetup = false,
}: {
    readonly archived: boolean
    readonly connectionState: WorkspaceChannelConnectionState
    readonly health?: ChannelHealthInput
    readonly manual: boolean
    readonly needsSetup?: boolean
}): { readonly label: string; readonly tone: StatusTone } | null {
    if (archived) return { label: m.channel_archived(), tone: 'neutral' }
    if (manual) return null
    const healthState = healthStateOf(health)
    if (healthState === 'failing')
        return { label: m.channel_connection_failing_label(), tone: 'critical' }
    if (healthState === 'reconnect_required')
        return { label: m.publisher_reconnect_required_status(), tone: 'attention' }
    if (healthState === 'expires_soon')
        return { label: m.channel_connection_expires_soon_label(), tone: 'attention' }
    if (connectionState === 'active') return { label: m.channel_connected(), tone: 'neutral' }
    if (connectionState === 'revoked')
        return { label: m.publisher_access_revoked(), tone: 'critical' }
    if (connectionState === 'reconnect_required')
        return {
            label: m.publisher_reconnect_required_status(),
            tone: 'attention',
        }
    if (needsSetup) return { label: m.publisher_setup_required(), tone: 'attention' }
    return { label: m.channel_needs_connection(), tone: 'attention' }
}

/** Shared anatomy for project and workspace channel lists. */
export function ChannelRow({
    channel,
    id,
    secondary,
    status,
    note,
    action,
    menu,
}: {
    readonly channel: { id: string; name: string; profileId: string; state: string }
    readonly id?: string
    readonly secondary: readonly ReactNode[]
    readonly status?: { label: string; tone: StatusTone } | null
    readonly note?: ReactNode
    readonly action?: ReactNode
    readonly menu?: ReactNode
}) {
    // A secondary line that only repeats the platform already named at the end
    // of the channel name ("Field Notes on LinkedIn" over "LinkedIn") says
    // nothing twice; the handle line starts at the first real detail.
    const visibleSecondary = secondary.filter(part => {
        if (typeof part !== 'string') return true
        const name = channel.name.toLowerCase()
        const label = part.toLowerCase()
        return label !== name && !name.endsWith(` ${label}`)
    })
    return (
        <article
            id={id}
            data-channel-row={channel.id}
            className="grid min-w-0 scroll-mt-20 grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-x-3 gap-y-2 px-4 py-3.5 page-sm:px-5">
            <ChannelAvatar
                channel={channel}
                className={channel.state === 'archived' ? 'opacity-40' : undefined}
                size="md"
            />
            <div className="min-w-0">
                <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5">
                    <p className="min-w-0 break-words text-sm font-medium">{channel.name}</p>
                    {status ? <StatusText tone={status.tone}>{status.label}</StatusText> : null}
                </div>
                {visibleSecondary.length > 0 ? (
                    <p className="mt-0.5 flex min-w-0 flex-wrap gap-x-2.5 text-xs text-muted-foreground">
                        {visibleSecondary.map((part, index) => (
                            <span
                                key={index}
                                className="min-w-0 break-words [overflow-wrap:anywhere]">
                                {part}
                            </span>
                        ))}
                    </p>
                ) : null}
                {note ? (
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                        {note}
                    </div>
                ) : null}
            </div>
            {action ? (
                <div className="col-span-full row-start-2 flex justify-start page-sm:col-span-1 page-sm:col-start-3 page-sm:row-auto page-sm:justify-end">
                    {action}
                </div>
            ) : null}
            {menu ? <div className="col-start-4 justify-self-end">{menu}</div> : null}
        </article>
    )
}

export function ChannelActionsMenu({
    channel,
    canManage = true,
    disabled,
    onEditProfile,
    onLifecycleAction,
    onDisconnect,
    onCadence,
    onGifSettings,
    onAssistantInstruction,
    assistantProjectId,
    onShare,
    onChoosePlatform,
    onManageProjects,
    onPastPosts,
    onRemovePastPosts,
}: {
    readonly canManage?: boolean
    readonly channel: Pick<Channel, 'id' | 'name' | 'state'>
    readonly disabled: boolean
    readonly onEditProfile?: () => void
    readonly onDisconnect?: () => void
    readonly onAssistantInstruction?: () => void
    readonly assistantProjectId?: string
    readonly onCadence?: () => void
    /** Offered only where the platform can receive a GIF file from Postdot. */
    readonly onGifSettings?: () => void
    readonly onShare?: () => void
    /** Moving which project manages the channel is its own dialog (audit H6). */
    readonly onManageProjects?: () => void
    /** A channel published by hand with generic rules can follow a platform (GH #146). */
    readonly onChoosePlatform?: () => void
    readonly onLifecycleAction?: (action: ChannelLifecycleAction) => void
    /** What the account published before joins the project (SPEC-030). */
    readonly onPastPosts?: () => void
    readonly onRemovePastPosts?: () => void
}) {
    useLanguage()
    const archived = channel.state === 'archived'

    return (
        <DropdownMenu>
            <DropdownMenuTrigger
                render={
                    <IconButton
                        label={m.channel_manage({ channel: channel.name })}
                        variant="ghost"
                        size="icon-sm"
                        className="shrink-0"
                        disabled={disabled}>
                        <MenuDotsVerticalIcon aria-hidden="true" />
                    </IconButton>
                }
            />

            <DropdownMenuContent align="end">
                {canManage && onEditProfile && onLifecycleAction ? (
                    <>
                        <DropdownMenuItem onClick={onEditProfile}>
                            <ChecklistMinimalisticIcon aria-hidden="true" />
                            {m.channel_edit_profile()}
                        </DropdownMenuItem>
                        {onChoosePlatform && !archived ? (
                            <DropdownMenuItem onClick={onChoosePlatform}>
                                <RoutingIcon aria-hidden="true" />
                                {m.channel_choose_platform()}
                            </DropdownMenuItem>
                        ) : null}
                        <DropdownMenuItem onClick={() => onLifecycleAction('rename')}>
                            <Pen2Icon aria-hidden="true" />
                            {m.channel_rename()}
                        </DropdownMenuItem>
                    </>
                ) : null}
                {canManage && onAssistantInstruction && !archived ? (
                    <DropdownMenuItem onClick={onAssistantInstruction}>
                        <Pen2Icon aria-hidden="true" />
                        {m.assistant_due_action()}
                    </DropdownMenuItem>
                ) : null}
                {canManage && assistantProjectId && !archived ? (
                    <DropdownMenuItem
                        render={
                            <Link
                                to="/dashboard/projects/$projectId/channels"
                                params={{ projectId: assistantProjectId }}
                                search={{ assistantChannel: channel.id }}
                            />
                        }>
                        <ChatRoundIcon aria-hidden="true" />
                        {m.shared_start_shared()}
                    </DropdownMenuItem>
                ) : null}
                {canManage && onCadence && !archived ? (
                    <DropdownMenuItem onClick={onCadence}>
                        <ClockCircleIcon aria-hidden="true" />
                        {m.cadence_action()}
                    </DropdownMenuItem>
                ) : null}
                {canManage && onGifSettings && !archived ? (
                    <DropdownMenuItem onClick={onGifSettings}>
                        <RestartIcon aria-hidden="true" />
                        {m.channel_gif_title()}
                    </DropdownMenuItem>
                ) : null}
                {onPastPosts && !archived ? (
                    <DropdownMenuItem onClick={onPastPosts}>
                        <HistoryIcon aria-hidden="true" />
                        {m.past_posts_action()}
                    </DropdownMenuItem>
                ) : null}
                {onRemovePastPosts ? (
                    <DropdownMenuItem onClick={onRemovePastPosts}>
                        <TrashBinMinimalisticIcon aria-hidden="true" />
                        {m.past_posts_remove_action()}
                    </DropdownMenuItem>
                ) : null}
                {onShare ? (
                    <DropdownMenuItem onClick={onShare}>
                        <ShareIcon aria-hidden="true" />
                        {m.channel_share_action()}
                    </DropdownMenuItem>
                ) : null}
                {onManageProjects ? (
                    <DropdownMenuItem onClick={onManageProjects}>
                        <Buildings2Icon aria-hidden="true" />
                        {m.channel_managing_project_action()}
                    </DropdownMenuItem>
                ) : null}
                {canManage && onDisconnect ? (
                    <DropdownMenuItem variant="destructive" onClick={onDisconnect}>
                        <UnlinkIcon aria-hidden="true" />
                        {m.publisher_disconnect()}
                    </DropdownMenuItem>
                ) : null}
                {canManage && onLifecycleAction ? (
                    <>
                        <DropdownMenuSeparator />
                        {archived ? (
                            <DropdownMenuItem onClick={() => onLifecycleAction('restore')}>
                                <RestartIcon aria-hidden="true" />
                                {m.channel_restore()}
                            </DropdownMenuItem>
                        ) : (
                            <DropdownMenuItem onClick={() => onLifecycleAction('archive')}>
                                <ArchiveIcon aria-hidden="true" />
                                {m.channel_archive()}
                            </DropdownMenuItem>
                        )}
                        {archived ? (
                            <DropdownMenuItem
                                variant="destructive"
                                onClick={() => onLifecycleAction('delete')}>
                                <TrashBinMinimalisticIcon aria-hidden="true" />
                                {m.channel_delete_permanently()}
                            </DropdownMenuItem>
                        ) : null}
                    </>
                ) : null}
            </DropdownMenuContent>
        </DropdownMenu>
    )
}

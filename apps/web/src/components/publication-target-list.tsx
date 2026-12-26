import { nextBestTimeInstant } from '@postdot/core'
import { Button } from '@postdot/ui/components/button'
import { Disclosure } from '@postdot/ui/components/disclosure'
import { Field as UiField, FieldLabel, FieldTitle } from '@postdot/ui/components/field'
import { IconButton } from '@postdot/ui/components/icon-button'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@postdot/ui/components/select'
import { cn } from '@postdot/ui/lib/utils'
import {
    AnimatePresence,
    m as motion,
    MotionLazy,
    SPRINGS,
    useIsPresent,
    useMotionFeaturesReady,
    useMotionPrefs,
} from '@postdot/ui/motion'
import { CloseIcon } from '@solar-icons/react/linear/close'
import { LayersMinimalisticIcon } from '@solar-icons/react/linear/layers-minimalistic'
import { useQueries, useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
    forwardRef,
    useEffect,
    useRef,
    useState,
    type Dispatch,
    type ReactNode,
    type SetStateAction,
} from 'react'

import { DateTimePicker } from '@/components/date-time-picker'
import { ChannelAvatar } from '@/components/identity-visuals'
import { postSharedScopeId } from '@/components/post-composer/use-post-composition'
import { api, type Channel, type ChannelListItem, type PublisherConnection } from '@/lib/api'
import { channelVariant } from '@/lib/channel-identity'
import { useChannelIdentityPeers } from '@/lib/channel-identity-context'
import {
    composerBestTimeQueryKey,
    composerCadenceQueryKey,
    composerChannelIds,
    composerSlotQueryKey,
    freeSlotOwners,
} from '@/lib/composer-schedule'
import { projectZoneName, toDateTimeLocal } from '@/lib/date-time'
import { formatInstant } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import {
    createPublicationTarget,
    type DeliveryMode,
    isPastSchedule,
    type PublicationTargetDraft,
} from '@/lib/publication-authoring'
import * as m from '@/paraglide/messages.js'

export const publicationSharedTabId = postSharedScopeId

export interface PublicationChannelRailProps {
    /** Quiet actions about the post's channels, after the last chip. */
    readonly actions?: ReactNode
    readonly activeChannelId: string
    readonly channels: readonly Channel[]
    readonly disabled: boolean
    readonly onActiveChannelChange: (channelId: string) => void
    readonly onSharedChange?: () => void
    readonly selectedChannelIds?: ReadonlySet<string>
    readonly sharedActive?: boolean
}

export function PublicationChannelRail({
    actions,
    activeChannelId,
    channels,
    disabled,
    onActiveChannelChange,
    onSharedChange,
    selectedChannelIds,
    sharedActive = false,
}: PublicationChannelRailProps) {
    useLanguage()
    const allChannelsSelected = selectedChannelIds === undefined

    return (
        <div
            data-publication-channel-selection="true"
            className="flex min-w-0 flex-wrap items-center gap-2">
            {onSharedChange ? (
                <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className={
                        sharedActive ? 'shrink-0 bg-surface-control shadow-control' : 'shrink-0'
                    }
                    aria-pressed={sharedActive}
                    disabled={disabled}
                    onClick={onSharedChange}>
                    {m.publication_new_shared_content()}
                </Button>
            ) : null}
            <div
                className="flex min-w-0 flex-wrap items-center gap-2 p-0.5"
                role="group"
                aria-label={m.publication_post_channels()}>
                {channels.map(channel => {
                    const selected = allChannelsSelected || selectedChannelIds.has(channel.id)
                    const active = channel.id === activeChannelId
                    // D5: labelled chips; the current channel is pressed, unused ones dashed.
                    return (
                        <Button
                            key={channel.id}
                            type="button"
                            variant="ghost"
                            aria-pressed={selected}
                            aria-current={active ? 'page' : undefined}
                            data-active-channel={active || undefined}
                            disabled={disabled}
                            onClick={() => onActiveChannelChange(channel.id)}
                            className={cn(
                                // A chip may shrink (its name then truncates) instead of
                                // running past the edge when the rail runs out of row (P6).
                                'h-9 min-w-0 max-w-56 shrink gap-2 rounded-full ps-1.5 pe-3 text-sm',
                                active
                                    ? 'bg-primary/12 text-primary ring-2 ring-primary/70 hover:bg-primary/16'
                                    : selected
                                      ? 'bg-surface-control shadow-control hover:bg-surface-control-hover'
                                      : 'border border-dashed border-border text-muted-foreground hover:border-solid hover:text-foreground'
                            )}>
                            <ChannelAvatar
                                channel={channel}
                                size="sm"
                                className={cn('rounded-full', !selected && 'opacity-70')}
                            />
                            <span className="min-w-0 truncate" dir="auto">
                                {channel.name}
                            </span>
                        </Button>
                    )
                })}
            </div>
            {actions}
        </div>
    )
}

export interface ComposerChannelSet {
    readonly id: string
    readonly name: string
    /** What one click on the set selects; archived channels are already skipped. */
    readonly activeChannelIds: readonly string[]
}

export interface PublicationChannelTabsProps {
    readonly createChannel?: ReactNode
    readonly activeTabId: string
    readonly channels: readonly ChannelListItem[]
    readonly channelSets?: readonly ComposerChannelSet[]
    readonly defaultScheduledAt: string
    readonly disabled: boolean
    readonly readOnly?: boolean
    readonly lockedTargetIds?: ReadonlySet<string>
    readonly onChange: Dispatch<SetStateAction<PublicationTargetDraft[]>>
    readonly onActiveTabChange: (tabId: string) => void
    readonly onRemoveTarget: (targetId: string) => void
    readonly projectId: string
    /**
     * The only channel of a post that has no text of its own: the post is that channel's, so
     * "All channels" has nothing to tell apart and stays out of the way.
     */
    readonly soleTargetId?: string
    readonly targets: readonly PublicationTargetDraft[]
    readonly timeZone: string
}

/**
 * The M6 chip motion, as data so a test can pin the contract: a new chip
 * arrives from the right edge the row grows toward (x 24 with a fade), a
 * removed chip slides back out to the right the way it came, siblings glide
 * on spring crisp, and no scale anywhere. Reduced motion collapses every
 * duration to an instant step and drops the travel.
 */
export function channelChipMotion(reduce: boolean, delay = 0) {
    return {
        initial: reduce ? false : { opacity: 0, x: 24 },
        animate: { opacity: 1, x: 0 },
        exit: {
            opacity: 0,
            x: reduce ? 0 : 24,
            transition: { duration: reduce ? 0.01 : 0.15, ease: 'easeIn' as const },
        },
        transition: reduce
            ? { duration: 0.01 }
            : {
                  layout: SPRINGS.crisp,
                  ...SPRINGS.crisp,
                  delay,
                  opacity: { duration: 0.18, delay },
              },
    }
}

/** A bulk set fans its chips out in order: 30ms per chip, capped at 210ms. */
export function channelChipEnterDelay(index: number, reduce: boolean) {
    return reduce ? 0 : Math.min(index * 0.03, 0.21)
}

/**
 * The M6 chip. A leaving chip keeps its exit slide, but the moment the exit
 * starts it leaves every query and interaction surface at once: aria-hidden
 * for role queries, inert for focus and pointers, and its data attributes
 * drop off for attribute locators, so a remove followed quickly by a re-add
 * never shows two chips while the first one slides out, and an audit never
 * finds focusable content inside an aria-hidden subtree.
 *
 * Animations only run once the async domMax chunk is ready (featuresReady):
 * on a cold chunk the chip swaps instantly with no exit prop at all, because
 * an exit animation that cannot run strands the ghost in the DOM after its
 * final frame (ADR-116: a cold chunk degrades to a plain swap). Presence is
 * read with useIsPresent for the same reason: the subscribing usePresence
 * registers with AnimatePresence and, never calling safeToRemove, strands
 * the ghost after its exit slide finishes. popLayout measures the shell, so
 * the ref forwards to the motion.div.
 */
const ChannelChip = forwardRef<
    HTMLDivElement,
    {
        readonly chipMotion: ReturnType<typeof channelChipMotion>
        readonly featuresReady: boolean
        readonly active: boolean
        readonly channel: Channel
        readonly label: string
        /** Another channel wears the same mark, so the name always shows. */
        readonly named: boolean
        readonly disabled: boolean
        readonly removeDisabled: boolean | undefined
        readonly onActivate: () => void
        readonly onRemove: () => void
    }
>(function ChannelChip(
    {
        chipMotion,
        featuresReady,
        active,
        channel,
        label,
        named,
        disabled,
        removeDisabled,
        onActivate,
        onRemove,
    },
    ref
) {
    const isPresent = useIsPresent()
    return (
        <motion.div
            ref={ref}
            layout
            data-channel-selected={isPresent ? 'true' : undefined}
            aria-hidden={isPresent ? undefined : true}
            inert={!isPresent}
            initial={featuresReady ? chipMotion.initial : false}
            animate={chipMotion.animate}
            exit={featuresReady ? chipMotion.exit : undefined}
            transition={chipMotion.transition}
            className={cn(
                'publication-channel-chip flex h-9 min-w-0 max-w-64 items-center overflow-hidden rounded-full',
                active
                    ? 'bg-primary/12 text-primary ring-2 ring-primary/70'
                    : 'bg-surface-control shadow-control'
            )}>
            <Button
                type="button"
                variant="ghost"
                className="h-9 min-w-0 shrink justify-start gap-2 rounded-full rounded-e-none border-0 ps-1.5 pe-1 text-sm hover:bg-transparent"
                aria-pressed={active}
                data-channel-selected-button={isPresent ? 'true' : undefined}
                data-channel-id={channel.id}
                disabled={disabled}
                onClick={onActivate}>
                <ChannelAvatar channel={channel} size="sm" className="rounded-full" />
                {/* A phone spells out the channel being written for; the others keep their mark. */}
                <span
                    className={cn('min-w-0 truncate', !active && !named && 'max-page-sm:sr-only')}
                    dir="auto">
                    {label}
                </span>
            </Button>
            <IconButton
                type="button"
                variant="ghost"
                size="icon-sm"
                className={cn(
                    // P3: a full control inside the chip, not a mark on its corner: 32 px of
                    // target for the pointer and the thumb.
                    'me-1 size-8 shrink-0 rounded-full text-muted-foreground hover:bg-foreground/8 hover:text-foreground',
                    // On touch and narrow screens only the active chip offers removal.
                    !active && 'max-page-sm:hidden [@media(pointer:coarse)]:hidden'
                )}
                label={m.publication_new_remove_channel({ channel: label })}
                disabled={removeDisabled}
                onClick={onRemove}>
                <CloseIcon aria-hidden="true" className="size-3.5" />
            </IconButton>
        </motion.div>
    )
})

/** Two accounts on one platform wear the same mark: only the name tells them apart. */
function sharesMark(channel: Channel, channels: readonly Channel[]) {
    return (
        !channel.imageUrl &&
        channels.some(other => other.id !== channel.id && other.profileId === channel.profileId)
    )
}

/** A channel this post does not go to yet: its mark, one press away. */
function AvailableChannel({
    channel,
    disabled,
    label,
    named,
    onAdd,
}: {
    readonly channel: Channel
    readonly disabled: boolean
    readonly label: string
    readonly named: boolean
    readonly onAdd: () => void
}) {
    const shared = {
        type: 'button',
        variant: 'ghost',
        disabled,
        'data-channel-available': 'true',
        'data-channel-id': channel.id,
        onClick: onAdd,
    } as const
    const avatar = (
        <ChannelAvatar
            channel={channel}
            size="xs"
            className="size-6 rounded-full opacity-60 grayscale transition-[opacity,filter] group-hover/channel:opacity-100 group-hover/channel:grayscale-0 group-focus-visible/channel:opacity-100 group-focus-visible/channel:grayscale-0"
        />
    )
    const name = m.publication_new_add_channel_named({ channel: label })
    return named ? (
        <Button
            {...shared}
            aria-label={name}
            className="group/channel h-9 max-w-56 gap-1.5 rounded-full bg-surface-inset/60 ps-1.5 pe-3 text-xs text-muted-foreground hover:bg-surface-control-hover hover:text-foreground">
            {avatar}
            <span className="min-w-0 truncate" dir="auto">
                {label}
            </span>
        </Button>
    ) : (
        <IconButton
            {...shared}
            label={name}
            className="group/channel size-9 rounded-full bg-surface-inset/60 hover:bg-surface-control-hover">
            {avatar}
        </IconButton>
    )
}

export function PublicationChannelTabs({
    createChannel,
    activeTabId,
    channels,
    channelSets,
    defaultScheduledAt,
    disabled,
    readOnly = false,
    lockedTargetIds,
    onChange,
    onActiveTabChange,
    onRemoveTarget,
    projectId,
    soleTargetId,
    targets,
    timeZone,
}: PublicationChannelTabsProps) {
    useLanguage()
    const identityPeers = useChannelIdentityPeers()
    function channelLabel(channel: Channel) {
        const variant = channelVariant(channel.id, identityPeers)
        return variant === undefined ? channel.name : `${channel.name} (${variant})`
    }
    const railRef = useRef<HTMLDivElement>(null)
    const pendingFocus = useRef<{ channelId: string; selected: boolean } | null>(null)
    function addChannel(channelId: string) {
        const channel = channels.find(item => item.id === channelId)
        if (channel === undefined) return
        if (targets.some(target => target.channelId === channelId)) return
        // Somebody chose to publish by hand where Postdot could have sent the post: the next
        // channel follows that choice instead of its own default.
        const keptByHand = targets.some(
            target =>
                target.deliveryMode === 'manual' &&
                channels.find(item => item.id === target.channelId)?.defaultDeliveryMode ===
                    'automatic'
        )
        const nextTarget = {
            ...createPublicationTarget(channel, timeZone),
            ...(keptByHand ? { deliveryMode: 'manual' as const } : {}),
            scheduledAt: defaultScheduledAt,
        }
        pendingFocus.current = { channelId, selected: true }
        onChange(current => [...current.filter(target => target.channelId !== ''), nextTarget])
    }

    /** One click on a set adds every channel it still selects; the person can then adjust. */
    function applySet(set: ComposerChannelSet) {
        for (const channelId of set.activeChannelIds) addChannel(channelId)
    }

    function removeChannel(target: PublicationTargetDraft) {
        pendingFocus.current = { channelId: target.channelId, selected: false }
        onRemoveTarget(target.id)
    }

    const selectedTargets = targets.filter(target => target.channelId !== '')
    const availableChannels = channels.filter(
        channel => !selectedTargets.some(target => target.channelId === channel.id)
    )

    // M6: a chip that appears since the last commit enters from the right
    // edge. The delay is assigned once per target and cached, so a re-render
    // while the enter animation runs cannot change it; a bulk set fans its
    // chips out in order, a single add keeps delay 0.
    const { reduce } = useMotionPrefs()
    // M6: until the async domMax chunk arrives the chips swap instantly (no
    // enter, no exit prop), so a cold load can never strand an exit ghost.
    const featuresReady = useMotionFeaturesReady()
    const seenTargetIdsRef = useRef<ReadonlySet<string> | null>(null)
    const enterDelayRef = useRef<Map<string, number>>(new Map())
    {
        const seen = seenTargetIdsRef.current
        if (seen !== null) {
            let index = 0
            for (const target of selectedTargets) {
                if (!seen.has(target.id) && !enterDelayRef.current.has(target.id)) {
                    enterDelayRef.current.set(target.id, channelChipEnterDelay(index++, reduce))
                }
            }
        }
    }
    useEffect(() => {
        seenTargetIdsRef.current = new Set(selectedTargets.map(target => target.id))
    })

    useEffect(() => {
        const nextFocus = pendingFocus.current
        if (nextFocus === null) return
        const selector = nextFocus.selected
            ? '[data-channel-selected-button]'
            : '[data-channel-available]'
        const button = Array.from(
            railRef.current?.querySelectorAll<HTMLButtonElement>(selector) ?? []
        ).find(element => element.dataset.channelId === nextFocus.channelId)
        if (button === undefined) return
        button.focus()
        pendingFocus.current = null
    }, [targets])

    if (channels.length === 0) {
        return (
            <div
                data-publication-channel-selection="true"
                className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                <span className="text-sm text-muted-foreground">
                    {m.publication_new_add_channel()}
                </span>
                {createChannel ?? (
                    <Link
                        className="text-sm font-medium text-primary underline-offset-4 hover:underline"
                        params={{ projectId }}
                        to="/dashboard/projects/$projectId/channels">
                        {m.publication_new_manage_channels()}
                    </Link>
                )}
            </div>
        )
    }

    return (
        <MotionLazy>
            {/* P1 to P3: labelled chips. The pressed chip is what the editor edits; "All channels"
                edits the text every channel shares. Channels not yet chosen follow, then
                channel creation closes the list. */}
            <div
                ref={railRef}
                data-publication-channel-selection="true"
                className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 py-1">
                <div
                    className="relative flex min-w-0 flex-wrap items-center gap-2"
                    role="group"
                    aria-label={m.publication_new_editing_scope()}>
                    {soleTargetId === undefined ? (
                        <Button
                            type="button"
                            variant="ghost"
                            className={cn(
                                'h-9 shrink-0 gap-2 rounded-full px-3 text-sm',
                                activeTabId === publicationSharedTabId
                                    ? 'bg-primary/12 text-primary ring-2 ring-primary/70 hover:bg-primary/16'
                                    : 'bg-surface-control text-foreground shadow-control hover:bg-surface-control-hover'
                            )}
                            aria-pressed={activeTabId === publicationSharedTabId}
                            disabled={disabled}
                            onClick={() => onActiveTabChange(publicationSharedTabId)}>
                            <LayersMinimalisticIcon aria-hidden="true" className="size-4" />
                            {m.publication_new_common_tab()}
                        </Button>
                    ) : null}
                    <AnimatePresence initial={false} mode="popLayout">
                        {selectedTargets.map(target => {
                            const channel = channels.find(item => item.id === target.channelId)
                            if (channel === undefined) return null
                            const active = activeTabId === target.id || soleTargetId === target.id
                            const label = channelLabel(channel)
                            const chipMotion = channelChipMotion(
                                reduce,
                                enterDelayRef.current.get(target.id) ?? 0
                            )
                            return (
                                <ChannelChip
                                    key={target.id}
                                    chipMotion={chipMotion}
                                    featuresReady={featuresReady}
                                    active={active}
                                    channel={channel}
                                    label={label}
                                    named={sharesMark(channel, channels)}
                                    disabled={disabled}
                                    removeDisabled={
                                        disabled || readOnly || lockedTargetIds?.has(target.id)
                                    }
                                    onActivate={() => {
                                        if (soleTargetId !== target.id) onActiveTabChange(target.id)
                                    }}
                                    onRemove={() => removeChannel(target)}
                                />
                            )
                        })}
                    </AnimatePresence>
                </div>
                {availableChannels.length > 0 ||
                createChannel !== undefined ||
                (channelSets !== undefined && channelSets.length > 0) ? (
                    <div
                        className="flex min-w-0 flex-wrap items-center gap-2"
                        role="group"
                        aria-label={m.publication_new_destinations()}>
                        {channelSets?.map(set => (
                            <div key={set.id} className="min-w-0 shrink-0">
                                <Button
                                    type="button"
                                    variant="ghost"
                                    disabled={
                                        disabled || readOnly || set.activeChannelIds.length === 0
                                    }
                                    data-channel-set={set.id}
                                    aria-label={m.channel_set_apply({ name: set.name })}
                                    onClick={() => applySet(set)}
                                    className="h-8 max-w-56 gap-1.5 rounded-full border border-dashed border-border ps-2.5 pe-2.5 text-xs text-muted-foreground hover:border-solid hover:bg-surface-control-hover hover:text-foreground">
                                    <LayersMinimalisticIcon
                                        aria-hidden="true"
                                        className="size-3.5 shrink-0"
                                    />
                                    <span className="min-w-0 truncate" dir="auto">
                                        {set.name}
                                    </span>
                                </Button>
                            </div>
                        ))}
                        {availableChannels.map(channel => (
                            <AvailableChannel
                                key={channel.id}
                                channel={channel}
                                disabled={disabled || readOnly}
                                label={channelLabel(channel)}
                                named={sharesMark(channel, channels)}
                                onAdd={() => addChannel(channel.id)}
                            />
                        ))}
                        {createChannel}
                    </div>
                ) : null}
            </div>
        </MotionLazy>
    )
}

export interface PublicationChannelSettingsProps {
    readonly activeTargetId: string
    /** The post goes to one channel: its settings are the post's, with nothing to override. */
    readonly soleChannel?: boolean
    readonly channels: readonly ChannelListItem[]
    readonly connections: readonly PublisherConnection[]
    readonly customizedTargetIds: ReadonlySet<string>
    readonly defaultDeliveryMode: DeliveryMode
    /** No channel here publishes itself: the time is when Postdot reminds the person. */
    readonly defaultPublishesByHand: boolean
    readonly defaultScheduledAt: string
    readonly disabled: boolean
    readonly onDefaultDeliveryModeChange: (deliveryMode: DeliveryMode) => void
    readonly onDefaultScheduledAtChange: (scheduledAt: string) => void
    readonly onChange: Dispatch<SetStateAction<PublicationTargetDraft[]>>
    readonly onTargetCustomizationChange: (targetId: string, customized: boolean) => void
    readonly projectId: string
    readonly targets: readonly PublicationTargetDraft[]
    readonly timeZone: string
}

export function PublicationChannelSettings({
    activeTargetId,
    soleChannel = false,
    channels,
    connections,
    customizedTargetIds,
    defaultDeliveryMode,
    defaultPublishesByHand,
    defaultScheduledAt,
    disabled,
    onDefaultDeliveryModeChange,
    onDefaultScheduledAtChange,
    onChange,
    onTargetCustomizationChange,
    projectId,
    targets,
    timeZone,
}: PublicationChannelSettingsProps) {
    const { locale } = useLanguage()
    const activeTarget = targets.find(target => target.id === activeTargetId)
    const activeChannel = channels.find(channel => channel.id === activeTarget?.channelId)
    const activeConnection = connections.find(
        connection => connection.channelId === activeTarget?.channelId
    )
    const activeStatus =
        activeTarget === undefined || activeChannel === undefined
            ? null
            : resolveConnectionStatus(activeChannel, activeConnection, activeTarget.deliveryMode)
    const automaticConnectionNeedsSetup =
        activeChannel !== undefined &&
        supportsAutomaticDelivery(activeChannel) &&
        activeConnection?.state !== 'active'
    const [deliveryDetailsOpen, setDeliveryDetailsOpen] = useState(automaticConnectionNeedsSetup)

    useEffect(() => {
        setDeliveryDetailsOpen(automaticConnectionNeedsSetup)
    }, [activeTarget?.id, automaticConnectionNeedsSetup])
    const automaticDeliveryAllowedForDefaults = targets.every(target =>
        supportsAutomaticDelivery(channels.find(channel => channel.id === target.channelId))
    )
    const automaticDeliveryAllowedForActiveTarget = supportsAutomaticDelivery(activeChannel)
    // ADR-103 §6: the picker never accepts a time that already passed. Days in the past are
    // disabled; a past clock time today is named at the field (QA1A-18).
    const defaultSchedulePast = isPastSchedule(defaultScheduledAt, timeZone)
    const defaultScheduleDescriptionIds = [
        defaultPublishesByHand ? 'publication-default-schedule-hint' : null,
        defaultSchedulePast ? 'publication-default-schedule-error' : null,
    ].filter((id): id is string => id !== null)
    const activeTargetSchedulePast =
        activeTarget !== undefined && isPastSchedule(activeTarget.scheduledAt, timeZone)
    // "Next free slot" is the first schedule choice when the selected channels
    // define posting times (0.8 candidate 1). The lookup answers hasSlots so
    // the choice stays hidden for channels without slots.
    const freeSlotChannelIds = composerChannelIds(targets)
    const freeSlotQuery = useQuery({
        queryKey: composerSlotQueryKey(projectId, freeSlotChannelIds),
        queryFn: () => api.findFreeChannelSlots(projectId, freeSlotChannelIds),
        enabled: freeSlotChannelIds.length > 0,
    })
    const freeSlotAt = freeSlotQuery.data?.slots[0]?.at
    // The best-time hint reads each selected channel's own engagement history.
    // Exactly one channel selected: its hint, or the honest "not enough data"
    // line. Several selected: every channel is asked whether it has a hint;
    // when at least one does, a single muted line says to pick one channel,
    // and when none does nothing shows (RC-080 pass 2). A hint naming one
    // channel's best hour on a post going to several would mislead.
    const bestTimeQueries = useQueries({
        queries: freeSlotChannelIds.map(channelId => ({
            queryKey: composerBestTimeQueryKey(projectId, channelId),
            queryFn: () => api.getChannelBestTime(projectId, channelId),
            enabled: !disabled,
            retry: 1,
            staleTime: 60 * 60 * 1000,
        })),
    })
    const singleBestTime = freeSlotChannelIds.length === 1 ? bestTimeQueries[0]?.data : undefined
    const severalChannelsHaveHint =
        freeSlotChannelIds.length > 1 && bestTimeQueries.some(query => query.data?.status === 'ok')
    // A jump with no word is what made this look broken (QA 0.8.0 P2): the line
    // below names the channel whose posting time the slot is and the weekday it
    // falls on, read from the same cadence the calendar draws its slots with.
    const slotChannels = channels.filter(channel => freeSlotChannelIds.includes(channel.id))
    const slotCadenceQueries = useQueries({
        queries: slotChannels.map(channel => ({
            queryKey: composerCadenceQueryKey(projectId, channel.id),
            queryFn: () => api.getChannelCadence(projectId, channel.id),
            enabled: !disabled && freeSlotAt !== undefined,
            retry: 1,
            staleTime: Number.POSITIVE_INFINITY,
        })),
    })
    const [freeSlotReason, setFreeSlotReason] = useState<string | null>(null)
    // The line describes the slot the field holds, so it goes the moment the
    // field holds another time.
    useEffect(() => {
        if (freeSlotAt === undefined) {
            setFreeSlotReason(null)
            return
        }
        if (defaultScheduledAt !== toDateTimeLocal(freeSlotAt, timeZone)) setFreeSlotReason(null)
    }, [defaultScheduledAt, freeSlotAt, timeZone])

    function chooseFreeSlot() {
        if (freeSlotAt === undefined) return
        onDefaultScheduledAtChange(toDateTimeLocal(freeSlotAt, timeZone))
        const owners = freeSlotOwners({
            at: freeSlotAt,
            channels: slotChannels.flatMap((channel, index) => {
                const rules = slotCadenceQueries[index]?.data?.rules
                if (rules === null || rules === undefined) return []
                return [
                    {
                        channelId: channel.id,
                        name: channel.name,
                        slots: rules.slots,
                        timeZone: rules.timeZone,
                    },
                ]
            }),
        })
        const lead = owners[0]
        setFreeSlotReason(
            lead === undefined
                ? null
                : m.calendar_drag_slot_hint({
                      channel: owners.map(owner => owner.name).join(', '),
                      time: formatInstant(freeSlotAt, {
                          locale,
                          timeZone: lead.timeZone,
                          parts: 'time',
                          weekday: true,
                      }),
                  })
        )
    }

    function updateTarget(id: string, patch: Partial<PublicationTargetDraft>) {
        onChange(currentTargets =>
            currentTargets.map(target => (target.id === id ? { ...target, ...patch } : target))
        )
    }

    return (
        <div data-publication-settings="true" className="min-w-0">
            <section data-publication-shared-settings="true">
                <div className="grid gap-3 page-sm:grid-cols-2">
                    {automaticDeliveryAllowedForDefaults ? (
                        <TargetField
                            htmlFor="publication-default-delivery"
                            label={m.publication_new_default_delivery()}>
                            <Select
                                items={{
                                    manual: m.publication_new_manual_publication(),
                                    automatic: m.publication_new_automatic_publication(),
                                }}
                                value={defaultDeliveryMode}
                                onValueChange={value =>
                                    onDefaultDeliveryModeChange(value as DeliveryMode)
                                }
                                disabled={disabled}>
                                <SelectTrigger id="publication-default-delivery">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent align="start">
                                    <SelectItem value="manual">
                                        {m.publication_new_manual_publication()}
                                    </SelectItem>
                                    <SelectItem value="automatic">
                                        {m.publication_new_automatic_publication()}
                                    </SelectItem>
                                </SelectContent>
                            </Select>
                        </TargetField>
                    ) : (
                        // P7: no channel here can be delivered automatically, so publishing by
                        // hand is stated rather than offered as the only choice of a menu.
                        <TargetFieldValue
                            id="publication-default-delivery"
                            label={m.publication_new_default_delivery()}
                            value={m.publication_new_manual_publication()}
                        />
                    )}
                    <TargetField
                        htmlFor="publication-default-schedule"
                        label={
                            defaultPublishesByHand
                                ? m.composer_manual_schedule_label()
                                : m.publication_new_default_schedule()
                        }>
                        {freeSlotQuery.data?.hasSlots === true ? (
                            freeSlotAt !== undefined ? (
                                <div className="mb-2 flex flex-col items-start gap-1">
                                    <Button
                                        type="button"
                                        variant="outline"
                                        size="xs"
                                        disabled={disabled}
                                        onClick={chooseFreeSlot}>
                                        {m.composer_next_free_slot_button()}
                                    </Button>
                                    {freeSlotReason === null ? null : (
                                        // One quiet line saying whose slot the field
                                        // took and which weekday it lands on (P2).
                                        <p
                                            className="text-xs text-muted-foreground"
                                            data-free-slot-reason="true">
                                            {freeSlotReason}
                                        </p>
                                    )}
                                </div>
                            ) : (
                                <p className="mb-2 text-xs text-muted-foreground">
                                    {m.composer_no_free_slot_hint()}
                                </p>
                            )
                        ) : null}
                        <DateTimePicker
                            id="publication-default-schedule"
                            ariaDescribedBy={defaultScheduleDescriptionIds.join(' ') || undefined}
                            ariaInvalid={defaultSchedulePast}
                            value={defaultScheduledAt}
                            disabled={disabled}
                            onChange={onDefaultScheduledAtChange}
                            clearLabel={m.common_clear()}
                            dateLabel={m.date_time_picker_date()}
                            locale={locale}
                            placeholder={m.date_time_picker_placeholder()}
                            timeLabel={m.date_time_picker_time()}
                            timeZone={timeZone}
                        />
                        {singleBestTime !== undefined && singleBestTime.status === 'ok' ? (
                            <p
                                className="mt-1 text-xs text-muted-foreground"
                                data-best-time-hint="true">
                                <span>{m.composer_best_time_label()}</span>{' '}
                                {(() => {
                                    const slots = singleBestTime.slots.flatMap(slot => {
                                        const instant = nextBestTimeInstant(
                                            Date.now(),
                                            { weekday: slot.weekday, hour: slot.hour },
                                            singleBestTime.timeZone
                                        )
                                        if (instant === null) return []
                                        const label = formatInstant(instant, {
                                            locale,
                                            timeZone: singleBestTime.timeZone,
                                            parts: 'time',
                                            weekday: true,
                                        })
                                        return [{ instant, label }]
                                    })
                                    // The locale's own list shape: "a, b et c", "a، وb".
                                    const parts = new Intl.ListFormat(locale, {
                                        type: 'conjunction',
                                    }).formatToParts(slots.map(slot => slot.label))
                                    let element = 0
                                    return parts.map((part, index) => {
                                        if (part.type === 'literal') {
                                            return (
                                                <span key={`literal-${index}`}>{part.value}</span>
                                            )
                                        }
                                        const slot = slots[element++]!
                                        return (
                                            <button
                                                key={`slot-${index}`}
                                                type="button"
                                                className="underline underline-offset-2 hover:text-foreground"
                                                disabled={disabled}
                                                aria-label={m.composer_best_time_set_label({
                                                    time: slot.label,
                                                })}
                                                onClick={() =>
                                                    onDefaultScheduledAtChange(
                                                        toDateTimeLocal(slot.instant, timeZone)
                                                    )
                                                }>
                                                {slot.label}
                                            </button>
                                        )
                                    })
                                })()}{' '}
                                <span>
                                    (
                                    {m.composer_best_time_note({
                                        count: singleBestTime.sampleSize,
                                    })}
                                    )
                                </span>
                            </p>
                        ) : null}
                        {singleBestTime !== undefined &&
                        singleBestTime.status === 'insufficient' ? (
                            <p
                                className="mt-1 text-xs text-muted-foreground"
                                data-best-time-hint="true">
                                {m.composer_best_time_empty()}
                            </p>
                        ) : null}
                        {severalChannelsHaveHint ? (
                            <p
                                className="mt-1 text-xs text-muted-foreground"
                                data-best-time-hint="true">
                                {m.composer_best_time_pick_hint()}
                            </p>
                        ) : null}
                        {defaultPublishesByHand ? (
                            <p
                                id="publication-default-schedule-hint"
                                className="text-xs text-muted-foreground">
                                {m.composer_manual_schedule_hint({
                                    timezone: projectZoneName(timeZone, locale),
                                })}
                            </p>
                        ) : null}
                        {defaultSchedulePast ? (
                            <p
                                id="publication-default-schedule-error"
                                role="alert"
                                className="text-xs text-destructive-foreground">
                                {m.composer_schedule_past()}
                            </p>
                        ) : null}
                    </TargetField>
                </div>
            </section>

            {automaticConnectionNeedsSetup ? (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-state-attention/10 px-3 py-2.5 text-xs">
                    <span className="text-state-attention">
                        {m.publication_new_automatic_connection_required()}
                    </span>
                    <Link
                        className="shrink-0 font-medium text-foreground underline-offset-4 hover:underline"
                        params={{ projectId }}
                        to="/dashboard/projects/$projectId/channels">
                        {m.publication_new_manage_connection()}
                    </Link>
                </div>
            ) : null}

            {activeChannel !== undefined && activeTarget !== undefined && !soleChannel ? (
                <Disclosure
                    data-publication-active-channel-settings="true"
                    className="mt-3 rounded-lg bg-surface-raised/70 p-3"
                    open={deliveryDetailsOpen}
                    onToggle={event => setDeliveryDetailsOpen(event.currentTarget.open)}
                    summary={<>{m.publication_new_customize_delivery()}</>}
                    summaryClassName="cursor-pointer text-xs font-medium text-muted-foreground">
                    <div className="flex min-w-0 items-center justify-between gap-3">
                        <div className="flex min-w-0 items-center gap-3">
                            <ChannelAvatar channel={activeChannel} size="md" />
                            <div className="min-w-0">
                                <p className="truncate text-sm font-medium" dir="auto">
                                    {activeChannel.name}
                                </p>
                                {activeStatus ? (
                                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                                        <span className={activeStatus.className}>
                                            {activeStatus.label}
                                        </span>
                                        {activeStatus.requiresConnection &&
                                        !automaticConnectionNeedsSetup ? (
                                            <Link
                                                className="text-primary underline-offset-4 hover:underline"
                                                params={{ projectId }}
                                                to="/dashboard/projects/$projectId/channels">
                                                {m.publication_new_manage_connection()}
                                            </Link>
                                        ) : null}
                                    </div>
                                ) : null}
                            </div>
                        </div>
                    </div>

                    {customizedTargetIds.has(activeTarget.id) ? (
                        <div className="mt-3 grid gap-3 page-sm:grid-cols-2">
                            {automaticDeliveryAllowedForActiveTarget ? (
                                <TargetField
                                    htmlFor={`publication-target-${activeTarget.id}-delivery`}
                                    label={m.publication_new_delivery_mode()}>
                                    <Select
                                        items={{
                                            manual: m.publication_new_manual_publication(),
                                            automatic: m.publication_new_automatic_publication(),
                                        }}
                                        value={activeTarget.deliveryMode}
                                        onValueChange={value =>
                                            updateTarget(activeTarget.id, {
                                                deliveryMode: value as DeliveryMode,
                                            })
                                        }
                                        disabled={disabled}>
                                        <SelectTrigger
                                            id={`publication-target-${activeTarget.id}-delivery`}>
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent align="start">
                                            <SelectItem value="manual">
                                                {m.publication_new_manual_publication()}
                                            </SelectItem>
                                            <SelectItem value="automatic">
                                                {m.publication_new_automatic_publication()}
                                            </SelectItem>
                                        </SelectContent>
                                    </Select>
                                </TargetField>
                            ) : (
                                <TargetFieldValue
                                    id={`publication-target-${activeTarget.id}-delivery`}
                                    label={m.publication_new_delivery_mode()}
                                    value={m.publication_new_manual_publication()}
                                />
                            )}
                            <TargetField
                                htmlFor={`publication-target-${activeTarget.id}-schedule`}
                                label={m.publication_new_scheduled_for()}>
                                <DateTimePicker
                                    id={`publication-target-${activeTarget.id}-schedule`}
                                    ariaDescribedBy={
                                        activeTargetSchedulePast
                                            ? `publication-target-${activeTarget.id}-schedule-error`
                                            : undefined
                                    }
                                    ariaInvalid={activeTargetSchedulePast}
                                    required
                                    value={activeTarget.scheduledAt}
                                    disabled={disabled}
                                    onChange={scheduledAt =>
                                        updateTarget(activeTarget.id, { scheduledAt })
                                    }
                                    clearLabel={m.common_clear()}
                                    dateLabel={m.date_time_picker_date()}
                                    locale={locale}
                                    placeholder={m.date_time_picker_placeholder()}
                                    timeLabel={m.date_time_picker_time()}
                                    timeZone={timeZone}
                                />
                                {activeTargetSchedulePast ? (
                                    <p
                                        id={`publication-target-${activeTarget.id}-schedule-error`}
                                        role="alert"
                                        className="text-xs text-destructive-foreground">
                                        {m.composer_schedule_past()}
                                    </p>
                                ) : null}
                            </TargetField>
                            <div className="page-sm:col-span-2 flex justify-end">
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="xs"
                                    disabled={disabled}
                                    onClick={() =>
                                        onTargetCustomizationChange(activeTarget.id, false)
                                    }>
                                    {m.publication_new_use_defaults()}
                                </Button>
                            </div>
                        </div>
                    ) : (
                        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                            <span className="text-muted-foreground">
                                {m.publication_new_uses_defaults()}
                            </span>
                            <Button
                                type="button"
                                variant="ghost"
                                size="xs"
                                disabled={disabled}
                                onClick={() => onTargetCustomizationChange(activeTarget.id, true)}>
                                {m.publication_new_customize_delivery()}
                            </Button>
                        </div>
                    )}
                </Disclosure>
            ) : null}
        </div>
    )
}

function resolveConnectionStatus(
    channel: ChannelListItem | undefined,
    connection: PublisherConnection | undefined,
    deliveryMode: DeliveryMode
) {
    if (channel === undefined) return null
    if (channel.executionMode === 'manual') {
        return {
            className: 'text-state-queued',
            dotClassName: 'bg-state-queued',
            label: m.channel_manual(),
            requiresConnection: false,
        }
    }
    if (connection?.state === 'active') {
        return {
            className: 'text-state-published',
            dotClassName: 'bg-state-published',
            label: m.channel_connected(),
            requiresConnection: false,
        }
    }
    if (deliveryMode === 'manual') {
        return {
            className: 'text-muted-foreground',
            dotClassName: 'bg-muted-foreground',
            label: m.publication_new_manual_publication(),
            requiresConnection: false,
        }
    }
    if (connection?.state === 'reconnect_required' || connection?.state === 'revoked') {
        return {
            className: 'text-state-attention',
            dotClassName: 'bg-state-attention',
            label: m.publisher_reconnection_required(),
            requiresConnection: true,
        }
    }
    return {
        className: 'text-state-attention',
        dotClassName: 'bg-state-attention',
        label: m.channel_needs_connection(),
        requiresConnection: true,
    }
}

function supportsAutomaticDelivery(channel: ChannelListItem | undefined) {
    return channel !== undefined && channel.executionMode !== 'manual'
}

function TargetField({
    children,
    htmlFor,
    label,
}: {
    readonly children: ReactNode
    readonly htmlFor: string
    readonly label: string
}) {
    return (
        <UiField className="min-w-0 gap-1.5">
            <FieldLabel htmlFor={htmlFor} className="text-muted-foreground">
                {label}
            </FieldLabel>
            {children}
        </UiField>
    )
}

/** A value the person cannot choose between: stated like a field, never offered as a menu. */
function TargetFieldValue({
    id,
    label,
    value,
}: {
    readonly id: string
    readonly label: string
    readonly value: string
}) {
    return (
        <UiField className="min-w-0 gap-1.5">
            <FieldTitle className="text-muted-foreground">{label}</FieldTitle>
            <p id={id} className="flex h-10 min-w-0 items-center text-sm">
                {value}
            </p>
        </UiField>
    )
}

import { type ReactNode, useCallback, useState } from 'react'
import { Pressable, Text, View } from 'react-native'

import { findFreeSlot } from '../../lib/api'
import { civilOf, sameMinute, withPlan, type ChannelPlans } from '../../lib/channel-plans'
import { formatScheduleSummary } from '../../lib/compose-helpers'
import {
    civilFromTimestamp,
    formatScheduledDateTime,
    timestampFromCivil,
    type CivilDateTime,
} from '../../lib/dates'
import type { Delivery } from '../../lib/delivery'
import { listSeparator } from '../../lib/list-format'
import { queryKeys } from '../../lib/query-cache'
import { useApp } from '../../lib/state'
import { fontFor, RADIUS_SM } from '../../lib/theme'
import { useCachedQuery } from '../../lib/use-query'
import { SolarIcon } from '../Icon'
import { GroupedSection } from '../primitives/GroupedSection'
import type { MenuItem } from '../primitives/menu-types'
import { MenuRow } from '../primitives/MenuRow'
import { DateTimePickerFields, MutedText } from '../ui'

function timestampFrom(civil: CivilDateTime, timeZone: string): number | null {
    const at = timestampFromCivil(civil, timeZone)
    return typeof at === 'number' ? at : null
}

/** The next posting time the channels all have free, read while the choice is on screen. */
export function useFreeSlot(channelIds: readonly string[], enabled = true) {
    const { client, projectId } = useApp()
    const ids = channelIds.join(',')
    const load = useCallback(
        async (signal: AbortSignal) =>
            client === null || projectId === null || ids === ''
                ? null
                : findFreeSlot(client, projectId, ids.split(','), signal),
        [client, projectId, ids]
    )
    const query = useCachedQuery(
        !enabled || projectId === null || ids === ''
            ? null
            : queryKeys.freeSlot(projectId, channelIds),
        load
    )
    return query.data ?? null
}

/**
 * Drops the post into the next posting time of its channels. The time is on the button, so
 * nothing moves without the person having read where to. Silent for channels without slots.
 */
export function FreeSlotButton({
    channelIds,
    chosen,
    onPick,
    disabled = false,
}: {
    readonly channelIds: readonly string[]
    /** The time set so far, to say when it is this one. */
    readonly chosen: CivilDateTime
    readonly onPick: (instant: number) => void
    readonly disabled?: boolean
}) {
    const { say, theme, locale, projectTimeZone } = useApp()
    const slot = useFreeSlot(channelIds)
    if (slot === null || !slot.hasSlots) return null
    if (slot.at === null) return <MutedText>{say('composer_no_free_slot_hint')}</MutedText>
    const at = slot.at
    const time = formatScheduledDateTime(locale, at, projectTimeZone, projectTimeZone)
    const taken = sameMinute(at, timestampFrom(chosen, projectTimeZone))
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${say('composer_next_free_slot_button')}: ${time}`}
            accessibilityState={{ disabled, selected: taken }}
            disabled={disabled}
            onPress={() => onPick(at)}
            style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: 10,
                minHeight: 48,
                paddingHorizontal: 12,
                paddingVertical: 8,
                borderRadius: RADIUS_SM,
                borderCurve: 'continuous',
                backgroundColor: theme.recessed,
                opacity: disabled ? 0.45 : pressed ? 0.7 : 1,
            })}>
            <SolarIcon name={taken ? 'check' : 'calendar'} color={theme.ink} size={20} />
            <Text
                style={{
                    flex: 1,
                    color: theme.ink,
                    fontFamily: fontFor(500, locale),
                    fontSize: 14,
                }}>
                {say('composer_next_free_slot_button')}
            </Text>
            <Text
                style={{
                    color: theme.muted,
                    fontFamily: fontFor(400, locale),
                    fontSize: 14,
                    fontVariant: ['tabular-nums'],
                }}>
                {time}
            </Text>
        </Pressable>
    )
}

interface PlannedChannel {
    readonly id: string
    readonly name: string
    readonly icon: ReactNode
    /** Postdot can publish on it by itself, so who publishes is a choice. */
    readonly automatic: boolean
}

/** One row per channel: when it goes out and who sends it, changed from a menu on the row. */
export function ChannelPlanRows({
    channels,
    plans,
    shared,
    delivery,
    onChange,
    disabled = false,
}: {
    readonly channels: readonly PlannedChannel[]
    readonly plans: ChannelPlans
    readonly shared: CivilDateTime
    /** How the post is published where a channel says nothing. */
    readonly delivery: Delivery
    readonly onChange: (plans: ChannelPlans) => void
    readonly disabled?: boolean
}) {
    const { say, t, locale, projectTimeZone } = useApp()
    const [opened, setOpened] = useState<string | null>(null)

    return (
        <GroupedSection>
            {channels.map(channel => {
                const plan = plans[channel.id]
                const civil = civilOf(plans, channel.id, shared)
                const own = plan?.civil !== undefined
                const chosenDelivery = plan?.delivery ?? delivery
                const sender =
                    channel.automatic && chosenDelivery === 'automatic'
                        ? say('publication_new_automatic_publication')
                        : say('publication_new_manual_publication')
                // The time is said only where it is not the one above.
                const detail = [
                    ...(!own
                        ? []
                        : civil === null
                          ? [t('state_draft')]
                          : [
                                formatScheduleSummary(
                                    locale,
                                    civil,
                                    projectTimeZone,
                                    projectTimeZone
                                ),
                            ]),
                    ...(civil === null ? [] : [sender]),
                ].join(listSeparator(locale))
                const when: MenuItem[] = [
                    {
                        id: 'shared',
                        label: say('publication_new_use_defaults'),
                        selected: plan === undefined,
                        onPress: () => {
                            setOpened(null)
                            onChange(
                                withPlan(plans, channel.id, {
                                    civil: undefined,
                                    delivery: undefined,
                                })
                            )
                        },
                    },
                    {
                        id: 'own',
                        label: say('publication_new_customize_delivery'),
                        selected: own && civil !== null,
                        onPress: () => {
                            onChange(withPlan(plans, channel.id, { civil: civil ?? shared }))
                            setOpened(channel.id)
                        },
                    },
                ]
                const who: MenuItem[] = (['automatic', 'manual'] as const).map(value => ({
                    id: value,
                    label:
                        value === 'automatic'
                            ? say('publication_new_automatic_publication')
                            : say('publication_new_manual_publication'),
                    selected: chosenDelivery === value,
                    onPress: () =>
                        onChange(
                            withPlan(plans, channel.id, {
                                delivery: value === delivery ? undefined : value,
                            })
                        ),
                }))
                return (
                    <View key={channel.id}>
                        <MenuRow
                            label={channel.name}
                            detail={detail}
                            icon={channel.icon}
                            disabled={disabled}
                            groups={channel.automatic ? [when, who] : [when]}
                        />
                        {opened === channel.id && own && civil !== null ? (
                            <View style={{ gap: 8, paddingHorizontal: 12, paddingBottom: 12 }}>
                                <FreeSlotButton
                                    channelIds={[channel.id]}
                                    chosen={civil}
                                    disabled={disabled}
                                    onPick={instant =>
                                        onChange(
                                            withPlan(plans, channel.id, {
                                                civil: civilFromTimestamp(instant, projectTimeZone),
                                            })
                                        )
                                    }
                                />
                                <DateTimePickerFields
                                    civil={civil}
                                    disabled={disabled}
                                    onChange={next =>
                                        onChange(withPlan(plans, channel.id, { civil: next }))
                                    }
                                />
                            </View>
                        ) : null}
                    </View>
                )
            })}
        </GroupedSection>
    )
}

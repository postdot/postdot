import {
    namedVersions,
    type BlockPlace,
    type PostVersion,
    type PostVersionChannel,
    type PostVersions,
} from '@postdot/core'
import { useRouter } from 'expo-router'
import { useState, type ReactNode } from 'react'
import { Pressable, Text, View } from 'react-native'

import { channelImageSource, CadenceConflictError, listChannels } from '../../lib/api'
import { askBefore } from '../../lib/ask'
import { formatScheduledDateTime } from '../../lib/dates'
import { changePostVersions, placePostVersions, readPostVersions } from '../../lib/post-versions'
import { queryKeys } from '../../lib/query-cache'
import { useApp } from '../../lib/state'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor, RADIUS } from '../../lib/theme'
import { useCachedQuery } from '../../lib/use-query'
import { ChannelAvatar } from '../brand/ChannelAvatar'
import { ProviderLogo } from '../brand/ProviderLogo'
import { SolarIcon } from '../Icon'
import { ActionButton } from '../primitives/ActionButton'
import { Quiet } from './BotPickers'
import { actionKey, actionRow } from './BotProposal'
import { LibraryPictures } from './LibraryPictures'
import { useLive } from './use-live'

const textOf = (version: PostVersion, channelId: string) => version.texts[channelId] ?? ''

function useVersions(projectId: string, id: string, moved: unknown) {
    const live = useLive<PostVersions>(
        queryKeys.postVersions(projectId, id),
        connection => readPostVersions(connection, projectId, id),
        moved
    )
    const { say, t } = useApp()
    const set =
        live.value &&
        namedVersions(live.value, {
            without: say('method_without_label'),
            with: say('method_with_label'),
        })
    const plan = async (confirmation?: string): Promise<void> => {
        await live.change(async connection => {
            try {
                return await changePostVersions(connection, set!, 'plan', {
                    times: Object.fromEntries(
                        set!.channels.map(channel => [channel.id, channel.scheduledAt])
                    ),
                    ...(confirmation === undefined ? {} : { confirmation }),
                })
            } catch (caught) {
                if (!(caught instanceof CadenceConflictError)) throw caught
                askBefore(
                    {
                        title: t('cadence_title'),
                        detail: [
                            ...new Set(
                                caught.warnings.map(({ rule }) =>
                                    t(
                                        rule === 'daily_max'
                                            ? 'cadence_daily_max'
                                            : 'cadence_weekly_max'
                                    )
                                )
                            ),
                        ].join('. '),
                        yes: say('dot_card_schedule_button'),
                        no: t('common_cancel'),
                        destructive: false,
                    },
                    () => void plan(caught.confirmation)
                )
                return set!
            }
        })
    }
    return {
        ...live,
        value: set,
        /** Moves a channel-less set onto the given channels, as a press of the card asks. */
        place: (channelIds: readonly string[]) =>
            void live.change(connection => placePostVersions(connection, set!, channelIds)),
        plan: () => void plan(),
        take: (position: number) =>
            void live.change(connection =>
                changePostVersions(connection, set!, 'take', { versions: [position + 1] })
            ),
        leave: () => void live.change(connection => changePostVersions(connection, set!, 'leave')),
    }
}

function Words({ text, lines }: { readonly text: string; readonly lines?: number | undefined }) {
    const { theme, locale } = useApp()
    const shown = lines === undefined ? text : text.replace(/\s*\n\s*/gu, ' ')
    return (
        <Text
            selectable={lines === undefined}
            {...(lines === undefined ? {} : { numberOfLines: lines })}
            style={{
                color: theme.ink,
                fontFamily: fontFor(400, locale),
                fontSize: 15,
                lineHeight: 23,
                ...contentTextStyle(shown),
            }}>
            {shown}
        </Text>
    )
}

function Channel({
    channel,
    timeZone,
}: {
    readonly channel: PostVersionChannel
    readonly timeZone: string
}) {
    const { theme, locale } = useApp()
    const words = {
        color: theme.muted,
        fontFamily: fontFor(400, locale),
        fontSize: 13,
        lineHeight: 19,
    }
    return (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            <Mark channel={channel} />
            <Text
                numberOfLines={1}
                style={{ ...words, flexShrink: 1, ...contentTextStyle(channel.name) }}>
                {channel.name}
            </Text>
            <View style={{ flexGrow: 1 }} />
            <Text style={words}>
                {formatScheduledDateTime(locale, channel.scheduledAt, timeZone)}
            </Text>
        </View>
    )
}

function Mark({ channel }: { readonly channel: PostVersionChannel }) {
    const { theme, connection } = useApp()
    return channel.imageUrl !== null && connection !== null ? (
        <ChannelAvatar
            name={channel.name}
            size={20}
            imageSource={channelImageSource(
                channel.imageUrl,
                connection.serverUrl,
                connection.credentials
            )}
            backgroundColor={theme.recessed}
            foregroundColor={theme.ink}
        />
    ) : (
        <ProviderLogo profileId={channel.profileId} size={16} color={theme.ink} />
    )
}

function Name({
    number,
    name,
    on = false,
}: {
    readonly number: number
    readonly name: string
    /** On the filled row of the taken one. */
    readonly on?: boolean
}) {
    const { theme, locale } = useApp()
    const words = { fontSize: 15, lineHeight: 21 }
    return (
        <>
            <Text
                style={{
                    ...words,
                    color: on ? theme.actionInk : theme.muted,
                    fontFamily: fontFor(400, locale),
                }}>
                {number}
            </Text>
            <Text
                numberOfLines={1}
                style={{
                    ...words,
                    flexShrink: 1,
                    color: on ? theme.actionInk : theme.ink,
                    fontFamily: fontFor(500, locale),
                    ...contentTextStyle(name),
                }}>
                {name}
            </Text>
        </>
    )
}

const Chevron = ({ open }: { readonly open: boolean }) => {
    const { theme } = useApp()
    return (
        <View style={{ transform: [{ rotate: open ? '180deg' : '0deg' }] }}>
            <SolarIcon name="chevronDown" color={theme.muted} size={18} />
        </View>
    )
}

/** The versions one after the other: their openings side by side, one read whole at a time. */
function Choice({
    set,
    pending,
    onTake,
}: {
    readonly set: PostVersions
    readonly pending: boolean
    readonly onTake: (position: number) => void
}) {
    const { say, theme, locale } = useApp()
    const [channelId, setChannelId] = useState(set.channels[0]?.id ?? '')
    const [opened, setOpened] = useState<number | null>(null)
    const channel = set.channels.find(item => item.id === channelId) ?? set.channels[0]
    const activeChannelId = channel?.id ?? ''
    const many = set.versions.length
    const lines = many <= 2 ? 6 : many === 3 ? 4 : 3
    return (
        <View style={{ gap: 8 }}>
            <LibraryPictures projectId={set.projectId} ids={set.media} />
            {set.channels.length < 2 || channel === undefined ? null : (
                <View
                    accessibilityRole="tablist"
                    style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
                    {set.channels.map(item => {
                        const chosen = item.id === channel.id
                        return (
                            <Pressable
                                key={item.id}
                                accessibilityRole="tab"
                                accessibilityState={{ selected: chosen }}
                                onPress={() => setChannelId(item.id)}
                                style={{
                                    flexDirection: 'row',
                                    alignItems: 'center',
                                    gap: 7,
                                    minHeight: 44,
                                    paddingHorizontal: 12,
                                    borderRadius: RADIUS,
                                    backgroundColor: chosen ? theme.selected : 'transparent',
                                }}>
                                <Mark channel={item} />
                                <Text
                                    style={{
                                        color: chosen ? theme.ink : theme.muted,
                                        fontFamily: fontFor(500, locale),
                                        fontSize: 14,
                                    }}>
                                    {item.name}
                                </Text>
                            </Pressable>
                        )
                    })}
                </View>
            )}
            {set.versions.map((version, index) => {
                const text = textOf(version, activeChannelId)
                // One that fits is shown whole, with its button beside its name.
                const short = text.length <= lines * 42 && text.split('\n').length <= lines
                const open = short || opened === index
                const box = {
                    gap: 8,
                    padding: 14,
                    borderRadius: RADIUS,
                    borderCurve: 'continuous',
                    backgroundColor: theme.surface,
                } as const
                const title: ReactNode = (
                    <View
                        style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 8,
                            minHeight: 24,
                        }}>
                        <Name number={index + 1} name={version.name} />
                        <View style={{ flexGrow: 1 }} />
                        {short ? (
                            <ActionButton
                                variant="secondary"
                                fontSize={14}
                                label={say('versions_take_button')}
                                accessibilityLabel={`${say('versions_take_button')}: ${version.name}`}
                                disabled={pending}
                                onPress={() => onTake(index)}
                            />
                        ) : (
                            <Chevron open={open} />
                        )}
                    </View>
                )
                if (short)
                    return (
                        <View key={index} style={box}>
                            {title}
                            <Words text={text} />
                        </View>
                    )
                return (
                    <View key={index} style={box}>
                        <Pressable
                            accessibilityRole="button"
                            accessibilityState={{ expanded: open }}
                            accessibilityLabel={`${index + 1}, ${version.name}. ${text}`}
                            onPress={() => setOpened(open ? null : index)}
                            style={{ gap: 8 }}>
                            {title}
                            <Words text={text} lines={open ? undefined : lines} />
                        </Pressable>
                        {open ? (
                            <ActionButton
                                label={say('versions_take_this_button')}
                                disabled={pending}
                                onPress={() => onTake(index)}
                            />
                        ) : null}
                    </View>
                )
            })}
            {channel === undefined ? null : <Channel channel={channel} timeZone={set.timeZone} />}
        </View>
    )
}

/** The versions in one line, opened again to read them or to change one's mind. */
function Others({
    set,
    label,
    pending,
    onTake,
}: {
    readonly set: PostVersions
    readonly label: string
    readonly pending: boolean
    readonly onTake: (position: number) => void
}) {
    const { say, theme, locale } = useApp()
    const [open, setOpen] = useState(false)
    const [opened, setOpened] = useState<number | null>(null)
    return (
        <View style={{ gap: 6 }}>
            <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: open }}
                onPress={() => setOpen(!open)}
                style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    alignSelf: 'flex-start',
                    gap: 6,
                    minHeight: 44,
                    paddingHorizontal: 4,
                }}>
                <Text
                    numberOfLines={2}
                    style={{
                        flexShrink: 1,
                        color: theme.muted,
                        fontFamily: fontFor(400, locale),
                        fontSize: 14,
                        lineHeight: 20,
                    }}>
                    {label}
                </Text>
                <Chevron open={open} />
            </Pressable>
            {open ? (
                <View
                    style={{
                        padding: 4,
                        borderRadius: RADIUS,
                        borderCurve: 'continuous',
                        backgroundColor: theme.surface,
                    }}>
                    {set.versions.map((version, index) => {
                        const taken = index === set.chosen
                        const shown = opened === index
                        const texts =
                            set.channels.length === 0
                                ? [...new Set(Object.values(version.texts))]
                                : [
                                      ...new Set(
                                          set.channels.map(channel => textOf(version, channel.id))
                                      ),
                                  ]
                        return (
                            <View key={index}>
                                <Pressable
                                    accessibilityRole="button"
                                    accessibilityState={{ expanded: shown, selected: taken }}
                                    onPress={() => setOpened(shown ? null : index)}
                                    style={{
                                        flexDirection: 'row',
                                        alignItems: 'center',
                                        gap: 8,
                                        minHeight: 48,
                                        paddingHorizontal: 10,
                                        borderRadius: RADIUS,
                                        backgroundColor: taken ? theme.action : 'transparent',
                                    }}>
                                    <Name number={index + 1} name={version.name} on={taken} />
                                    {taken || shown ? (
                                        <View style={{ flexGrow: 1 }} />
                                    ) : (
                                        <Text
                                            numberOfLines={1}
                                            style={{
                                                flex: 1,
                                                color: theme.muted,
                                                fontFamily: fontFor(400, locale),
                                                fontSize: 13,
                                                ...contentTextStyle(texts[0] ?? ''),
                                            }}>
                                            {(texts[0] ?? '').replace(/\s+/gu, ' ')}
                                        </Text>
                                    )}
                                    {taken ? (
                                        <Text
                                            style={{
                                                color: theme.actionInk,
                                                fontFamily: fontFor(400, locale),
                                                fontSize: 13,
                                            }}>
                                            {say('versions_taken_label')}
                                        </Text>
                                    ) : (
                                        <Chevron open={shown} />
                                    )}
                                </Pressable>
                                {shown ? (
                                    <View
                                        style={{
                                            gap: 12,
                                            paddingHorizontal: 10,
                                            paddingTop: 6,
                                            paddingBottom: 12,
                                        }}>
                                        {texts.map(text => (
                                            <Words key={text} text={text} />
                                        ))}
                                        {taken || set.state === 'published' ? null : (
                                            <ActionButton
                                                label={
                                                    set.chosen === null
                                                        ? say('versions_take_this_button')
                                                        : say('versions_take_instead_button')
                                                }
                                                disabled={pending}
                                                onPress={() => {
                                                    setOpened(null)
                                                    onTake(index)
                                                }}
                                            />
                                        )}
                                    </View>
                                ) : null}
                            </View>
                        )
                    })}
                </View>
            ) : null}
        </View>
    )
}

/** The taken version: the post as each channel receives it, and what to do with it. */
function Taken({
    set,
    pending,
    activeChannelIds,
    onPlace,
    onPlan,
    onLeave,
}: {
    readonly set: PostVersions
    readonly pending: boolean
    /** The project's active channels, while its list is known; undefined until it is. */
    readonly activeChannelIds: readonly string[] | undefined
    /** Places the taken text on the active channels, as the schedule press asks. */
    readonly onPlace: () => void
    readonly onPlan: () => void
    readonly onLeave: () => void
}) {
    const { say, theme, openPublication, projectId, setProjectId } = useApp()
    const router = useRouter()
    const version = set.versions[set.chosen!]!
    const hasChannels = set.channels.length > 0
    const canPlace =
        set.state === 'taken' &&
        !hasChannels &&
        activeChannelIds !== undefined &&
        activeChannelIds.length > 0
    const groups = new Map<string, PostVersionChannel[]>()
    if (hasChannels) {
        for (const channel of set.channels) {
            const text = textOf(version, channel.id)
            groups.set(text, [...(groups.get(text) ?? []), channel])
        }
    } else {
        groups.set(textOf(version, '') || (Object.values(version.texts)[0] ?? ''), [])
    }
    const editable = set.channels.find(item => item.publicationId !== null)?.publicationId
    const waits = set.state === 'taken'
    return (
        <View style={{ gap: 10 }}>
            {[...groups].map(([text, channels], groupIndex) => (
                <View
                    key={channels[0]?.id ?? `draft-${groupIndex}`}
                    style={{
                        gap: 10,
                        padding: 14,
                        borderRadius: RADIUS,
                        borderCurve: 'continuous',
                        backgroundColor: theme.surface,
                    }}>
                    <Words text={text} />
                    <LibraryPictures projectId={set.projectId} ids={set.media} />
                    {channels.length > 0 ? (
                        <View style={{ gap: 6 }}>
                            {channels.map(channel => (
                                <Channel
                                    key={channel.id}
                                    channel={channel}
                                    timeZone={set.timeZone}
                                />
                            ))}
                        </View>
                    ) : null}
                </View>
            ))}
            <Quiet>
                {waits
                    ? hasChannels || canPlace
                        ? say('dot_card_unplanned_label')
                        : say('versions_no_channel_label')
                    : set.state === 'planned'
                      ? say('publication_state_queued')
                      : say('publication_state_published')}
            </Quiet>
            {set.state === 'published' ? null : (
                <View style={actionRow}>
                    {canPlace ? (
                        <ActionButton
                            label={say('dot_card_schedule_button')}
                            disabled={pending}
                            style={actionKey}
                            onPress={onPlace}
                        />
                    ) : waits && !hasChannels ? (
                        <ActionButton
                            label={say('channel_add')}
                            style={actionKey}
                            onPress={() => {
                                void (async () => {
                                    // The channels of the post's project, not of the open one.
                                    if (set.projectId !== projectId)
                                        await setProjectId(set.projectId)
                                    router.push('/channels')
                                })()
                            }}
                        />
                    ) : null}
                    {waits && hasChannels ? (
                        <ActionButton
                            label={say('dot_card_schedule_button')}
                            disabled={pending}
                            style={actionKey}
                            onPress={onPlan}
                        />
                    ) : null}
                    {editable == null ? null : (
                        <ActionButton
                            variant="secondary"
                            label={say('common_edit')}
                            style={actionKey}
                            onPress={() => openPublication(set.projectId, editable)}
                        />
                    )}
                    {waits ? (
                        <ActionButton
                            variant="secondary"
                            label={say('assistant_decline')}
                            disabled={pending}
                            style={actionKey}
                            onPress={onLeave}
                        />
                    ) : null}
                </View>
            )}
        </View>
    )
}

/** Versions of one post, for one choice; then the post, with the others within reach. */
export function PostVersionsBlock({
    projectId,
    versionsId,
    place,
}: {
    readonly projectId: string
    readonly versionsId: string
    readonly place: BlockPlace
}) {
    const { say, t, theme, locale, client } = useApp()
    const live = useVersions(projectId, versionsId, place.moved)
    const set = live.value
    // Taken while the project had no channel: the press that follows places it on
    // the project's active channels. Showing the card never writes.
    const channelsQuery = useCachedQuery(
        client === null ? null : queryKeys.channels(projectId),
        async () => listChannels(client!, projectId)
    )
    const activeChannelIds = channelsQuery.data
        ?.filter(channel => channel.state === 'active')
        .map(channel => channel.id)
    if (live.missing) return <Quiet>{say('versions_missing_message')}</Quiet>
    if (set === undefined) return <Quiet>{t('common_loading')}</Quiet>
    const taken = set.chosen !== null
    const count = set.versions.length
    // The post they ended with is further down, or they answered with words.
    const quiet = place.again || (!taken && (place.followed || set.state === 'left'))
    const others =
        taken && !place.again
            ? set.edited
                ? say('activity_post_edited_message')
                : say('versions_others_label', {
                      name: set.versions[set.chosen]!.name,
                      count: count - 1,
                  })
            : set.state === 'left'
              ? say('versions_none_label', { count })
              : say('versions_count_label', { count })
    const line = <Others set={set} label={others} pending={live.pending} onTake={live.take} />
    return (
        <View style={{ gap: 6 }}>
            {quiet || (set.state === 'published' && !taken) ? (
                line
            ) : taken ? (
                <>
                    <Taken
                        set={set}
                        pending={live.pending}
                        activeChannelIds={activeChannelIds}
                        onPlace={() => {
                            if (activeChannelIds !== undefined) live.place(activeChannelIds)
                        }}
                        onPlan={live.plan}
                        onLeave={live.leave}
                    />
                    {count > 1 ? line : null}
                </>
            ) : (
                <Choice set={set} pending={live.pending} onTake={live.take} />
            )}
            {live.failed === null ? null : (
                <Text
                    accessibilityRole="alert"
                    accessibilityLiveRegion="polite"
                    style={{
                        color: theme.danger,
                        fontFamily: fontFor(400, locale),
                        fontSize: 14,
                        lineHeight: 20,
                    }}>
                    {live.failed === 'versions_changed' || live.failed === 'versions_published'
                        ? say('versions_changed_message')
                        : say('dot_save_failed_label')}
                </Text>
            )}
        </View>
    )
}

/** Three short answers to "what is wrong?", once none of the versions suits. */
export function VersionsLeftAnswers({
    projectId,
    versionsId,
    moved,
    disabled,
    onAnswer,
}: {
    readonly projectId: string
    readonly versionsId: string
    readonly moved: unknown
    readonly disabled: boolean
    readonly onAnswer: (text: string) => void
}) {
    const { say } = useApp()
    const { value } = useVersions(projectId, versionsId, moved)
    if (value?.state !== 'left') return null
    return (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {[
                say('versions_tone_button'),
                say('versions_content_button'),
                say('versions_length_button'),
            ].map(text => (
                <ActionButton
                    key={text}
                    variant="secondary"
                    label={text}
                    disabled={disabled}
                    onPress={() => onAnswer(text)}
                />
            ))}
        </View>
    )
}

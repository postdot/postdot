import { useState } from 'react'
import { RefreshControl } from 'react-native'

import { SolarIcon } from '../components/Icon'
import { AlertChannelSheet } from '../components/notifications/AlertChannelSheet'
import { InAppBlock, ProjectAlertsBlock } from '../components/notifications/InAppBlocks'
import { Page } from '../components/PageState'
import { BottomSheet } from '../components/primitives/BottomSheet'
import { GroupedSection } from '../components/primitives/GroupedSection'
import type { MenuItem } from '../components/primitives/menu-types'
import { MenuRow } from '../components/primitives/MenuRow'
import { PageScroll } from '../components/primitives/PageScroll'
import { SettingsRow } from '../components/primitives/SettingsRow'
import { SwitchRow } from '../components/primitives/SwitchRow'
import { Block } from '../components/project/Block'
import { showToast } from '../components/Toast'
import { MutedText } from '../components/ui'
import { sendEmailVerification } from '../lib/account'
import { isAuthenticationError } from '../lib/api'
import { askBefore } from '../lib/ask'
import { deviceTimeZone } from '../lib/date-time'
import { formatDateTime, formatHour, formatWeekday } from '../lib/dates'
import { formatList } from '../lib/list-format'
import {
    alertRefusal,
    channelKinds,
    channelPlace,
    emailChannelId,
    isEnabled,
    mobilePushChannelId,
    personalEvents,
    previewDigest,
    readPersonalSettings,
    readyChannels,
    removeAlertChannel,
    setDigestSchedule,
    setPreference,
    testAlertChannel,
    withPreference,
    type DigestSchedule,
    type PersonalChannel,
    type PersonalEventKind,
    type PersonalSettings,
} from '../lib/notifications'
import { loadNativePushBridge } from '../lib/push-native'
import { queryCache, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { useCachedQuery } from '../lib/use-query'

/** The days as Studio lists them: the week begins on Monday. */
const WEEK = [1, 2, 3, 4, 5, 6, 0]
const HOURS = Array.from({ length: 24 }, (_, hour) => hour)

/** Which events reach the person, by which channels, and when the weekly digest comes. */
export function NotificationSettingsScreen({ onClose }: { readonly onClose: () => void }) {
    const { say, t, theme, locale, client, connection, projectId, expireSession } = useApp()
    const [busy, setBusy] = useState(false)
    const [settingUp, setSettingUp] = useState<PersonalChannel | null>(null)
    const [pickingHour, setPickingHour] = useState(false)
    const query = useCachedQuery(client === null ? null : queryKeys.userNotifications(), () =>
        readPersonalSettings(client!)
    )
    const again = () => queryCache.invalidate(queryKeys.userNotifications())

    async function run(work: () => Promise<void>, rollback?: () => void) {
        if (client === null || busy) return
        setBusy(true)
        try {
            await work()
        } catch (caught) {
            // An optimistic change that did not land goes back at once: the
            // re-read behind a failure keeps what is on screen, wrongly on.
            rollback?.()
            if (isAuthenticationError(caught)) void expireSession()
            else showToast(say(alertRefusal(caught)))
        } finally {
            setBusy(false)
            again()
        }
    }

    const toggle = (
        settings: PersonalSettings,
        eventKind: PersonalEventKind,
        channel: string,
        enabled: boolean
    ) => {
        if (busy) return
        query.mutate({
            ...settings,
            preferences: withPreference(settings.preferences, eventKind, channel, enabled),
        })
        void run(
            async () => {
                // The first digest is planned for the clock of the person, not for the server's.
                if (eventKind === 'weekly_digest' && enabled && settings.digest?.chosen === false)
                    await setDigestSchedule(client!, {
                        ...settings.digest.schedule,
                        timeZone: deviceTimeZone(),
                    })
                await setPreference(client!, { eventKind, channel, enabled })
            },
            () => query.mutate(settings)
        )
    }
    const schedule = (next: DigestSchedule) =>
        void run(async () => {
            await setDigestSchedule(client!, next)
            showToast(say('personal_notifications_digest_saved'))
        })
    const nameOf = ({ channel }: PersonalChannel) => {
        const kind = channelKinds[channel]
        return kind === undefined ? channel : say(kind.label)
    }

    const channelRow = (settings: PersonalSettings, channel: PersonalChannel) => {
        const { email, digest } = settings
        const kind = channelKinds[channel.channel]
        const isEmail = channel.channel === emailChannelId
        const place = isEmail
            ? (email.address ?? '')
            : channel.channel === mobilePushChannelId
              ? say('personal_notifications_mobile_summary')
              : channelPlace(channel.channel, channel.configuration)
        const works = channel.configured && (!isEmail || (email.available && email.verified))
        const icon = (
            <SolarIcon
                name={isEmail ? 'inbox' : channel.channel === mobilePushChannelId ? 'bell' : 'plug'}
                color={theme.muted}
                size={20}
            />
        )
        if (!works && !isEmail)
            return (
                <SettingsRow
                    key={channel.channel}
                    icon={icon}
                    label={nameOf(channel)}
                    value={say('personal_notifications_set_up_button')}
                    disabled={busy || kind === undefined || kind.fields.length === 0}
                    onPress={() => setSettingUp(channel)}
                />
            )
        const where = isEmail || kind?.fields.length !== 0 ? place : ''
        const tries: MenuItem[] = [
            {
                id: 'test',
                icon: 'share',
                label: say('personal_notifications_send_test'),
                onPress: () =>
                    void run(async () => {
                        await testAlertChannel(client!, channel.channel)
                        showToast(
                            say('personal_notifications_test_proven_message', {
                                where: where || nameOf(channel),
                            })
                        )
                    }),
            },
            ...(digest === undefined
                ? []
                : [
                      {
                          id: 'preview',
                          icon: 'layers' as const,
                          label: say('personal_notifications_send_preview'),
                          onPress: () =>
                              void run(async () => {
                                  const project = await previewDigest(
                                      client!,
                                      channel.channel,
                                      projectId
                                  )
                                  showToast(
                                      say('personal_notifications_preview_sent', {
                                          where: where || nameOf(channel),
                                          project,
                                      })
                                  )
                              }),
                      },
                  ]),
        ]
        const address = email.address
        const verify: MenuItem[] =
            isEmail && email.available && !email.verified && address !== null
                ? [
                      {
                          id: 'verify',
                          icon: 'share',
                          label: say('notification_email_send_verification'),
                          onPress: () =>
                              void run(async () => {
                                  await sendEmailVerification(connection!, address)
                                  showToast(say('notification_email_verification_requested'))
                              }),
                      },
                  ]
                : []
        const failed =
            channel.lastDeliveryState === 'failed' || channel.lastDeliveryState === 'ambiguous'
        return (
            <MenuRow
                key={channel.channel}
                actions
                icon={icon}
                label={nameOf(channel)}
                detail={
                    isEmail && !email.available
                        ? say('personal_notifications_email_unavailable')
                        : isEmail && !email.verified
                          ? say('personal_notifications_email_unverified')
                          : failed
                            ? say('personal_notifications_delivery_failed')
                            : place
                }
                disabled={busy}
                groups={
                    !works
                        ? [verify]
                        : kind === undefined || kind.fields.length === 0
                          ? [tries]
                          : [
                                [
                                    {
                                        id: 'edit',
                                        icon: 'pen',
                                        label: say('common_edit'),
                                        onPress: () => setSettingUp(channel),
                                    },
                                    ...tries,
                                ],
                                [
                                    {
                                        id: 'remove',
                                        icon: 'trash',
                                        destructive: true,
                                        label: say('personal_notifications_remove'),
                                        onPress: () =>
                                            askBefore(
                                                {
                                                    title: say('personal_notifications_remove'),
                                                    detail: formatList(locale, [
                                                        nameOf(channel),
                                                        place,
                                                    ]),
                                                    yes: say('personal_notifications_remove'),
                                                    no: say('common_cancel'),
                                                },
                                                () =>
                                                    void run(() =>
                                                        removeAlertChannel(client!, channel.channel)
                                                    )
                                            ),
                                    },
                                ],
                            ]
                }
            />
        )
    }

    const settingUpKind = settingUp === null ? undefined : channelKinds[settingUp.channel]
    const digest = query.data?.digest
    return (
        <>
            <Page title={say('notifications_preferences')} onClose={onClose} query={query}>
                {settings => {
                    const ready = readyChannels(settings)
                    const digestWanted = ready.some(({ channel }) =>
                        isEnabled(settings.preferences, 'weekly_digest', channel)
                    )
                    const pushMissing =
                        loadNativePushBridge() === null ||
                        !settings.channels.some(({ channel }) => channel === mobilePushChannelId)
                    const channels = (
                        <GroupedSection title={say('personal_notifications_channels_title')}>
                            {settings.channels.map(channel => channelRow(settings, channel))}
                        </GroupedSection>
                    )
                    return (
                        <PageScroll
                            contentContainerStyle={{ padding: 12, paddingBottom: 48, gap: 24 }}
                            refreshControl={
                                <RefreshControl
                                    refreshing={query.isRefreshing}
                                    onRefresh={() => void query.refresh()}
                                    tintColor={theme.action}
                                />
                            }>
                            {ready.length === 0 ? (
                                <MutedText>{say('personal_notifications_events_empty')}</MutedText>
                            ) : (
                                <GroupedSection title={say('personal_notifications_events_title')}>
                                    {personalEvents.map(([kind, label]) => {
                                        const on = ready.filter(({ channel }) =>
                                            isEnabled(settings.preferences, kind, channel)
                                        )
                                        const only = ready[0]!
                                        return ready.length === 1 ? (
                                            <SwitchRow
                                                key={kind}
                                                label={say(label)}
                                                value={on.length > 0}
                                                disabled={busy}
                                                onChange={wanted =>
                                                    toggle(settings, kind, only.channel, wanted)
                                                }
                                            />
                                        ) : (
                                            <MenuRow
                                                key={kind}
                                                label={say(label)}
                                                disabled={busy}
                                                {...(on.length === 0
                                                    ? {}
                                                    : {
                                                          detail: formatList(
                                                              locale,
                                                              on.map(nameOf)
                                                          ),
                                                      })}
                                                groups={[
                                                    ready.map(one => ({
                                                        id: one.channel,
                                                        label: nameOf(one),
                                                        selected: on.includes(one),
                                                        onPress: () =>
                                                            toggle(
                                                                settings,
                                                                kind,
                                                                one.channel,
                                                                !on.includes(one)
                                                            ),
                                                    })),
                                                ]}
                                            />
                                        )
                                    })}
                                </GroupedSection>
                            )}
                            {digest === undefined || !digestWanted ? null : (
                                <Block
                                    note={[
                                        say('personal_notifications_digest_description'),
                                        say('personal_notifications_digest_next', {
                                            when: formatDateTime(
                                                locale,
                                                digest.nextRunAt,
                                                digest.schedule.timeZone
                                            ),
                                        }),
                                    ].join('\n')}>
                                    <GroupedSection
                                        title={say('personal_notifications_digest_title')}>
                                        <MenuRow
                                            label={say('personal_notifications_digest_day')}
                                            value={formatWeekday(locale, digest.schedule.weekday)}
                                            disabled={busy}
                                            groups={[
                                                WEEK.map(weekday => ({
                                                    id: String(weekday),
                                                    label: formatWeekday(locale, weekday),
                                                    selected: weekday === digest.schedule.weekday,
                                                    onPress: () =>
                                                        schedule({ ...digest.schedule, weekday }),
                                                })),
                                            ]}
                                        />
                                        <SettingsRow
                                            label={say('personal_notifications_digest_hour')}
                                            value={formatHour(locale, digest.schedule.hour)}
                                            disabled={busy}
                                            onPress={() => setPickingHour(true)}
                                        />
                                        <SettingsRow
                                            label={say('personal_notifications_digest_zone')}
                                            value={digest.schedule.timeZone.replaceAll('_', ' ')}
                                        />
                                    </GroupedSection>
                                </Block>
                            )}
                            {pushMissing ? (
                                <Block note={t('notifications_push_unavailable')}>{channels}</Block>
                            ) : (
                                channels
                            )}
                            <InAppBlock />
                            <ProjectAlertsBlock />
                        </PageScroll>
                    )
                }}
            </Page>
            {settingUp === null || settingUpKind === undefined ? null : (
                <AlertChannelSheet
                    channel={settingUp}
                    kind={settingUpKind}
                    onClose={() => setSettingUp(null)}
                    onSaved={again}
                />
            )}
            <BottomSheet
                visible={pickingHour && digest !== undefined}
                onClose={() => setPickingHour(false)}
                title={say('personal_notifications_digest_hour')}>
                {digest === undefined
                    ? null
                    : HOURS.map(hour => (
                          <SettingsRow
                              key={hour}
                              label={formatHour(locale, hour)}
                              selected={hour === digest.schedule.hour}
                              showChevron={false}
                              onPress={() => {
                                  setPickingHour(false)
                                  schedule({ ...digest.schedule, hour })
                              }}
                          />
                      ))}
            </BottomSheet>
        </>
    )
}

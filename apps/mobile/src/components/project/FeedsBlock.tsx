import { useRouter } from 'expo-router'
import { Text, View } from 'react-native'

import { askBefore, askName } from '../../lib/ask'
import { formatDateTime } from '../../lib/dates'
import {
    addFeed,
    changeFeed,
    feedAddress,
    feedFailure,
    feedName,
    feedRefusal,
    isFeedAddress,
    readFeeds,
    removeFeed,
    setFeedsEnabled,
    type Feed,
} from '../../lib/project-feeds'
import { queryKeys } from '../../lib/query-cache'
import { useApp } from '../../lib/state'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor } from '../../lib/theme'
import { useCachedQuery } from '../../lib/use-query'
import { SolarIcon } from '../Icon'
import { GroupedSection } from '../primitives/GroupedSection'
import { Menu } from '../primitives/Menu'
import type { MenuProps } from '../primitives/menu-types'
import { SettingsRow } from '../primitives/SettingsRow'
import { SwitchRow } from '../primitives/SwitchRow'
import { ErrorBanner, MutedText } from '../ui'
import { Block } from './Block'
import { useProjectChange } from './use-project-change'

/** The addresses that bring new items into the project as drafts. */
export function FeedsBlock() {
    const { say, t, theme, client, projectId } = useApp()
    const router = useRouter()
    const { busy, change } = useProjectChange(feedRefusal)
    const query = useCachedQuery(
        client === null || projectId === null ? null : queryKeys.projectFeeds(projectId),
        () => readFeeds(client!, projectId!)
    )
    if (client === null || projectId === null) return null
    if (query.data === undefined)
        return query.error === null ? null : (
            <ErrorBanner
                message={say(feedRefusal(query.error))}
                onRetry={() => void query.refresh()}
            />
        )
    const { feeds, enabled, installationEnabled, canManage } = query.data
    const no = say('common_cancel')

    const add = () =>
        askName(
            {
                title: say('feeds_url_label'),
                detail: say('feeds_url_hint'),
                value: '',
                placeholder: 'https://',
                keyboardType: 'url',
                maxLength: 2048,
                yes: say('feeds_add_button'),
                no,
                validate: typed =>
                    isFeedAddress(typed.trim()) ? null : say('feeds_invalid_url_message'),
            },
            url => void change(() => addFeed(client, projectId, url))
        )
    const rename = (feed: Feed) =>
        askName(
            {
                title: say('feeds_name_label'),
                detail: feedAddress(feed.url),
                value: feed.title ?? '',
                maxLength: 300,
                allowEmpty: true,
                yes: say('common_save'),
                no,
            },
            title =>
                void change(() =>
                    changeFeed(client, projectId, feed.id, { title: title === '' ? null : title })
                )
        )
    const menuOf = (feed: Feed): MenuProps['groups'] => [
        [
            {
                id: 'items',
                icon: 'layers',
                label: t('feeds_items_title'),
                onPress: () =>
                    router.push({
                        pathname: '/feed-items',
                        params: { feedId: feed.id, name: feedName(feed) },
                    }),
            },
        ],
        canManage
            ? [
                  {
                      id: 'edit',
                      icon: 'pen',
                      label: say('common_edit'),
                      onPress: () => rename(feed),
                  },
                  {
                      id: 'pause',
                      icon: feed.enabled ? 'clock' : 'restart',
                      label: feed.enabled ? say('feeds_pause_button') : say('feeds_resume_button'),
                      onPress: () =>
                          void change(() =>
                              changeFeed(client, projectId, feed.id, { enabled: !feed.enabled })
                          ),
                  },
              ]
            : [],
        canManage
            ? [
                  {
                      id: 'remove',
                      icon: 'trash',
                      destructive: true,
                      label: say('feeds_remove_button'),
                      onPress: () =>
                          askBefore(
                              {
                                  title: say('feeds_remove_title'),
                                  detail: [
                                      feedName(feed),
                                      say('feeds_remove_description'),
                                      say('feeds_remove_note'),
                                  ].join('\n\n'),
                                  yes: say('feeds_remove_button'),
                                  no,
                              },
                              () => void change(() => removeFeed(client, projectId, feed.id))
                          ),
                  },
              ]
            : [],
    ]

    return (
        <Block
            note={
                installationEnabled
                    ? feeds.length === 0
                        ? say('feeds_empty')
                        : say('feeds_description')
                    : say('feeds_installation_paused_notice')
            }>
            <GroupedSection title={say('feeds_title')}>
                <SwitchRow
                    label={say('feeds_enable_label')}
                    hint={say('feeds_enable_description')}
                    value={enabled}
                    disabled={busy || !canManage}
                    onChange={next => void change(() => setFeedsEnabled(client, projectId, next))}
                />
                {feeds.map(feed => (
                    <FeedRow key={feed.id} feed={feed} groups={menuOf(feed)} disabled={busy} />
                ))}
                {canManage ? (
                    <SettingsRow
                        icon={<SolarIcon name="plus" color={theme.muted} size={22} />}
                        label={say('feeds_add_button')}
                        showChevron={false}
                        disabled={busy}
                        onPress={add}
                    />
                ) : null}
            </GroupedSection>
        </Block>
    )
}

function FeedRow({
    feed,
    groups,
    disabled,
}: {
    readonly feed: Feed
    readonly groups: MenuProps['groups']
    readonly disabled: boolean
}) {
    const { say, theme, locale, projectTimeZone } = useApp()
    const name = feedName(feed)
    const address = feedAddress(feed.url)
    const failure = feed.lastError === null ? null : feedFailure(feed.lastError)
    const state = feed.enabled
        ? feed.nextPollAt === null
            ? say('feeds_not_checked_message')
            : say('feeds_next_check_message', {
                  when: formatDateTime(locale, feed.nextPollAt, projectTimeZone),
              })
        : say('feeds_paused_label')
    return (
        <Menu
            row
            label={`${name}, ${state}`}
            groups={groups}
            disabled={disabled}
            style={{
                flexDirection: 'row',
                gap: 12,
                paddingHorizontal: 16,
                paddingVertical: 12,
            }}>
            <View style={{ width: 24, alignItems: 'center', paddingTop: 1 }}>
                <SolarIcon name="rss" color={theme.muted} size={20} />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
                <Text
                    style={{
                        color: theme.ink,
                        fontFamily: fontFor(400, locale),
                        fontSize: 15,
                        lineHeight: 21,
                        ...contentTextStyle(name),
                    }}>
                    {name}
                </Text>
                {name === address ? null : (
                    <MutedText numberOfLines={1} style={contentTextStyle(address)}>
                        {address}
                    </MutedText>
                )}
                <MutedText style={feed.enabled ? {} : { color: theme.attention }}>
                    {state}
                </MutedText>
                {feed.lastError === null ? null : (
                    <MutedText style={{ color: theme.danger, lineHeight: 18 }}>
                        {say('feeds_last_check_failed_message', {
                            error: failure === null ? feed.lastError.trim() : say(...failure),
                        })}
                    </MutedText>
                )}
            </View>
        </Menu>
    )
}

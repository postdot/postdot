import { useState } from 'react'
import { Text, View } from 'react-native'

import { actedBy, groupActivity } from '../lib/activity'
import { formatScheduledDateTime } from '../lib/dates'
import { formatList } from '../lib/list-format'
import { listActivity } from '../lib/project-care'
import { queryKeys } from '../lib/query-cache'
import { dayKey } from '../lib/queue'
import { useApp } from '../lib/state'
import { fontFor } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'
import { SolarIcon } from './Icon'
import { SettingsRow } from './primitives/SettingsRow'
import { ErrorBanner, LoadingRow, MutedText } from './ui'

/** The history of the project is read back this far, by pages of sixty. */
const PAGES = 5

/** What was done to a post, by whom, the latest first. It is read when opened. */
export function PostHistory({ postId }: { readonly postId: string }) {
    const { say, t, theme, locale, client, projectId, projectTimeZone } = useApp()
    const [open, setOpen] = useState(false)
    const query = useCachedQuery(
        client === null || projectId === null || !open
            ? null
            : queryKeys.postHistory(projectId, postId),
        async () => {
            const found = []
            let cursor: string | undefined
            for (let page = 0; page < PAGES; page++) {
                const answer = await listActivity(
                    client!,
                    projectId!,
                    cursor === undefined ? {} : { cursor }
                )
                found.push(...answer.entries.filter(entry => entry.postId === postId))
                if (answer.nextCursor === null) break
                if (found.some(({ action }) => action === 'post.created')) break
                cursor = answer.nextCursor
            }
            return found
        }
    )
    const groups = groupActivity(query.data ?? [], at => dayKey(at, projectTimeZone))
    return (
        <View>
            <SettingsRow
                icon={<SolarIcon name="history" color={theme.muted} size={20} />}
                label={say('engagement_history')}
                showChevron={!open}
                onPress={() => setOpen(now => !now)}
            />
            {!open ? null : (
                <View style={{ paddingHorizontal: 16, paddingBottom: 14, gap: 14 }}>
                    {query.data === undefined ? (
                        query.error === null ? (
                            <LoadingRow label={t('common_loading')} />
                        ) : (
                            <ErrorBanner
                                message={t('api_request_failed')}
                                onRetry={() => void query.refresh()}
                            />
                        )
                    ) : groups.length === 0 ? (
                        <MutedText>{say('activity_feed_empty')}</MutedText>
                    ) : (
                        groups.map(group => (
                            <View key={group.id} style={{ gap: 2 }}>
                                {group.steps.map(({ name, channels }) => (
                                    <Text
                                        key={name}
                                        style={{
                                            color: theme.ink,
                                            fontFamily: fontFor(400, locale),
                                            fontSize: 14,
                                            lineHeight: 20,
                                        }}>
                                        {say(name, { count: '' })}
                                        {channels.length === 0 ? null : (
                                            <Text style={{ color: theme.muted }}>
                                                {`  ${formatList(locale, channels)}`}
                                            </Text>
                                        )}
                                    </Text>
                                ))}
                                <MutedText>
                                    {`${actedBy(say, group.actorName, group.via)}, ${formatScheduledDateTime(locale, group.createdAt, projectTimeZone)}`}
                                </MutedText>
                            </View>
                        ))
                    )}
                </View>
            )}
        </View>
    )
}

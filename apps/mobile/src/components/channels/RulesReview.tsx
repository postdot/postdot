import { Pressable, Text, View } from 'react-native'

import {
    publicationTitles,
    touchedPosts,
    type Impact,
    type RulesChange,
} from '../../lib/channel-rules'
import { queryKeys } from '../../lib/query-cache'
import { useApp } from '../../lib/state'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor } from '../../lib/theme'
import { useCachedQuery } from '../../lib/use-query'
import { GroupedSection } from '../primitives/GroupedSection'
import { MutedText } from '../ui'

/** What the new rules change, compared with those in use. */
export function RulesChanges({ changes }: { readonly changes: readonly RulesChange[] }) {
    const { say, theme, locale } = useApp()
    if (changes.length === 0) return null
    const side = (label: string, value: string, weight: 400 | 600) => (
        <View style={{ flex: 1, gap: 2 }}>
            <MutedText>{label}</MutedText>
            <Text
                style={{
                    color: theme.ink,
                    fontFamily: fontFor(weight, locale),
                    fontSize: 15,
                    ...contentTextStyle(value),
                }}>
                {value}
            </Text>
        </View>
    )
    return (
        <GroupedSection title={say('builder_changes')}>
            {changes.map(change => (
                <View
                    key={change.key}
                    style={{ gap: 8, paddingHorizontal: 16, paddingVertical: 12 }}>
                    <View style={{ gap: 2 }}>
                        <Text
                            style={{
                                color: theme.ink,
                                fontFamily: fontFor(500, locale),
                                fontSize: 15,
                                ...contentTextStyle(change.part),
                            }}>
                            {change.part}
                        </Text>
                        <MutedText>{change.rule}</MutedText>
                    </View>
                    <View style={{ flexDirection: 'row', gap: 16 }}>
                        {side(say('builder_before'), change.before, 400)}
                        {side(say('builder_after'), change.after, 600)}
                    </View>
                </View>
            ))}
        </GroupedSection>
    )
}

/** The posts that wait on this channel, those the new rules stop first. */
export function RulesImpact({
    channelId,
    impact,
}: {
    readonly channelId: string
    readonly impact: Impact
}) {
    const { say, theme, locale, client, projectId, openPublication } = useApp()
    const posts = touchedPosts(impact)
    const ids = posts.map(({ publicationId }) => publicationId).sort()
    const titles = useCachedQuery(
        client === null || projectId === null || ids.length === 0
            ? null
            : `${queryKeys.channelRules(projectId, channelId)}:titles:${ids.join(',')}`,
        () => publicationTitles(client!, projectId!, channelId, ids)
    )
    if (posts.length === 0) return <MutedText>{say('profile_impact_empty')}</MutedText>
    const state = (label: string, value: 'compatible' | 'review_required' | null) =>
        value === null ? null : (
            <Text
                style={{
                    color: value === 'review_required' ? theme.danger : theme.muted,
                    fontFamily: fontFor(400, locale),
                    fontSize: 13,
                }}>
                {`${label}: ${value === 'review_required' ? say('profile_impact_review') : say('editor_target_compatible')}`}
            </Text>
        )
    return (
        <GroupedSection title={say('profile_impact_title')}>
            {posts.map(post => {
                const title =
                    titles.data?.[post.publicationId] ??
                    (titles.data === undefined && titles.error === null
                        ? say('common_loading')
                        : say('profile_impact_publication'))
                return (
                    <Pressable
                        key={post.publicationId}
                        accessibilityRole="button"
                        onPress={() => {
                            if (projectId !== null) openPublication(projectId, post.publicationId)
                        }}
                        style={({ pressed }) => ({
                            gap: 3,
                            minHeight: 52,
                            justifyContent: 'center',
                            paddingHorizontal: 16,
                            paddingVertical: 10,
                            backgroundColor: pressed ? theme.recessed : 'transparent',
                        })}>
                        <Text
                            numberOfLines={2}
                            style={{
                                color: theme.ink,
                                fontFamily: fontFor(500, locale),
                                fontSize: 15,
                                ...contentTextStyle(title),
                            }}>
                            {title}
                        </Text>
                        {state(say('profile_impact_draft'), post.draft)}
                        {state(say('profile_impact_target'), post.target)}
                    </Pressable>
                )
            })}
        </GroupedSection>
    )
}

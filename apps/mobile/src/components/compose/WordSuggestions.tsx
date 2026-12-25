import type { PostdotClient } from '@postdot/client'
import { Image } from 'expo-image'
import { useEffect, useMemo, useState } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'

import { listServerEmoji, suggestAccounts } from '../../lib/api'
import { useApp } from '../../lib/state'
import { contentTextStyle } from '../../lib/text-direction'
import { circle, fontFor, RADIUS } from '../../lib/theme'
import {
    matchingEmojis,
    type ServerEmoji,
    type ServerEmojiSet,
    type SuggestedAccount,
    type WordQuery,
} from '../../lib/word-suggestions'

/** Long enough not to ask for every letter, short enough to feel immediate. */
const ASK_AFTER_MS = 250
const STRIP_EMOJIS = 24

/** A server's set is long and hardly changes: one read lasts as long as the app is open. */
const held = new WeakMap<PostdotClient, Map<string, Promise<ServerEmojiSet>>>()

function heldEmojis(client: PostdotClient, projectId: string, channelId: string) {
    const known = held.get(client) ?? new Map<string, Promise<ServerEmojiSet>>()
    held.set(client, known)
    const key = `${projectId}:${channelId}`
    const reading = known.get(key) ?? listServerEmoji(client, projectId, channelId)
    known.set(key, reading)
    reading.catch(() => known.delete(key))
    return reading
}

/** The emojis of the servers these channels publish to. A server that does not answer has none. */
export function useServerEmojis(channelIds: readonly string[]): readonly ServerEmojiSet[] {
    const { client, projectId } = useApp()
    const ids = channelIds.join(',')
    const [sets, setSets] = useState<ReadonlyMap<string, ServerEmojiSet>>(new Map())
    useEffect(() => {
        if (client === null || projectId === null || ids === '') return
        let live = true
        for (const id of ids.split(','))
            void heldEmojis(client, projectId, id)
                .then(set => {
                    if (live) setSets(current => new Map(current).set(id, set))
                })
                .catch(() => undefined)
        return () => {
            live = false
        }
    }, [client, projectId, ids])
    return useMemo(
        () =>
            ids.split(',').flatMap(id => {
                const set = sets.get(id)
                return set === undefined || set.emojis.length === 0 ? [] : [set]
            }),
        [ids, sets]
    )
}

function useAccounts(channelId: string | null, query: string | null) {
    const { client, projectId } = useApp()
    const [accounts, setAccounts] = useState<readonly SuggestedAccount[]>([])
    useEffect(() => {
        if (client === null || projectId === null || channelId === null || query === null) {
            setAccounts([])
            return
        }
        const controller = new AbortController()
        const timer = setTimeout(() => {
            suggestAccounts(client, projectId, channelId, query, controller.signal)
                .then(found => {
                    if (!controller.signal.aborted) setAccounts(found)
                })
                // Nothing to suggest is no reason to disturb who is writing.
                .catch(() => {
                    if (!controller.signal.aborted) setAccounts([])
                })
        }, ASK_AFTER_MS)
        return () => {
            clearTimeout(timer)
            controller.abort()
        }
    }, [client, projectId, channelId, query])
    return accounts
}

/**
 * Accounts and server emojis for the word being typed, over the keyboard like its own
 * suggestions. It takes no room while it has nothing to say.
 */
export function WordSuggestions({
    query,
    mentionChannelId,
    emojiSets,
    onChoose,
}: {
    readonly query: WordQuery | null
    /** The channel whose network knows the accounts. */
    readonly mentionChannelId: string | null
    readonly emojiSets: readonly ServerEmojiSet[]
    readonly onChoose: (chosen: string) => void
}) {
    const { say, theme, locale } = useApp()
    const accounts = useAccounts(mentionChannelId, query?.kind === 'account' ? query.query : null)
    const emojis =
        query?.kind === 'emoji' ? matchingEmojis(emojiSets, query.query, STRIP_EMOJIS) : []
    const shown = query?.kind === 'account' ? accounts : []
    if (shown.length === 0 && emojis.length === 0) return null
    const pill = {
        flexDirection: 'row' as const,
        alignItems: 'center' as const,
        gap: 8,
        minHeight: 44,
        maxWidth: 260,
        paddingHorizontal: 10,
        borderRadius: RADIUS,
        borderCurve: 'continuous' as const,
    }
    return (
        <ScrollView
            horizontal
            keyboardShouldPersistTaps="always"
            showsHorizontalScrollIndicator={false}
            accessibilityLabel={
                emojis.length > 0
                    ? say('publication_emoji_insert')
                    : say('publication_mention_suggestions_label')
            }
            style={{ flexGrow: 0, flexShrink: 0, backgroundColor: theme.surface }}
            contentContainerStyle={{ gap: 4, paddingHorizontal: 8, paddingVertical: 4 }}>
            {shown.map(account => (
                <Pressable
                    key={account.id}
                    accessibilityRole="button"
                    accessibilityLabel={`${account.displayName}, @${account.handle}`}
                    onPress={() => onChoose(account.handle)}
                    style={({ pressed }) => ({
                        ...pill,
                        backgroundColor: pressed ? theme.recessed : 'transparent',
                    })}>
                    <View
                        style={{
                            width: 32,
                            height: 32,
                            borderRadius: circle(32),
                            overflow: 'hidden',
                            alignItems: 'center',
                            justifyContent: 'center',
                            backgroundColor: theme.recessed,
                        }}>
                        {account.avatarUrl === null ? (
                            <Text
                                style={{
                                    color: theme.muted,
                                    fontFamily: fontFor(600, locale),
                                    fontSize: 13,
                                }}>
                                {(account.displayName || account.handle).slice(0, 1).toUpperCase()}
                            </Text>
                        ) : (
                            <Image
                                source={{ uri: account.avatarUrl }}
                                style={{ width: 32, height: 32 }}
                            />
                        )}
                    </View>
                    <View style={{ flexShrink: 1 }}>
                        <Text
                            numberOfLines={1}
                            style={{
                                color: theme.ink,
                                fontFamily: fontFor(500, locale),
                                fontSize: 14,
                                ...contentTextStyle(account.displayName),
                            }}>
                            {account.displayName || account.handle}
                        </Text>
                        <Text
                            numberOfLines={1}
                            style={{
                                color: theme.muted,
                                fontFamily: fontFor(400, locale),
                                fontSize: 12,
                                writingDirection: 'ltr',
                            }}>
                            {`@${account.handle}`}
                        </Text>
                    </View>
                </Pressable>
            ))}
            {emojis.map(emoji => (
                <EmojiButton key={emoji.shortcode} emoji={emoji} named onChoose={onChoose} />
            ))}
        </ScrollView>
    )
}

export function EmojiButton({
    emoji,
    named = false,
    onChoose,
}: {
    readonly emoji: ServerEmoji
    /** Says its name too, where the name is what was typed. */
    readonly named?: boolean
    readonly onChoose: (shortcode: string) => void
}) {
    const { theme, locale } = useApp()
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={`:${emoji.shortcode}:`}
            onPress={() => onChoose(emoji.shortcode)}
            style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                minWidth: 44,
                height: 44,
                paddingHorizontal: named ? 8 : 0,
                borderRadius: RADIUS,
                backgroundColor: pressed ? theme.recessed : 'transparent',
            })}>
            <Image
                source={{ uri: emoji.staticImageUrl }}
                contentFit="contain"
                style={{ width: 28, height: 28 }}
            />
            {named ? (
                <Text
                    style={{
                        color: theme.muted,
                        fontFamily: fontFor(400, locale),
                        fontSize: 13,
                        writingDirection: 'ltr',
                    }}>
                    {emoji.shortcode}
                </Text>
            ) : null}
        </Pressable>
    )
}

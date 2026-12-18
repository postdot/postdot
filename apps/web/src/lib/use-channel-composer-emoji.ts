import { useQueries } from '@tanstack/react-query'
import { useEffect, useState } from 'react'

import type { ChannelListItem } from '@/lib/api'
import {
    channelComposerApi,
    type ComposerEmojiItem,
    type ComposerMentionSuggestion,
} from '@/lib/channel-composer'
import { registerCustomEmojiImages } from '@/lib/custom-emoji-registry'
import { providerComposerEmoji, providerComposerMentions } from '@/providers/meta'

/** One selected channel's custom emoji set, labeled by its server host. */
export interface ChannelCustomEmojiSet {
    readonly channelId: string
    readonly channelName: string
    readonly instance: string
    readonly emojis: readonly ComposerEmojiItem[]
}

/** Whether the channel's server accepts custom emoji shortcodes in post text. */
export function isCustomEmojiChannel(channel: Pick<ChannelListItem, 'execution'>): boolean {
    return providerComposerEmoji(channel.execution)
}

/** Whether the channel's server suggests accounts for mention autocomplete. */
export function isMentionChannel(channel: Pick<ChannelListItem, 'execution'>): boolean {
    return providerComposerMentions(channel.execution)
}

/** Matches the server cache: a server re-reads an origin at most every six hours. */
const emojiStaleTimeMs = 6 * 60 * 60 * 1_000

/**
 * The custom emoji sets of the selected fediverse channels. Each set is labeled
 * by its server host so several selected servers stay distinguishable, and every
 * loaded set feeds the shortcode registry the platform preview renders from.
 */
export function useChannelComposerEmoji(
    projectId: string,
    channels: readonly ChannelListItem[]
): readonly ChannelCustomEmojiSet[] {
    const targets = channels.filter(isCustomEmojiChannel)
    const queries = useQueries({
        queries: targets.map(channel => ({
            queryKey: ['project', projectId, 'channel-composer-emoji', channel.id] as const,
            queryFn: () => channelComposerApi.listEmoji(projectId, channel.id),
            staleTime: emojiStaleTimeMs,
            retry: false,
            refetchOnMount: false,
            refetchOnWindowFocus: false,
            refetchOnReconnect: false,
        })),
    })
    const sets: ChannelCustomEmojiSet[] = []
    for (const [index, channel] of targets.entries()) {
        const data = queries[index]?.data
        if (data === undefined) continue
        sets.push({
            channelId: channel.id,
            channelName: channel.name,
            instance: data.instance,
            emojis: data.emojis,
        })
    }
    useEffect(() => {
        for (const set of sets) registerCustomEmojiImages(set.emojis)
    }, [sets])
    return sets
}

export interface MentionSuggestions {
    readonly suggestions: readonly ComposerMentionSuggestion[]
    readonly pending: boolean
    /** The debounced search ran and answered, so an empty list is a real result. */
    readonly settled: boolean
}

/** Debounce before a keystroke-triggered search reaches the channel's server. */
export const mentionDebounceMs = 250

/**
 * Mention suggestions for one channel, debounced. A query under two characters
 * clears immediately instead of waiting out the debounce, so deleting back
 * never leaves a stale list open. The hook deliberately avoids the query client:
 * the editors that render it also mount outside the app shell, with no provider.
 */
export function useMentionSuggestions(
    projectId: string,
    channelId: string | null,
    query: string
): MentionSuggestions {
    const trimmed = query.trim()
    const searchable = trimmed.length >= 2
    const [debounced, setDebounced] = useState(trimmed)
    useEffect(() => {
        if (!searchable) {
            setDebounced(trimmed)
            return
        }
        if (trimmed === debounced) return
        const timer = setTimeout(() => setDebounced(trimmed), mentionDebounceMs)
        return () => clearTimeout(timer)
    }, [trimmed, searchable, debounced])
    const activeQuery = searchable ? debounced : ''
    const [result, setResult] = useState<MentionSuggestions>({
        suggestions: [],
        pending: false,
        settled: false,
    })
    useEffect(() => {
        if (channelId === null || activeQuery.length < 2) {
            setResult({ suggestions: [], pending: false, settled: false })
            return
        }
        let cancelled = false
        setResult(previous => ({ ...previous, pending: true, settled: false }))
        channelComposerApi
            .listMentions(projectId, channelId, activeQuery)
            .then(response => {
                if (cancelled) return
                setResult({ suggestions: response.suggestions, pending: false, settled: true })
            })
            .catch(() => {
                if (cancelled) return
                setResult({ suggestions: [], pending: false, settled: false })
            })
        return () => {
            cancelled = true
        }
    }, [projectId, channelId, activeQuery])
    return result
}

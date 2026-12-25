import { useMemo, useState } from 'react'
import { useWindowDimensions, View } from 'react-native'

import { useApp } from '../../lib/state'
import { matchingEmojis, type ServerEmoji, type ServerEmojiSet } from '../../lib/word-suggestions'
import { BottomSheet } from '../primitives/BottomSheet'
import { SearchField } from '../primitives/SearchField'
import { SegmentedControl } from '../primitives/SegmentedControl'
import { MutedText } from '../ui'
import { EmojiButton } from './WordSuggestions'

/** A server can have thousands: past this many, a name finds the rest. */
const SHOWN = 200

/** The emojis of a server, by its own groups. The keyboard already has everyone else's. */
export function ServerEmojiSheet({
    visible,
    sets,
    onChoose,
    onClose,
}: {
    readonly visible: boolean
    readonly sets: readonly ServerEmojiSet[]
    readonly onChoose: (shortcode: string) => void
    readonly onClose: () => void
}) {
    const { say } = useApp()
    const { height } = useWindowDimensions()
    const [query, setQuery] = useState('')
    const [chosen, setChosen] = useState<string | null>(null)
    const set = sets.find(({ channelId }) => channelId === chosen) ?? sets[0]
    const groups = useMemo(() => {
        const found = set === undefined ? [] : matchingEmojis([set], query, SHOWN)
        const byCategory = new Map<string, ServerEmoji[]>()
        for (const emoji of found) {
            const group = byCategory.get(emoji.category ?? '')
            if (group === undefined) byCategory.set(emoji.category ?? '', [emoji])
            else group.push(emoji)
        }
        return [...byCategory]
    }, [set, query])
    return (
        <BottomSheet visible={visible} onClose={onClose} title={say('publication_emoji_insert')}>
            {sets.length > 1 && set !== undefined ? (
                <SegmentedControl
                    label={say('publication_emoji_insert')}
                    value={set.channelId}
                    options={sets.map(({ channelId, instance }) => ({
                        value: channelId,
                        label: instance,
                    }))}
                    onChange={setChosen}
                />
            ) : null}
            <SearchField
                label={say('publication_emoji_search')}
                value={query}
                onChangeText={setQuery}
            />
            {/* As tall with one result as with all, so the sheet stays put while searching. */}
            <View style={{ minHeight: height * 0.4, gap: 12 }}>
                {groups.length === 0 ? (
                    <MutedText>{say('publication_emoji_custom_empty')}</MutedText>
                ) : (
                    groups.map(([category, emojis]) => (
                        <View key={category} style={{ gap: 4 }}>
                            {category === '' ? null : <MutedText>{category}</MutedText>}
                            <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
                                {emojis.map(emoji => (
                                    <EmojiButton
                                        key={emoji.shortcode}
                                        emoji={emoji}
                                        onChoose={onChoose}
                                    />
                                ))}
                            </View>
                        </View>
                    ))
                )}
            </View>
        </BottomSheet>
    )
}

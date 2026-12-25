import { gifProviderAttribution, type GifReference } from '@postdot/core'
import { Image } from 'expo-image'
import { useEffect, useState } from 'react'
import { Linking, Pressable, Text, useWindowDimensions, View } from 'react-native'

import { findGifs, type GifPage } from '../../lib/api'
import { useApp } from '../../lib/state'
import { circle, fontFor, RADIUS } from '../../lib/theme'
import { SolarIcon } from '../Icon'
import { ActionButton } from '../primitives/ActionButton'
import { BottomSheet } from '../primitives/BottomSheet'
import { SearchField } from '../primitives/SearchField'
import { ErrorBanner, LoadingRow, MutedText } from '../ui'

const ASK_AFTER_MS = 300
const GAP = 4

/**
 * GIFs from the service this installation chose: what is popular, or what the words find. Nothing
 * is kept once it closes, and the service is named beside its pictures, as its terms ask.
 */
export function GifSheet({
    visible,
    onChoose,
    onClose,
}: {
    readonly visible: boolean
    readonly onChoose: (gif: GifReference) => void
    readonly onClose: () => void
}) {
    const { client, say } = useApp()
    const { height } = useWindowDimensions()
    const [query, setQuery] = useState('')
    const [pages, setPages] = useState<readonly GifPage[]>([])
    const [wanted, setWanted] = useState({ page: 1, attempt: 0 })
    const [failed, setFailed] = useState(false)
    const words = query.trim()

    useEffect(() => {
        if (!visible || client === null) return
        const controller = new AbortController()
        const timer = setTimeout(
            () => {
                setFailed(false)
                findGifs(client, words, wanted.page, controller.signal)
                    .then(found => {
                        if (controller.signal.aborted) return
                        setPages(current =>
                            wanted.page === 1
                                ? [found]
                                : [...current.slice(0, wanted.page - 1), found]
                        )
                    })
                    .catch(() => {
                        if (!controller.signal.aborted) setFailed(true)
                    })
            },
            words === '' || wanted.page > 1 ? 0 : ASK_AFTER_MS
        )
        return () => {
            clearTimeout(timer)
            controller.abort()
        }
    }, [visible, client, words, wanted])

    useEffect(() => {
        if (visible) return
        setPages([])
        setQuery('')
        setWanted({ page: 1, attempt: 0 })
    }, [visible])

    const last = pages.at(-1)
    const gifs = [
        ...new Map(pages.flatMap(page => page.gifs).map(gif => [gif.id, gif] as const)).values(),
    ]
    return (
        <BottomSheet visible={visible} onClose={onClose} title={say('publication_gif_insert')}>
            <SearchField
                label={say('publication_gif_search')}
                // The services' terms name this placeholder word for word.
                placeholder={last?.attribution.searchPlaceholder ?? say('publication_gif_search')}
                value={query}
                onChangeText={next => {
                    setQuery(next)
                    setWanted({ page: 1, attempt: 0 })
                }}
            />
            <View style={{ minHeight: height * 0.45, gap: 12 }}>
                {failed ? (
                    <ErrorBanner
                        message={say('publication_gif_load_failed')}
                        onRetry={() =>
                            setWanted(({ page, attempt }) => ({ page, attempt: attempt + 1 }))
                        }
                    />
                ) : last === undefined ? (
                    <LoadingRow label={say('common_loading')} />
                ) : gifs.length === 0 ? (
                    <MutedText>{say('publication_gif_empty')}</MutedText>
                ) : null}
                <View style={{ flexDirection: 'row', gap: GAP }}>
                    {twoColumns(gifs).map((column, index) => (
                        <View key={index} style={{ flex: 1, gap: GAP }}>
                            {column.map(gif => (
                                <Pressable
                                    key={gif.id}
                                    accessibilityRole="button"
                                    accessibilityLabel={gif.title || say('publication_gif_insert')}
                                    onPress={() => onChoose(gif)}
                                    style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}>
                                    <GifPicture gif={gif} />
                                </Pressable>
                            ))}
                        </View>
                    ))}
                </View>
                {last?.hasNext === true && !failed ? (
                    <ActionButton
                        label={say('publication_gif_more')}
                        variant="secondary"
                        onPress={() => setWanted({ page: pages.length + 1, attempt: 0 })}
                    />
                ) : null}
            </View>
            {last === undefined ? null : (
                <Pressable
                    accessibilityRole="link"
                    onPress={() =>
                        void Linking.openURL(last.attribution.siteUrl).catch(() => undefined)
                    }>
                    <MutedText style={{ textAlign: 'center' }}>
                        {say('publication_gif_caption', { provider: last.attribution.siteName })}
                    </MutedText>
                </Pressable>
            )}
        </BottomSheet>
    )
}

/** Its own shape, within reason: a banner or a column would leave the others no room. */
const ratioOf = (gif: GifReference) =>
    Math.min(2, Math.max(0.6, (gif.width ?? 4) / (gif.height ?? 3)))

/** Each picture goes under the shorter column, so both end about together. */
function twoColumns(gifs: readonly GifReference[]): readonly (readonly GifReference[])[] {
    const columns: [GifReference[], GifReference[]] = [[], []]
    const heights = [0, 0]
    for (const gif of gifs) {
        const shorter = heights[1]! < heights[0]! ? 1 : 0
        columns[shorter].push(gif)
        heights[shorter]! += 1 / ratioOf(gif)
    }
    return columns
}

function GifPicture({ gif }: { readonly gif: GifReference }) {
    const { theme } = useApp()
    return (
        <Image
            source={{ uri: gif.previewUrl }}
            // The service keeps its pictures: the phone holds them only while they are shown.
            cachePolicy="memory"
            style={{
                width: '100%',
                aspectRatio: ratioOf(gif),
                borderRadius: RADIUS,
                backgroundColor: theme.recessed,
            }}
        />
    )
}

/** The post's GIF, with the name its service asks for and the way to take it off. */
export function GifTile({
    gif,
    disabled,
    onRemove,
}: {
    readonly gif: GifReference
    readonly disabled: boolean
    readonly onRemove: () => void
}) {
    const { say, theme, locale } = useApp()
    return (
        <View style={{ width: 160, gap: 4 }}>
            <GifPicture gif={gif} />
            <View style={{ position: 'absolute', top: 0, end: 0 }}>
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={say('common_remove')}
                    accessibilityState={{ disabled }}
                    disabled={disabled}
                    onPress={onRemove}
                    style={{
                        width: 44,
                        height: 44,
                        alignItems: 'center',
                        justifyContent: 'center',
                    }}>
                    <View
                        style={{
                            width: 30,
                            height: 30,
                            borderRadius: circle(30),
                            alignItems: 'center',
                            justifyContent: 'center',
                            backgroundColor: 'rgba(0, 0, 0, 0.6)',
                        }}>
                        <SolarIcon name="close" color="#ffffff" size={16} />
                    </View>
                </Pressable>
            </View>
            <Text
                style={{
                    color: theme.muted,
                    fontFamily: fontFor(400, locale),
                    fontSize: 12,
                }}>
                {say('publication_gif_caption', {
                    provider: gifProviderAttribution(gif.provider).siteName,
                })}
            </Text>
        </View>
    )
}

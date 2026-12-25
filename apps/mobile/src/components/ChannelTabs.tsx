import * as Haptics from 'expo-haptics'
import { useEffect, useRef, type ComponentRef } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'

import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { circle, fontFor, RADIUS } from '../lib/theme'
import { ProviderLogo } from './brand/ProviderLogo'

export interface ChannelTab {
    readonly id: string
    readonly label: string
    /** Absent for a tab that stands for every channel. */
    readonly profileId?: string
    /** What the dot after the name means, for a screen reader. */
    readonly note?: string
    readonly tone?: 'danger' | 'attention' | 'quiet'
}

/** The channels of one post, one shown at a time. */
export function ChannelTabs({
    tabs,
    selected,
    disabled = false,
    inset = 20,
    onSelect,
}: {
    readonly tabs: readonly ChannelTab[]
    readonly selected: string
    readonly disabled?: boolean
    /** The padding of the parent, which the row scrolls through. */
    readonly inset?: number
    readonly onSelect: (id: string) => void
}) {
    const { theme, locale, rtl } = useApp()
    // The tab chosen may sit past the edge: bring it in view, wherever it was chosen from.
    const row = useRef<ComponentRef<typeof ScrollView>>(null)
    const places = useRef(new Map<string, number>())
    const reveal = (id: string) => {
        const x = places.current.get(id)
        if (x !== undefined && !rtl) row.current?.scrollTo({ x: Math.max(0, x - 48) })
    }
    useEffect(() => reveal(selected), [selected])
    const tones = { danger: theme.danger, attention: theme.attention, quiet: theme.muted }
    return (
        <ScrollView
            ref={row}
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            accessibilityRole="tablist"
            style={{ marginHorizontal: -inset, flexGrow: 0 }}
            contentContainerStyle={{ paddingHorizontal: inset, gap: 4 }}>
            {tabs.map(tab => {
                const isSelected = tab.id === selected
                return (
                    <Pressable
                        key={tab.id}
                        onLayout={({ nativeEvent }) => {
                            const known = places.current.has(tab.id)
                            places.current.set(tab.id, nativeEvent.layout.x)
                            if (!known && isSelected) reveal(tab.id)
                        }}
                        accessibilityRole="tab"
                        accessibilityState={{ selected: isSelected, disabled }}
                        accessibilityLabel={
                            tab.note === undefined ? tab.label : `${tab.label}, ${tab.note}`
                        }
                        disabled={disabled}
                        onPress={() => {
                            if (isSelected) return
                            void Haptics.selectionAsync().catch(() => undefined)
                            onSelect(tab.id)
                        }}
                        style={({ pressed }) => ({
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 8,
                            minHeight: 44,
                            paddingHorizontal: 14,
                            borderRadius: RADIUS,
                            borderCurve: 'continuous',
                            backgroundColor: isSelected ? theme.recessed : 'transparent',
                            opacity: pressed ? 0.7 : 1,
                        })}>
                        {tab.profileId === undefined ? null : (
                            <ProviderLogo profileId={tab.profileId} size={16} />
                        )}
                        <Text
                            numberOfLines={1}
                            style={{
                                maxWidth: 160,
                                color: isSelected ? theme.ink : theme.muted,
                                fontFamily: fontFor(isSelected ? 600 : 500, locale),
                                fontSize: 14,
                                ...contentTextStyle(tab.label),
                            }}>
                            {tab.label}
                        </Text>
                        {tab.tone === undefined ? null : (
                            <View
                                style={{
                                    width: 6,
                                    height: 6,
                                    borderRadius: circle(6),
                                    backgroundColor: tones[tab.tone],
                                }}
                            />
                        )}
                    </Pressable>
                )
            })}
        </ScrollView>
    )
}

import { useRouter } from 'expo-router'
import { useEffect, useState } from 'react'
import { Modal, Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import Animated, {
    interpolate,
    useAnimatedStyle,
    useReducedMotion,
    useSharedValue,
    withTiming,
} from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import {
    changeConversation,
    deleteConversation,
    findConversations,
    historyParts,
    type Conversation,
    type FoundConversation,
    type HistoryPart,
} from '../../lib/assistant-chat'
import { queryCache, queryKeys } from '../../lib/query-cache'
import { useApp } from '../../lib/state'
import { studioKey, type StudioMessageKey } from '../../lib/studio-messages'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor, RADIUS_SM } from '../../lib/theme'
import { SolarIcon, type IconName } from '../Icon'
import { NameSheet } from '../NameSheet'
import { ActionButton } from '../primitives/ActionButton'
import { BottomSheet } from '../primitives/BottomSheet'
import { SearchField } from '../primitives/SearchField'
import { SettingsRow } from '../primitives/SettingsRow'
import { showToast } from '../Toast'
import { ConfirmSubject, LoadingRow } from '../ui'

const PARTS: Record<HistoryPart, StudioMessageKey> = {
    pinned: studioKey('assistant_history_pinned'),
    today: studioKey('assistant_history_today'),
    week: studioKey('assistant_history_week'),
    older: studioKey('assistant_history_older'),
}

/**
 * The conversations, in a drawer at the side of the one being read: the same list as in Studio,
 * with its search. A long press renames, pins or deletes one.
 */
export function HistoryDrawer({
    visible,
    conversations,
    current,
    sharedOffered,
    onClose,
    onSelect,
    onNew,
}: {
    readonly visible: boolean
    readonly conversations: readonly Conversation[] | undefined
    readonly current: string | null
    readonly sharedOffered: boolean
    readonly onClose: () => void
    readonly onSelect: (id: string | null) => void
    readonly onNew: () => void
}) {
    const { say, t, theme, locale, rtl, connection } = useApp()
    const router = useRouter()
    const insets = useSafeAreaInsets()
    const width = Math.min(360, useWindowDimensions().width * 0.86)
    const still = useReducedMotion()
    const shown = useSharedValue(0)
    // It stays mounted for as long as it takes to slide away.
    const [mounted, setMounted] = useState(visible)
    const [search, setSearch] = useState('')
    const [found, setFound] = useState<readonly FoundConversation[] | null>(null)
    const [held, setHeld] = useState<Conversation | null>(null)
    const [step, setStep] = useState<'menu' | 'name' | 'delete'>('menu')
    const [busy, setBusy] = useState(false)

    useEffect(() => {
        const duration = still ? 0 : 220
        if (visible) setMounted(true)
        shown.value = withTiming(visible ? 1 : 0, { duration })
        if (visible) return
        const timer = setTimeout(() => setMounted(false), duration)
        return () => clearTimeout(timer)
    }, [visible, still, shown])

    const words = search.trim()
    useEffect(() => {
        setFound(null)
        if (words === '' || connection === null) return
        let live = true
        const timer = setTimeout(() => {
            findConversations(connection, words).then(
                result => live && setFound(result),
                () => live && setFound([])
            )
        }, 250)
        return () => {
            live = false
            clearTimeout(timer)
        }
    }, [words, connection])

    const slide = useAnimatedStyle(() => ({
        transform: [{ translateX: interpolate(shown.value, [0, 1], [rtl ? width : -width, 0]) }],
    }))
    const veil = useAnimatedStyle(() => ({ opacity: shown.value * 0.5 }))

    async function change(work: () => Promise<unknown>) {
        setBusy(true)
        try {
            await work()
            setHeld(null)
        } catch {
            showToast(t('pub_action_failed'))
        } finally {
            setBusy(false)
            queryCache.invalidate(queryKeys.chats())
        }
    }

    const row = (id: string, title: string, about: string | null, pending: boolean) => (
        <Pressable
            key={id}
            accessibilityRole="button"
            accessibilityState={{ selected: id === current }}
            onPress={() => onSelect(id)}
            onLongPress={() => {
                const conversation = conversations?.find(item => item.id === id)
                if (conversation === undefined) return
                setStep('menu')
                setHeld(conversation)
            }}
            style={({ pressed }) => ({
                minHeight: 46,
                paddingHorizontal: 12,
                paddingVertical: 8,
                gap: 2,
                justifyContent: 'center',
                borderRadius: RADIUS_SM,
                backgroundColor: id === current || pressed ? theme.selected : 'transparent',
            })}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text
                    numberOfLines={1}
                    style={{
                        flex: 1,
                        color: theme.ink,
                        fontFamily: fontFor(400, locale),
                        fontSize: 16,
                        ...contentTextStyle(title),
                    }}>
                    {title || t('assistant_new')}
                </Text>
                {pending ? (
                    <View
                        style={{
                            width: 8,
                            height: 8,
                            borderRadius: 4,
                            backgroundColor: theme.attention,
                        }}
                    />
                ) : null}
            </View>
            {about === null ? null : (
                <Text
                    numberOfLines={2}
                    style={{
                        color: theme.muted,
                        fontFamily: fontFor(400, locale),
                        fontSize: 13,
                        lineHeight: 18,
                    }}>
                    {about}
                </Text>
            )}
        </Pressable>
    )
    const note = (text: string) => (
        <Text
            style={{
                paddingHorizontal: 12,
                paddingVertical: 8,
                color: theme.muted,
                fontFamily: fontFor(400, locale),
                fontSize: 14,
            }}>
            {text}
        </Text>
    )
    const leave = (icon: IconName, label: string, onPress: () => void) => (
        <SettingsRow
            icon={<SolarIcon name={icon} color={theme.ink} size={22} />}
            label={label}
            showChevron={false}
            onPress={onPress}
        />
    )

    if (!mounted) return null
    return (
        <Modal transparent statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
            <GestureHandlerRootView style={{ flex: 1, direction: rtl ? 'rtl' : 'ltr' }}>
                <Animated.View
                    style={[{ position: 'absolute', inset: 0, backgroundColor: '#000000' }, veil]}>
                    <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t('common_close')}
                        onPress={onClose}
                        style={{ flex: 1 }}
                    />
                </Animated.View>
                <Animated.View
                    accessibilityViewIsModal
                    style={[
                        {
                            width,
                            flex: 1,
                            paddingTop: insets.top + 8,
                            paddingBottom: insets.bottom + 8,
                            backgroundColor: theme.background,
                        },
                        slide,
                    ]}>
                    <View style={{ paddingHorizontal: 12, paddingBottom: 8 }}>
                        <SearchField
                            label={say('assistant_search_conversations')}
                            value={search}
                            onChangeText={setSearch}
                        />
                    </View>
                    <ScrollView
                        style={{ flex: 1 }}
                        keyboardShouldPersistTaps="handled"
                        contentContainerStyle={{ paddingHorizontal: 8, paddingBottom: 16 }}>
                        {words !== '' ? (
                            found === null ? (
                                <LoadingRow label={t('common_loading')} />
                            ) : found.length === 0 ? (
                                note(say('assistant_history_no_results'))
                            ) : (
                                found.map(({ id, title, snippet }) =>
                                    row(id, title, snippet, false)
                                )
                            )
                        ) : conversations === undefined ? (
                            <LoadingRow label={t('common_loading')} />
                        ) : conversations.length === 0 ? (
                            note(t('assistant_empty_title'))
                        ) : (
                            historyParts(conversations, new Date()).map(([part, items]) => (
                                <View key={part} style={{ paddingTop: 14 }}>
                                    <Text
                                        accessibilityRole="header"
                                        style={{
                                            paddingHorizontal: 12,
                                            paddingBottom: 4,
                                            color: theme.muted,
                                            fontFamily: fontFor(500, locale),
                                            fontSize: 13,
                                        }}>
                                        {say(PARTS[part])}
                                    </Text>
                                    {items.map(({ id, title, pending }) =>
                                        row(id, title, null, pending > 0)
                                    )}
                                </View>
                            ))
                        )}
                    </ScrollView>
                    {sharedOffered
                        ? leave('people', say('shared_history'), () => {
                              onClose()
                              router.push('/assistant/shared')
                          })
                        : null}
                    <View
                        style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 8,
                            paddingHorizontal: 12,
                            paddingTop: 8,
                        }}>
                        <ActionButton
                            icon="pen"
                            label={t('assistant_new')}
                            onPress={onNew}
                            style={{ flex: 1 }}
                        />
                        <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={t('settings_title')}
                            onPress={() => {
                                onClose()
                                router.push('/settings')
                            }}
                            style={({ pressed }) => ({
                                width: 48,
                                height: 48,
                                alignItems: 'center',
                                justifyContent: 'center',
                                opacity: pressed ? 0.6 : 1,
                            })}>
                            <SolarIcon name="settings" color={theme.ink} size={22} />
                        </Pressable>
                    </View>
                </Animated.View>
                <BottomSheet
                    visible={held !== null && step !== 'name'}
                    onClose={() => setHeld(null)}
                    canDismiss={() => !busy}
                    title={step === 'delete' ? '' : (held?.title ?? '')}>
                    {held === null || connection === null ? null : step === 'delete' ? (
                        <View style={{ gap: 12 }}>
                            <ConfirmSubject
                                title={t('assistant_delete_conversation')}
                                detail={held.title}
                            />
                            <ActionButton
                                variant="destructive"
                                label={t('common_delete')}
                                loading={busy}
                                onPress={() =>
                                    void change(async () => {
                                        await deleteConversation(connection, held.id)
                                        if (held.id === current) onSelect(null)
                                    })
                                }
                            />
                        </View>
                    ) : (
                        <View>
                            {leave('pen', t('assistant_rename'), () => setStep('name'))}
                            {leave(
                                'pin',
                                held.pinned !== 0 ? say('assistant_unpin') : say('assistant_pin'),
                                () =>
                                    void change(() =>
                                        changeConversation(connection, held.id, {
                                            pinned: held.pinned === 0,
                                        })
                                    )
                            )}
                            <SettingsRow
                                destructive
                                icon={<SolarIcon name="trash" color={theme.danger} size={22} />}
                                label={t('assistant_delete_conversation')}
                                showChevron={false}
                                onPress={() => setStep('delete')}
                            />
                        </View>
                    )}
                </BottomSheet>
                <NameSheet
                    visible={held !== null && step === 'name'}
                    title={t('assistant_rename')}
                    label={t('assistant_rename')}
                    name={held?.title ?? ''}
                    maxLength={200}
                    onClose={() => setHeld(null)}
                    onSave={typed => {
                        if (held === null || connection === null || typed.trim() === '') return
                        void change(() =>
                            changeConversation(connection, held.id, { title: typed.trim() })
                        )
                    }}
                />
            </GestureHandlerRootView>
        </Modal>
    )
}

import { useRouter } from 'expo-router'
import { useEffect, useState, type ReactNode } from 'react'
import {
    BackHandler,
    Keyboard,
    Pressable,
    ScrollView,
    Text,
    useWindowDimensions,
    View,
} from 'react-native'
import { Drawer } from 'react-native-drawer-layout'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import type { SharedConversationListItem } from '../../lib/assistant'
import {
    changeConversation,
    deleteConversation,
    findConversations,
    findSharedConversations,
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
 * The conversations, in a drawer that follows the finger: a swipe from the edge brings it, a swipe
 * back puts it away. The same list as in Studio, with its search and the menu of each one.
 */
export function HistoryDrawer({
    visible,
    conversations,
    current,
    projectId,
    projects,
    shared,
    canManage,
    onOpen,
    onClose,
    onSelect,
    onNew,
    children,
}: {
    readonly visible: boolean
    readonly conversations: readonly Conversation[] | undefined
    readonly current: string | null
    readonly projectId: string | null
    readonly projects: readonly { readonly id: string; readonly name: string }[]
    /** Undefined where this installation shares none. */
    readonly shared: readonly SharedConversationListItem[] | undefined
    /** Runs the installation, and with it the models. */
    readonly canManage: boolean
    readonly onOpen: () => void
    readonly onClose: () => void
    readonly onSelect: (id: string | null, messageId?: string) => void
    readonly onNew: () => void
    readonly children: ReactNode
}) {
    const { say, t, theme, locale, rtl, connection } = useApp()
    const router = useRouter()
    const insets = useSafeAreaInsets()
    const width = Math.min(360, useWindowDimensions().width * 0.86)
    const [search, setSearch] = useState('')
    const [found, setFound] = useState<readonly FoundConversation[] | null>(null)
    const [foundShared, setFoundShared] = useState<readonly FoundConversation[]>([])
    const [held, setHeld] = useState<Pick<Conversation, 'id' | 'title' | 'pinned'> | null>(null)
    const [step, setStep] = useState<'menu' | 'name' | 'delete'>('menu')
    const [busy, setBusy] = useState(false)

    // The back key puts the drawer away before it leaves the conversation.
    useEffect(() => {
        if (!visible) return
        const back = BackHandler.addEventListener('hardwareBackPress', () => {
            onClose()
            return true
        })
        return () => back.remove()
    }, [visible, onClose])

    const words = search.trim()
    const sharing = shared !== undefined
    useEffect(() => {
        setFound(null)
        setFoundShared([])
        if (words === '' || connection === null) return
        let live = true
        const timer = setTimeout(() => {
            findConversations(connection, words).then(
                result => live && setFound(result),
                () => live && setFound([])
            )
            if (sharing)
                findSharedConversations(connection, words).then(
                    result => live && setFoundShared(result),
                    () => undefined
                )
        }, 250)
        return () => {
            live = false
            clearTimeout(timer)
        }
    }, [words, connection, sharing])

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

    const row = (
        id: string,
        title: string,
        about: string | null,
        pending: boolean,
        onPress: () => void,
        menu = true
    ) => {
        const name = title || say('assistant_untitled_conversation')
        // The search answers from everything ever said; what it finds can be managed too.
        const open = () => {
            Keyboard.dismiss()
            setStep('menu')
            setHeld(conversations?.find(item => item.id === id) ?? { id, title, pinned: 0 })
        }
        return (
            <View
                key={id}
                style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    borderRadius: RADIUS_SM,
                    backgroundColor: id === current ? theme.selected : 'transparent',
                }}>
                <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected: id === current }}
                    onPress={onPress}
                    {...(menu ? { onLongPress: open } : {})}
                    style={({ pressed }) => ({
                        flex: 1,
                        minHeight: 46,
                        paddingStart: 12,
                        paddingVertical: 8,
                        gap: 2,
                        justifyContent: 'center',
                        opacity: pressed ? 0.6 : 1,
                    })}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <Text
                            numberOfLines={1}
                            style={{
                                flexShrink: 1,
                                color: theme.ink,
                                fontFamily: fontFor(400, locale),
                                fontSize: 16,
                                ...contentTextStyle(name),
                            }}>
                            {name}
                        </Text>
                        {pending ? (
                            <View
                                accessibilityLabel={t('assistant_approval_title')}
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
                                ...contentTextStyle(about),
                            }}>
                            {about}
                        </Text>
                    )}
                </Pressable>
                {menu ? (
                    <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={say('assistant_history_actions', { title: name })}
                        onPress={open}
                        style={({ pressed }) => ({
                            width: 46,
                            height: 46,
                            alignItems: 'center',
                            justifyContent: 'center',
                            opacity: pressed ? 0.6 : 1,
                        })}>
                        <SolarIcon name="dots" color={theme.muted} size={20} />
                    </Pressable>
                ) : null}
            </View>
        )
    }
    const heading = (text: string) => (
        <Text
            accessibilityRole="header"
            style={{
                paddingHorizontal: 12,
                paddingBottom: 4,
                color: theme.muted,
                fontFamily: fontFor(500, locale),
                fontSize: 13,
            }}>
            {text}
        </Text>
    )
    const openShared = (id: string) => {
        onClose()
        router.push({ pathname: '/assistant/[conversationId]', params: { conversationId: id } })
    }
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

    const content = (
        <View
            accessibilityViewIsModal={visible}
            style={{ flex: 1, paddingTop: insets.top + 8, paddingBottom: insets.bottom + 8 }}>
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
                    ) : (
                        <>
                            {found.length + foundShared.length === 0
                                ? note(say('assistant_history_no_results'))
                                : null}
                            {found.map(({ id, title, snippet, messageId }) =>
                                row(id, title, snippet, false, () =>
                                    onSelect(id, messageId ?? undefined)
                                )
                            )}
                            {foundShared.length === 0 ? null : (
                                <View style={{ paddingTop: 14 }}>
                                    {heading(say('shared_history'))}
                                    {foundShared.map(({ id, title, snippet }) =>
                                        row(id, title, snippet, false, () => openShared(id), false)
                                    )}
                                </View>
                            )}
                        </>
                    )
                ) : conversations === undefined ? (
                    <LoadingRow label={t('common_loading')} />
                ) : (
                    <>
                        {conversations.length === 0 ? note(t('assistant_empty_title')) : null}
                        {shared === undefined || shared.length === 0 ? null : (
                            <View style={{ paddingTop: 14 }}>
                                {heading(say('shared_history'))}
                                {shared.map(({ id, title }) =>
                                    row(id, title, null, false, () => openShared(id), false)
                                )}
                            </View>
                        )}
                        {historyParts(conversations, new Date()).map(([part, items]) => (
                            <View key={part} style={{ paddingTop: 14 }}>
                                {heading(say(PARTS[part]))}
                                {items.map(item =>
                                    row(
                                        item.id,
                                        item.title,
                                        // Only one about another project needs to say which.
                                        item.projectId == null || item.projectId === projectId
                                            ? null
                                            : (projects.find(({ id }) => id === item.projectId)
                                                  ?.name ?? null),
                                        item.pending > 0,
                                        () => onSelect(item.id)
                                    )
                                )}
                            </View>
                        ))}
                    </>
                )}
            </ScrollView>
            {sharing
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
                {canManage ? (
                    <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={say('assistant_settings_title')}
                        onPress={() => {
                            onClose()
                            router.push('/assistant/settings')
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
                ) : null}
            </View>
        </View>
    )

    return (
        <Drawer
            open={visible}
            onOpen={onOpen}
            onClose={onClose}
            direction={rtl ? 'rtl' : 'ltr'}
            drawerType="front"
            drawerStyle={{ width, backgroundColor: theme.background }}
            overlayStyle={{ backgroundColor: 'rgba(0, 0, 0, 0.5)' }}
            overlayAccessibilityLabel={t('common_close')}
            // Wider than the edge itself, where a phone with gestures goes back.
            swipeEdgeWidth={96}
            renderDrawerContent={() => content}>
            {children}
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
                maxLength={120}
                onClose={() => setHeld(null)}
                onSave={typed => {
                    if (held === null || connection === null || typed.trim() === '') return
                    void change(() =>
                        changeConversation(connection, held.id, { title: typed.trim() })
                    )
                }}
            />
        </Drawer>
    )
}

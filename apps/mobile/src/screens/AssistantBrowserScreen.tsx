import { stillViewportFallback, tabTitle } from '@postdot/core/assistant-browser'
import { Image } from 'expo-image'
import { useRouter } from 'expo-router'
import {
    useEffect,
    useMemo,
    useRef,
    useState,
    useSyncExternalStore,
    type ComponentRef,
    type ReactNode,
} from 'react'
import { AppState, PixelRatio, Pressable, Text, TextInput, View } from 'react-native'
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller'
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'

import { useBrowserFrames } from '../components/browser/frames'
import { PageKeyboard, type PageKeyboardHandle } from '../components/browser/PageKeyboard'
import { PageView } from '../components/browser/PageView'
import { actionWords, phaseWords, problemWords } from '../components/browser/words'
import { SolarIcon, type IconName } from '../components/Icon'
import { ActionButton } from '../components/primitives/ActionButton'
import { Menu } from '../components/primitives/Menu'
import { EmptyState } from '../components/ui'
import { getProjectMembership } from '../lib/api'
import { askBefore } from '../lib/ask'
import { useBrowserBusy } from '../lib/assistant-at-work'
import { browserPhase, createBrowserView } from '../lib/assistant-browser'
import { formatLocaleNumber } from '../lib/dates'
import { queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { fontFor, RADIUS } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'

const BLANK = 'about:blank'
const KEY = 44
/** An action is told this long, then the state of the browser is again. */
const TOLD_MS = 2_500

/** Draws the words again when what they say wears off. */
function useClock(running: boolean): number {
    const [at, setAt] = useState(Date.now)
    useEffect(() => {
        setAt(Date.now())
        if (!running) return
        const timer = setInterval(() => setAt(Date.now()), 500)
        return () => clearInterval(timer)
    }, [running])
    return at
}

function BarKey({
    icon,
    label,
    disabled = false,
    mirrored = false,
    onPress,
}: {
    readonly icon: IconName
    readonly label: string
    readonly disabled?: boolean
    readonly mirrored?: boolean
    readonly onPress: () => void
}) {
    const { theme } = useApp()
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ disabled }}
            disabled={disabled}
            onPress={onPress}
            style={({ pressed }) => ({
                width: 48,
                height: KEY,
                alignItems: 'center',
                justifyContent: 'center',
                opacity: disabled ? 0.3 : pressed ? 0.6 : 1,
            })}>
            <SolarIcon name={icon} color={theme.ink} size={22} mirrored={mirrored} />
        </Pressable>
    )
}

/**
 * The browser of the Assistant, which runs on the server: the person watches it work, takes it
 * over to sign in or to finish something, and gives it back.
 */
export function AssistantBrowserScreen({
    projectId,
    conversationId,
    session,
    onClose,
}: {
    readonly projectId: string
    readonly conversationId: string | null
    /** The browser of a bot, in place of the Assistant's. */
    readonly session?: string | undefined
    readonly onClose: () => void
}) {
    const { say, t, theme, locale, rtl, client, connection, projects } = useApp()
    const router = useRouter()
    const insets = useSafeAreaInsets()
    const { picture, show } = useBrowserFrames()
    const view = useMemo(
        () =>
            createBrowserView({
                connection: connection!,
                projectId,
                conversationId,
                session,
                locale,
                onFrame: show,
            }),
        // The language of the app does not change under this screen, and a new socket would.
        [connection, projectId, conversationId, session, show]
    )
    const now = useSyncExternalStore(view.subscribe, view.snapshot)
    const busy = useBrowserBusy() && conversationId !== null
    view.setAssistantBusy(busy)
    useEffect(() => {
        view.start()
        const watcher = AppState.addEventListener('change', state => {
            if (state !== 'inactive') view.setVisible(state === 'active')
        })
        return () => {
            watcher.remove()
            view.stop()
        }
    }, [view])

    const membership = useCachedQuery(queryKeys.projectMembership(projectId), signal =>
        getProjectMembership(client!, projectId, signal)
    )
    const clock = useClock(now.action !== null || now.otherConversationUntil > 0)
    const phase = browserPhase(now, busy, Math.max(clock, now.action?.at ?? 0))
    const told = now.action !== null && clock - now.action.at < TOLD_MS ? now.action.event : null

    const [box, setBox] = useState({ width: 0, height: 0 })
    useEffect(() => {
        if (box.width > 0 && box.height > 0) view.resize(box.width, box.height, PixelRatio.get())
    }, [view, box])
    const page = now.live?.viewport ?? (now.still ? stillViewportFallback : box)
    const fit = Math.min(box.width / Math.max(1, page.width), box.height / Math.max(1, page.height))
    const drawn = { width: Math.round(page.width * fit), height: Math.round(page.height * fit) }

    // The page keeps its size under the keyboard and slides up, as much as the field needs.
    const keyboard = useReanimatedKeyboardAnimation()
    const touched = useSharedValue(0)
    const boxHeight = useSharedValue(0)
    const below = useSharedValue(0)
    const slide = useAnimatedStyle(() => {
        const covered = Math.max(0, -keyboard.height.get() - below.get())
        const room = boxHeight.get() - covered
        const up = Math.min(covered, Math.max(0, touched.get() - room * 0.6))
        return { transform: [{ translateY: -up }] }
    })

    const keys = useRef<PageKeyboardHandle>(null)
    const address = useRef<ComponentRef<typeof TextInput>>(null)
    const [typed, setTyped] = useState<string | null>(null)
    const tabs = now.tabs?.tabs ?? []
    const active = tabs.find(({ ordinal }) => ordinal === now.tabs?.activeOrdinal)
    const live = now.live
    const url = live?.url === BLANK ? '' : (live?.url ?? '')
    // At rest it says where the page is; the whole address comes to be changed.
    const place = url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')
    const loading = now.asked || live?.loading === true
    const nothing = now.tabs !== null && tabs.length === 0
    const closed = phase === 'access-lost' || phase === 'labs-off' || phase === 'signed-out'
    const reachable = now.connected || now.still
    const title = (tab: { readonly url: string; readonly title: string }) =>
        tabTitle(tab.url, tab.title, say('browser_new_tab'))

    // Nothing to look at yet: the person begins with an address.
    const invited = useRef(false)
    useEffect(() => {
        if (!nothing || invited.current || !now.connected) return
        invited.current = true
        // The field can be written in from this render on, the native one a moment later.
        const later = setTimeout(() => address.current?.focus(), 150)
        return () => clearTimeout(later)
    }, [nothing, now.connected])

    const submit = () => {
        const asked = typed ?? ''
        address.current?.blur()
        if (asked.trim() !== '' && asked !== url) void view.open(asked)
    }

    const signOut = () =>
        askBefore(
            {
                title: say('browser_sign_out_confirm_title'),
                detail: say('browser_sign_out_confirm_body'),
                yes: say('browser_sign_out_confirm_action'),
                no: t('common_cancel'),
            },
            () => void view.signOut()
        )

    const button = (label: string, onPress: () => void, quiet = false) => (
        <ActionButton
            label={label}
            onPress={onPress}
            fontSize={14}
            variant={quiet ? 'secondary' : 'primary'}
            style={{ flexShrink: 0, maxWidth: 200 }}
        />
    )
    const answers = (): ReactNode => {
        switch (phase) {
            case 'starting':
                return button(t('common_cancel'), onClose, true)
            case 'queued':
                return button(t('common_cancel'), () => void view.cancelStart(), true)
            case 'queue-cancelled':
            case 'closed-idle':
                return button(say('browser_start'), view.reconnect)
            case 'yours':
            case 'paused-hold':
                return button(say('assistant_browser_return'), view.release)
            case 'paused-expired':
                return (
                    <>
                        {button(say('assistant_browser_take'), view.take, true)}
                        {button(say('assistant_browser_resume'), view.resume)}
                    </>
                )
            case 'busy-other-conversation':
                return button(say('browser_watch_instead'), view.watch)
            case 'reconnecting':
                return button(say('browser_reconnect_now'), view.reconnect)
            case 'busy-server':
                return button(say('common_retry'), view.reconnect)
            case 'signed-out':
                return button(say('browser_sign_in'), () => void view.signInAgain())
            case 'labs-off':
                return button(say('browser_open_settings'), () => router.push('/installation'))
            case 'access-lost':
                return button(t('common_close'), onClose)
            case 'live-agent':
                // Without a page there is nothing to take: an address comes first.
                return nothing ? null : button(say('assistant_browser_take'), view.take)
            case 'live-acting':
            case 'still-frames':
                return button(say('assistant_browser_take'), view.take)
            case 'other-tab':
                return null
        }
    }

    const words =
        now.problem !== null
            ? problemWords(now.problem, say)
            : told !== null && !now.owned
              ? actionWords(told, say)
              : now.owned && now.pausedAssistant
                ? say('browser_state_paused_you')
                : phaseWords(phase, formatLocaleNumber(locale, now.queuePosition), say)
    const project = projects.find(({ id }) => id === projectId)?.name ?? ''
    const text = (size: number, muted = false) => ({
        color: muted ? theme.muted : theme.ink,
        fontFamily: fontFor(400, locale),
        fontSize: size,
    })

    return (
        <SafeAreaView
            style={{ flex: 1, backgroundColor: theme.background }}
            edges={['top', 'left', 'right']}>
            <View
                style={{
                    zIndex: 1,
                    flexDirection: 'row',
                    alignItems: 'center',
                    paddingHorizontal: 4,
                    paddingBottom: 6,
                    backgroundColor: theme.background,
                }}>
                <BarKey
                    icon={rtl ? 'chevronRight' : 'chevronLeft'}
                    label={t('common_close')}
                    onPress={onClose}
                />
                <View
                    style={{
                        flex: 1,
                        height: KEY,
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 8,
                        paddingStart: 12,
                        borderRadius: RADIUS,
                        borderCurve: 'continuous',
                        backgroundColor: theme.recessed,
                    }}>
                    {typed === null && live?.favicon?.startsWith('data:') && url !== '' ? (
                        <Image source={live.favicon} style={{ width: 16, height: 16 }} />
                    ) : (
                        <SolarIcon
                            name={
                                typed !== null || url === ''
                                    ? 'magnifier'
                                    : live?.security === 'https'
                                      ? 'lock'
                                      : live?.security === 'http'
                                        ? 'unlock'
                                        : 'globe'
                            }
                            color={live?.security === 'http' ? theme.danger : theme.muted}
                            size={16}
                        />
                    )}
                    <TextInput
                        ref={address}
                        accessibilityLabel={say('browser_address')}
                        placeholder={say('browser_address_placeholder')}
                        placeholderTextColor={theme.muted}
                        value={typed ?? place}
                        // A long address begins with the site, which is what matters at rest.
                        {...(typed === null ? { selection: { start: 0, end: 0 } } : {})}
                        editable={!closed && reachable}
                        selectTextOnFocus
                        autoCapitalize="none"
                        autoCorrect={false}
                        keyboardType="web-search"
                        returnKeyType="go"
                        numberOfLines={1}
                        onFocus={() => {
                            touched.set(0)
                            setTyped(url)
                        }}
                        onBlur={() => setTyped(null)}
                        onChangeText={value => typed !== null && setTyped(value)}
                        onSubmitEditing={submit}
                        style={{
                            flex: 1,
                            height: KEY,
                            paddingVertical: 0,
                            paddingEnd: 12,
                            ...text(15),
                            ...((typed ?? url) === ''
                                ? {}
                                : { writingDirection: 'ltr', textAlign: 'left' }),
                        }}
                    />
                </View>
                {session !== undefined ? null : (
                    <Menu
                        label={say('browser_tab_list_label')}
                        disabled={closed || !reachable}
                        groups={[
                            tabs.map(tab => ({
                                id: String(tab.ordinal),
                                label: title(tab),
                                selected: tab.ordinal === active?.ordinal,
                                ...(now.unseen.has(tab.ordinal) ? { count: 1 } : {}),
                                onPress: () => void view.activate(tab),
                            })),
                            [
                                {
                                    id: 'new',
                                    label: say('browser_new_tab'),
                                    icon: 'plus' as const,
                                    onPress: () =>
                                        void view.newTab().then(() => address.current?.focus()),
                                },
                                ...(active === undefined
                                    ? []
                                    : [
                                          {
                                              id: 'close',
                                              label: say('browser_close_tab', {
                                                  title: title(active),
                                              }),
                                              icon: 'close' as const,
                                              onPress: () => void view.closeTab(active),
                                          },
                                      ]),
                            ],
                        ].filter(group => group.length > 0)}
                        style={{
                            width: KEY,
                            height: KEY,
                            alignItems: 'center',
                            justifyContent: 'center',
                        }}>
                        <View
                            style={{
                                minWidth: 26,
                                height: 26,
                                paddingHorizontal: 4,
                                alignItems: 'center',
                                justifyContent: 'center',
                                borderRadius: RADIUS,
                                backgroundColor:
                                    now.unseen.size > 0 ? theme.highlight : theme.selected,
                            }}>
                            <Text
                                style={{
                                    color: now.unseen.size > 0 ? theme.highlightInk : theme.ink,
                                    fontFamily: fontFor(600, locale),
                                    fontSize: 13,
                                }}>
                                {formatLocaleNumber(locale, tabs.length)}
                            </Text>
                        </View>
                    </Menu>
                )}
                {(session !== undefined || membership.data?.role === 'owner') && !closed ? (
                    <Menu
                        label={say('browser_options')}
                        groups={[
                            [
                                {
                                    id: 'sign-out',
                                    label: say('browser_sign_out_action'),
                                    destructive: true,
                                    onPress: signOut,
                                },
                            ],
                        ]}
                        style={{
                            width: 40,
                            height: KEY,
                            alignItems: 'center',
                            justifyContent: 'center',
                        }}>
                        <SolarIcon name="dotsVertical" color={theme.ink} size={22} />
                    </Menu>
                ) : null}
            </View>

            <View
                style={{ flex: 1, overflow: 'hidden', backgroundColor: theme.recessed }}
                onLayout={({ nativeEvent: { layout } }) => {
                    boxHeight.set(layout.height)
                    setBox({ width: Math.round(layout.width), height: Math.round(layout.height) })
                }}>
                {closed ? (
                    <View style={{ flex: 1, justifyContent: 'center' }}>
                        <EmptyState icon="lock" title={phaseWords(phase, '', say)} />
                    </View>
                ) : nothing ? (
                    <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
                        <EmptyState
                            icon="globe"
                            title={say('browser_empty_host_line')}
                            description={say('browser_empty_signed_in', { project })}
                        />
                        {url === ''
                            ? null
                            : button(
                                  say('browser_open_last_page'),
                                  () => void view.openLastPage(),
                                  true
                              )}
                    </View>
                ) : (
                    <Animated.View
                        style={[
                            { flex: 1, alignItems: 'center', justifyContent: 'center' },
                            slide,
                        ]}>
                        {now.hasFrame && drawn.width > 0 ? (
                            <PageView
                                view={view}
                                picture={picture}
                                width={drawn.width}
                                height={drawn.height}
                                page={page}
                                // In the person's hands, the page has no other pointer.
                                action={now.owned ? null : now.action}
                                label={say('assistant_browser_page')}
                                address={url}
                                onTap={y => {
                                    address.current?.blur()
                                    touched.set((box.height - drawn.height) / 2 + y)
                                    keys.current?.pressed()
                                }}
                            />
                        ) : (
                            <SolarIcon name="globe" color={theme.muted} size={32} />
                        )}
                    </Animated.View>
                )}
                <PageKeyboard
                    ref={keys}
                    view={view}
                    field={now.owned ? live?.typing : null}
                    label={say('browser_keyboard_label')}
                />
            </View>

            <View
                onLayout={({ nativeEvent }) => below.set(nativeEvent.layout.height)}
                style={{ paddingTop: 8, paddingBottom: insets.bottom }}>
                <View
                    style={{
                        minHeight: KEY,
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 12,
                        paddingHorizontal: 16,
                    }}>
                    <Text
                        accessibilityLiveRegion="polite"
                        numberOfLines={3}
                        style={{
                            flex: 1,
                            ...text(14),
                            fontFamily: fontFor(500, locale),
                            ...(now.problem === null ? {} : { color: theme.danger }),
                        }}>
                        {closed && now.problem === null ? '' : words}
                    </Text>
                    {answers()}
                </View>
                {closed ? null : (
                    <View
                        style={{
                            flexDirection: 'row',
                            justifyContent: 'space-between',
                            paddingHorizontal: 12,
                            paddingTop: 4,
                        }}>
                        <BarKey
                            icon="arrowLeft"
                            mirrored={rtl}
                            label={say('browser_back')}
                            disabled={!reachable || (!now.still && live?.canBack !== true)}
                            onPress={() => void view.history('back')}
                        />
                        <BarKey
                            icon="arrowLeft"
                            mirrored={!rtl}
                            label={say('browser_forward')}
                            disabled={!reachable || (!now.still && live?.canForward !== true)}
                            onPress={() => void view.history('forward')}
                        />
                        <BarKey
                            icon={loading ? 'close' : 'restart'}
                            label={loading ? say('browser_stop') : say('browser_reload')}
                            disabled={!reachable || (!loading && url === '')}
                            onPress={() => void view.reloadOrStop()}
                        />
                        <BarKey
                            icon="keyboard"
                            label={say('browser_keyboard_label')}
                            disabled={!now.owned}
                            onPress={() => keys.current?.toggle()}
                        />
                    </View>
                )}
            </View>
        </SafeAreaView>
    )
}

import * as Haptics from 'expo-haptics'
import { Redirect, Tabs } from 'expo-router'
import { Pressable, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { useApp } from '../../lib/state'
import { fontFor, RADIUS_SM } from '../../lib/theme'
import { SolarIcon, type IconName } from '../Icon'
import { approvalBadgeText } from './tabs-logic'
import { TopBar } from './TopBar'
import { useApprovalCount } from './use-approval-count'
import { useInboxCount } from './use-inbox-count'

const tabIcons: Record<string, IconName> = {
    index: 'inbox',
    calendar: 'calendar',
    approvals: 'check',
    inbox: 'chat',
    performance: 'chart',
}

interface TabRoute {
    readonly key: string
    readonly name: string
}

interface TabBarProps {
    readonly state: { readonly index: number; readonly routes: readonly TabRoute[] }
    readonly descriptors: Readonly<
        Record<
            string,
            {
                readonly options: {
                    readonly title?: string
                    readonly tabBarBadge?: number | string
                    readonly tabBarAccessibilityLabel?: string
                }
            }
        >
    >
    readonly navigation: {
        emit: (event: {
            readonly type: 'tabPress'
            readonly target: string
            readonly canPreventDefault: true
        }) => { readonly defaultPrevented: boolean }
        navigate: (name: string) => void
    }
}

/**
 * Native-feeling bottom bar for platforms without NativeTabs: Solar glyphs,
 * a live approvals count, a selection haptic on switch, and the bottom
 * safe-area inset. Three destinations only, because composing is an action
 * reached from the queue, the calendar or its floating control, not a place
 * the tab bar keeps a slot for. Tab switches never animate.
 */
function NativeFeelingTabBar({ state, descriptors, navigation }: TabBarProps) {
    const { theme, locale } = useApp()
    const insets = useSafeAreaInsets()

    return (
        <View
            style={{
                flexDirection: 'row',
                backgroundColor: theme.background,
                borderTopWidth: 1,
                borderTopColor: theme.border,
                paddingBottom: insets.bottom,
            }}>
            {state.routes.map((route, index) => {
                const focused = state.index === index
                const options = descriptors[route.key]?.options
                const color = focused ? theme.ink : theme.muted
                const badge = approvalBadgeText(
                    typeof options?.tabBarBadge === 'number' ? options.tabBarBadge : 0,
                    locale
                )
                const label = options?.title ?? route.name

                function handlePress() {
                    const event = navigation.emit({
                        type: 'tabPress',
                        target: route.key,
                        canPreventDefault: true,
                    })
                    if (!event.defaultPrevented) {
                        if (!focused && process.env.EXPO_OS !== 'web') {
                            void Haptics.selectionAsync().catch(() => undefined)
                        }
                        navigation.navigate(route.name)
                    }
                }

                return (
                    <Pressable
                        key={route.key}
                        accessibilityRole="tab"
                        accessibilityLabel={options?.tabBarAccessibilityLabel ?? label}
                        accessibilityState={{ selected: focused }}
                        onPress={handlePress}
                        style={({ pressed }) => ({
                            flex: 1,
                            minHeight: 56,
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: 3,
                            paddingTop: 8,
                            paddingBottom: 6,
                            opacity: pressed ? 0.65 : 1,
                        })}>
                        <View>
                            <SolarIcon
                                name={tabIcons[route.name] ?? 'inbox'}
                                color={color}
                                size={24}
                            />
                            {badge !== undefined ? (
                                <View
                                    style={{
                                        position: 'absolute',
                                        top: -4,
                                        end: -14,
                                        minWidth: 18,
                                        height: 18,
                                        borderRadius: RADIUS_SM,
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        paddingHorizontal: 4,
                                        backgroundColor: theme.attention,
                                    }}>
                                    <Text
                                        style={{
                                            color: theme.background,
                                            fontFamily: fontFor(600, locale),
                                            fontSize: 11,
                                            fontVariant: ['tabular-nums'],
                                        }}>
                                        {badge}
                                    </Text>
                                </View>
                            ) : null}
                        </View>
                        <Text
                            numberOfLines={1}
                            style={{
                                color,
                                fontFamily: fontFor(focused ? 600 : 500, locale),
                                fontSize: 11,
                            }}>
                            {label}
                        </Text>
                    </Pressable>
                )
            })}
        </View>
    )
}

export function JsTabsLayout() {
    const { t, connection, projectId } = useApp()
    const approvalCount = useApprovalCount()
    const inboxCount = useInboxCount()

    if (connection === null || projectId === null) return <Redirect href="/connect" />

    return (
        <Tabs
            tabBar={props => <NativeFeelingTabBar {...props} />}
            screenOptions={{
                header: () => <TopBar />,
            }}>
            <Tabs.Screen name="index" options={{ title: t('nav_queue') }} />
            <Tabs.Screen name="calendar" options={{ title: t('nav_calendar') }} />
            <Tabs.Screen
                name="inbox"
                options={{
                    title: t('inbox_title'),
                    tabBarBadge: inboxCount > 0 ? inboxCount : undefined,
                    tabBarAccessibilityLabel:
                        inboxCount > 0 ? `${t('inbox_title')}: ${inboxCount}` : t('inbox_title'),
                }}
            />
            <Tabs.Screen name="performance" options={{ title: t('performance_title') }} />
            <Tabs.Screen
                name="approvals"
                options={{
                    title: t('nav_approvals'),
                    tabBarBadge: approvalCount > 0 ? approvalCount : undefined,
                    tabBarAccessibilityLabel:
                        approvalCount > 0
                            ? `${t('nav_approvals')}: ${approvalCount}`
                            : t('nav_approvals'),
                }}
            />
        </Tabs>
    )
}

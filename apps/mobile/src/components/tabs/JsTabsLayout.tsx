import * as Haptics from 'expo-haptics'
import { Redirect, Tabs } from 'expo-router'
import { useState, type ComponentProps } from 'react'
import { Pressable, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { useApp } from '../../lib/state'
import { fontFor, RADIUS_SM, type Destination } from '../../lib/theme'
import { BoldIcon, SolarIcon, type BoldIconName } from '../Icon'
import { CreateSheet } from './CreateSheet'
import { approvalBadgeText } from './tabs-logic'
import { TopBar } from './TopBar'
import { useApprovalCount } from './use-approval-count'
import { useInboxCount } from './use-inbox-count'

const tabIcons: Record<
    string,
    { readonly icon: BoldIconName; readonly destination?: Destination }
> = {
    index: { icon: 'home', destination: 'overview' },
    planning: { icon: 'calendar', destination: 'planning' },
    inbox: { icon: 'chatDots', destination: 'inbox' },
    more: { icon: 'widget' },
}

type TabBarProps = Parameters<NonNullable<ComponentProps<typeof Tabs>['tabBar']>>[0]

/**
 * Bottom bar for platforms without NativeTabs: Studio's glyphs, live counts,
 * a selection haptic on switch, and what a phone does most in the middle:
 * making something. Tab switches never animate.
 */
function NativeFeelingTabBar({ state, descriptors, emitter, navigateToTab }: TabBarProps) {
    const { say, theme, locale } = useApp()
    const insets = useSafeAreaInsets()
    const [creating, setCreating] = useState(false)
    const middle = state.routes.length / 2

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
                const place = tabIcons[route.name]
                // Filled where the person is, as in Studio's navigation.
                const Glyph = focused ? BoldIcon : SolarIcon
                const options = descriptors[route.key]?.options
                const color = focused ? theme.ink : theme.muted
                const badge = approvalBadgeText(
                    typeof options?.tabBarBadge === 'number' ? options.tabBarBadge : 0,
                    locale
                )
                const label = options?.title ?? route.name

                function handlePress() {
                    const event = emitter.emit({
                        type: 'tabPress',
                        target: route.key,
                        canPreventDefault: true,
                    })
                    if (!event.defaultPrevented) {
                        if (!focused && process.env.EXPO_OS !== 'web') {
                            void Haptics.selectionAsync().catch(() => undefined)
                        }
                        navigateToTab(route.key)
                    }
                }

                const tab = (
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
                            <Glyph
                                name={place?.icon ?? 'widget'}
                                color={
                                    place?.destination === undefined
                                        ? color
                                        : theme.destinations[place.destination]
                                }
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
                return index === middle
                    ? [
                          <Pressable
                              key="create"
                              accessibilityRole="button"
                              accessibilityLabel={say('common_create')}
                              onPress={() => {
                                  void Haptics.selectionAsync().catch(() => undefined)
                                  setCreating(true)
                              }}
                              style={({ pressed }) => ({
                                  flex: 1,
                                  minHeight: 56,
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  opacity: pressed ? 0.7 : 1,
                              })}>
                              <View
                                  style={{
                                      width: 48,
                                      height: 40,
                                      alignItems: 'center',
                                      justifyContent: 'center',
                                      borderRadius: RADIUS_SM,
                                      borderCurve: 'continuous',
                                      backgroundColor: theme.ink,
                                  }}>
                                  <SolarIcon name="plus" color={theme.background} size={24} />
                              </View>
                          </Pressable>,
                          tab,
                      ]
                    : tab
            })}
            <CreateSheet visible={creating} onClose={() => setCreating(false)} />
        </View>
    )
}

export function JsTabsLayout() {
    const { say, t, connection, projectId } = useApp()
    const approvalCount = useApprovalCount()
    const inboxCount = useInboxCount()

    if (connection === null || projectId === null) return <Redirect href="/connect" />

    return (
        <Tabs
            tabBar={props => <NativeFeelingTabBar {...props} />}
            screenOptions={{
                header: () => <TopBar />,
            }}>
            <Tabs.Screen name="index" options={{ title: say('nav_home') }} />
            <Tabs.Screen name="planning" options={{ title: say('planning_title') }} />
            <Tabs.Screen
                name="inbox"
                options={{
                    title: t('nav_inbox'),
                    tabBarBadge: inboxCount > 0 ? inboxCount : undefined,
                    tabBarAccessibilityLabel:
                        inboxCount > 0 ? `${t('inbox_title')}: ${inboxCount}` : t('nav_inbox'),
                }}
            />
            <Tabs.Screen
                name="more"
                options={{
                    title: say('publication_gif_more'),
                    tabBarBadge: approvalCount > 0 ? approvalCount : undefined,
                    tabBarAccessibilityLabel:
                        approvalCount > 0
                            ? `${say('publication_gif_more')}, ${t('nav_approvals')}: ${approvalCount}`
                            : say('publication_gif_more'),
                }}
            />
        </Tabs>
    )
}

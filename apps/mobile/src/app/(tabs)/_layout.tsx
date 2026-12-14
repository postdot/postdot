import type { PublicationApprovalRequest } from '@postdot/client'
import { Redirect, Tabs, useRouter } from 'expo-router'
import { useCallback } from 'react'
import { Pressable, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { SolarIcon, type IconName } from '../../components/Icon'
import { listApprovalRequests } from '../../lib/api'
import { queryKeys } from '../../lib/query-cache'
import { useApp } from '../../lib/state'
import { fontFor } from '../../lib/theme'
import { useCachedQuery } from '../../lib/use-query'

function ShellHeader() {
    const router = useRouter()
    const { t, theme, connection, projectId, projects } = useApp()
    const currentProject = projects.find(project => project.id === projectId)
    const serverHost = connection === null ? '' : connection.serverUrl.replace(/^https?:\/\//, '')

    return (
        <SafeAreaView edges={['top', 'left', 'right']} style={{ backgroundColor: theme.sidebar }}>
            <View
                style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 10,
                    paddingHorizontal: 16,
                    paddingVertical: 10,
                    backgroundColor: theme.sidebar,
                    borderBottomWidth: 1,
                    borderBottomColor: theme.border,
                }}>
                <SolarIcon name="layers" color={theme.foreground} size={20} />
                <View style={{ flex: 1, minWidth: 0 }}>
                    <Text
                        numberOfLines={1}
                        style={{
                            color: theme.foreground,
                            fontFamily: fontFor(600),
                            fontSize: 15,
                        }}>
                        {currentProject?.name ?? t('project_label')}
                    </Text>
                    <Text
                        numberOfLines={1}
                        style={{
                            color: theme.mutedForeground,
                            fontFamily: fontFor(),
                            fontSize: 12,
                        }}>
                        {serverHost}
                    </Text>
                </View>
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('settings_title')}
                    onPress={() => router.push('/settings')}
                    hitSlop={6}
                    style={{
                        width: 40,
                        height: 40,
                        alignItems: 'center',
                        justifyContent: 'center',
                        borderRadius: 3,
                        backgroundColor: theme.raised,
                        borderWidth: 1,
                        borderColor: theme.border,
                    }}>
                    <SolarIcon name="settings" color={theme.foreground} size={20} />
                </Pressable>
            </View>
        </SafeAreaView>
    )
}

const tabIcons: Record<string, IconName> = {
    index: 'layers',
    calendar: 'calendar',
    compose: 'pen',
    approvals: 'calendarCheck',
}

export default function TabsLayout() {
    const { t, theme, connection, projectId, client } = useApp()

    const loadApprovals = useCallback(
        async (signal: AbortSignal): Promise<readonly PublicationApprovalRequest[]> => {
            if (client === null || projectId === null) return []
            return listApprovalRequests(client, projectId, signal)
        },
        [client, projectId]
    )
    const approvals = useCachedQuery(
        projectId === null ? null : queryKeys.approvalRequests(projectId),
        loadApprovals
    )
    const approvalCount = approvals.data?.length ?? 0

    if (connection === null || projectId === null) return <Redirect href="/connect" />

    return (
        <Tabs
            screenOptions={{
                header: () => <ShellHeader />,
                tabBarActiveTintColor: theme.foreground,
                tabBarInactiveTintColor: theme.mutedForeground,
                tabBarStyle: {
                    backgroundColor: theme.sidebar,
                    borderTopColor: theme.border,
                },
                tabBarLabelStyle: { fontFamily: fontFor(500), fontSize: 11 },
            }}>
            <Tabs.Screen
                name="index"
                options={{
                    title: t('nav_queue'),
                    tabBarIcon: ({ color, size }) => (
                        <SolarIcon name={tabIcons.index!} color={color} size={size} />
                    ),
                }}
            />
            <Tabs.Screen
                name="calendar"
                options={{
                    title: t('nav_calendar'),
                    tabBarIcon: ({ color, size }) => (
                        <SolarIcon name={tabIcons.calendar!} color={color} size={size} />
                    ),
                }}
            />
            <Tabs.Screen
                name="compose"
                options={{
                    title: t('nav_compose'),
                    tabBarIcon: ({ color, size }) => (
                        <SolarIcon name={tabIcons.compose!} color={color} size={size} />
                    ),
                }}
            />
            <Tabs.Screen
                name="approvals"
                options={{
                    title: t('nav_approvals'),
                    tabBarBadge: approvalCount > 0 ? approvalCount : undefined,
                    tabBarBadgeStyle: {
                        backgroundColor: theme.attention,
                        color: theme.background,
                    },
                    tabBarAccessibilityLabel:
                        approvalCount > 0
                            ? `${t('nav_approvals')}: ${approvalCount}`
                            : t('nav_approvals'),
                    tabBarIcon: ({ color, size }) => (
                        <SolarIcon name={tabIcons.approvals!} color={color} size={size} />
                    ),
                }}
            />
        </Tabs>
    )
}

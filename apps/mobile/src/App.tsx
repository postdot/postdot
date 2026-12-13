import type { PublicationApprovalRequest } from '@postdot/client'
import { useFonts } from 'expo-font'
import { StatusBar } from 'expo-status-bar'
import { useCallback, useEffect, useState } from 'react'
import { Modal, Pressable, ScrollView, Text, View } from 'react-native'
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context'

import { SolarIcon, type IconName } from './components/Icon'
import { AppButton, MutedText, Segmented } from './components/ui'
import { listApprovalRequests } from './lib/api'
import type { MobileLocale } from './lib/i18n'
import { queryKeys } from './lib/query-cache'
import { AppProvider, useApp, type ThemePreference } from './lib/state'
import { fontFor } from './lib/theme'
import { useCachedQuery } from './lib/use-query'
import { ApprovalsScreen } from './screens/ApprovalsScreen'
import { CalendarScreen } from './screens/CalendarScreen'
import { ComposeScreen } from './screens/ComposeScreen'
import { ConnectScreen } from './screens/ConnectScreen'
import { QueueScreen } from './screens/QueueScreen'

type Tab = 'queue' | 'calendar' | 'compose' | 'approvals'

const tabs: readonly {
    readonly id: Tab
    readonly icon: IconName
    readonly labelKey: 'nav_queue' | 'nav_calendar' | 'nav_compose' | 'nav_approvals'
}[] = [
    { id: 'queue', icon: 'layers', labelKey: 'nav_queue' },
    { id: 'calendar', icon: 'calendar', labelKey: 'nav_calendar' },
    { id: 'compose', icon: 'pen', labelKey: 'nav_compose' },
    { id: 'approvals', icon: 'calendarCheck', labelKey: 'nav_approvals' },
]

function Shell() {
    const {
        t,
        theme,
        dark,
        connection,
        projectId,
        projects,
        client,
        disconnect,
        setProjectId,
        locale,
        setLocale,
        themePreference,
        setThemePreference,
    } = useApp()
    const [tab, setTab] = useState<Tab>('queue')
    const [settingsOpen, setSettingsOpen] = useState(false)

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

    // Switching tabs repaints the badge from cache. The server is asked again
    // only when the cached answer is past its freshness window.
    useEffect(() => {
        void approvals.revalidate()
    }, [tab, approvals.revalidate])

    const currentProject = projects.find(project => project.id === projectId)
    const serverHost = connection === null ? '' : connection.serverUrl.replace(/^https?:\/\//, '')

    return (
        <SafeAreaView
            style={{ flex: 1, backgroundColor: theme.background }}
            edges={['top', 'left', 'right']}>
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
                    accessibilityLabel={t('theme_label')}
                    onPress={() => setSettingsOpen(true)}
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

            <View style={{ flex: 1 }}>
                {tab === 'queue' ? <QueueScreen /> : null}
                {tab === 'calendar' ? <CalendarScreen /> : null}
                {tab === 'compose' ? <ComposeScreen onCreated={() => setTab('queue')} /> : null}
                {tab === 'approvals' ? <ApprovalsScreen /> : null}
            </View>

            <View
                style={{
                    flexDirection: 'row',
                    backgroundColor: theme.sidebar,
                    borderTopWidth: 1,
                    borderTopColor: theme.border,
                    paddingBottom: 4,
                }}>
                {tabs.map(item => {
                    const active = tab === item.id
                    const color = active ? theme.foreground : theme.mutedForeground
                    return (
                        <Pressable
                            key={item.id}
                            accessibilityRole="tab"
                            accessibilityLabel={
                                item.id === 'approvals' && approvalCount > 0
                                    ? `${t(item.labelKey)}: ${approvalCount}`
                                    : t(item.labelKey)
                            }
                            accessibilityState={{ selected: active }}
                            onPress={() => setTab(item.id)}
                            style={{
                                flex: 1,
                                alignItems: 'center',
                                gap: 2,
                                paddingVertical: 8,
                                minHeight: 56,
                                justifyContent: 'center',
                            }}>
                            <View>
                                <SolarIcon name={item.icon} color={color} size={22} />
                                {item.id === 'approvals' && approvalCount > 0 ? (
                                    <View
                                        style={{
                                            position: 'absolute',
                                            top: -4,
                                            right: -10,
                                            minWidth: 18,
                                            height: 18,
                                            borderRadius: 9,
                                            backgroundColor: theme.attention,
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            paddingHorizontal: 4,
                                        }}>
                                        <Text
                                            style={{
                                                color: theme.background,
                                                fontFamily: fontFor(700),
                                                fontSize: 11,
                                            }}>
                                            {approvalCount}
                                        </Text>
                                    </View>
                                ) : null}
                            </View>
                            <Text
                                style={{
                                    color,
                                    fontFamily: fontFor(active ? 600 : 400),
                                    fontSize: 11,
                                }}>
                                {t(item.labelKey)}
                            </Text>
                        </Pressable>
                    )
                })}
            </View>

            <Modal
                visible={settingsOpen}
                animationType="slide"
                onRequestClose={() => setSettingsOpen(false)}>
                <SafeAreaView style={{ flex: 1, backgroundColor: theme.background }}>
                    <ScrollView contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 32 }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                            <Text
                                style={{
                                    flex: 1,
                                    color: theme.foreground,
                                    fontFamily: fontFor(600),
                                    fontSize: 20,
                                }}>
                                {t('theme_label')}
                            </Text>
                            <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={t('common_close')}
                                onPress={() => setSettingsOpen(false)}
                                hitSlop={8}>
                                <SolarIcon name="close" color={theme.foreground} size={24} />
                            </Pressable>
                        </View>
                        <View style={{ gap: 8 }}>
                            <Text
                                style={{
                                    color: theme.foreground,
                                    fontFamily: fontFor(500),
                                    fontSize: 14,
                                }}>
                                {t('language_label')}
                            </Text>
                            <Segmented<MobileLocale>
                                label={t('language_label')}
                                value={locale}
                                onChange={setLocale}
                                options={[
                                    { value: 'en', label: 'English' },
                                    { value: 'fr', label: 'Français' },
                                    { value: 'de', label: 'Deutsch' },
                                    { value: 'es', label: 'Español' },
                                    { value: 'it', label: 'Italiano' },
                                ]}
                            />
                        </View>
                        <View style={{ gap: 8 }}>
                            <Text
                                style={{
                                    color: theme.foreground,
                                    fontFamily: fontFor(500),
                                    fontSize: 14,
                                }}>
                                {t('theme_label')}
                            </Text>
                            <Segmented<ThemePreference>
                                label={t('theme_label')}
                                value={themePreference}
                                onChange={setThemePreference}
                                options={[
                                    { value: 'system', label: t('theme_system') },
                                    { value: 'light', label: t('theme_light') },
                                    { value: 'dark', label: t('theme_dark') },
                                ]}
                            />
                        </View>
                        <View style={{ gap: 8 }}>
                            <Text
                                style={{
                                    color: theme.foreground,
                                    fontFamily: fontFor(500),
                                    fontSize: 14,
                                }}>
                                {t('project_label')}
                            </Text>
                            {projects.map(project => {
                                const selected = project.id === projectId
                                return (
                                    <Pressable
                                        key={project.id}
                                        accessibilityRole="button"
                                        accessibilityLabel={project.name}
                                        accessibilityState={{ selected }}
                                        onPress={() => void setProjectId(project.id)}
                                        style={{
                                            flexDirection: 'row',
                                            alignItems: 'center',
                                            gap: 10,
                                            minHeight: 44,
                                            paddingHorizontal: 12,
                                            borderRadius: 3,
                                            borderWidth: 1,
                                            borderColor: theme.border,
                                            backgroundColor: selected
                                                ? theme.selected
                                                : theme.raised,
                                        }}>
                                        <Text
                                            style={{
                                                flex: 1,
                                                color: theme.foreground,
                                                fontFamily: fontFor(),
                                                fontSize: 15,
                                            }}>
                                            {project.name}
                                        </Text>
                                        {selected ? (
                                            <SolarIcon
                                                name="check"
                                                color={theme.foreground}
                                                size={18}
                                            />
                                        ) : null}
                                    </Pressable>
                                )
                            })}
                        </View>
                        <MutedText>{`${connection?.userLabel ?? ''} · ${serverHost}`}</MutedText>
                        <AppButton
                            label={t('sign_out')}
                            variant="secondary"
                            onPress={() => {
                                setSettingsOpen(false)
                                void disconnect()
                            }}
                        />
                        <AppButton
                            label={t('switch_server')}
                            variant="quiet"
                            onPress={() => {
                                setSettingsOpen(false)
                                void disconnect()
                            }}
                        />
                    </ScrollView>
                </SafeAreaView>
            </Modal>
            <StatusBar style={dark ? 'light' : 'dark'} />
        </SafeAreaView>
    )
}

function Root() {
    const { ready, connection, projectId, theme, dark } = useApp()
    const [fontsLoaded, fontError] = useFonts({
        HostGrotesk: require('../assets/fonts/host-grotesk-400.ttf'),
        HostGroteskMedium: require('../assets/fonts/host-grotesk-500.ttf'),
        HostGroteskSemiBold: require('../assets/fonts/host-grotesk-600.ttf'),
        HostGroteskBold: require('../assets/fonts/host-grotesk-700.ttf'),
    })
    if (!ready || (!fontsLoaded && fontError === null)) {
        return (
            <SafeAreaView
                style={{
                    flex: 1,
                    backgroundColor: theme.background,
                    alignItems: 'center',
                    justifyContent: 'center',
                }}>
                <SolarIcon name="layers" color={theme.foreground} size={32} />
                <StatusBar style={dark ? 'light' : 'dark'} />
            </SafeAreaView>
        )
    }
    if (connection === null || projectId === null) return <ConnectScreen />
    return <Shell />
}

export default function App() {
    return (
        <SafeAreaProvider>
            <AppProvider>
                <Root />
            </AppProvider>
        </SafeAreaProvider>
    )
}

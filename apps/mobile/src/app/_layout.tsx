import { useFonts } from 'expo-font'
import { NavigationBar } from 'expo-navigation-bar'
import { Stack, usePathname, useRouter } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useEffect } from 'react'
import { Platform, View } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { KeyboardProvider } from 'react-native-keyboard-controller'
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context'

import '../global.css'

import { AskHost } from '../components/AskHost'
import { BotsLive } from '../components/bots/use-bots'
import { PostdotLogo } from '../components/brand/PostdotLogo'
import { IncomingShare } from '../components/IncomingShare'
import { ToastHost } from '../components/Toast'
import { localeDirection } from '../lib/i18n'
import { AppProvider, useApp } from '../lib/state'

function Splash() {
    const { theme, dark } = useApp()
    return (
        <SafeAreaView
            style={{
                flex: 1,
                backgroundColor: theme.background,
                alignItems: 'center',
                justifyContent: 'center',
            }}>
            <PostdotLogo size={32} color={theme.ink} />
            <StatusBar style={dark ? 'light' : 'dark'} />
        </SafeAreaView>
    )
}

/**
 * A post asked for by a link, a notification, the search or another page opens over what is there,
 * once its project is the current one: the way back leads where it was asked.
 */
function PublicationDeepLinkGate() {
    const { pendingPublication, clearPendingPublication, projectId, connection } = useApp()
    const pathname = usePathname()
    const router = useRouter()
    useEffect(() => {
        if (pendingPublication === null || connection === null || pathname === '/connect') return
        if (pendingPublication.projectId !== projectId) return
        clearPendingPublication()
        router.push({
            pathname: '/publication',
            params: { publicationId: pendingPublication.publicationId },
        })
    }, [pendingPublication, clearPendingPublication, projectId, connection, pathname, router])
    return null
}

/** Every page over the tabs leaves with the session: none of them has anything left to show. */
function SessionGate() {
    const { ready, connection } = useApp()
    const pathname = usePathname()
    const router = useRouter()
    const signedOut = ready && connection === null
    useEffect(() => {
        if (signedOut && pathname !== '/connect') router.dismissTo('/connect')
    }, [signedOut, pathname, router])
    return null
}

function RootLayout() {
    const { ready, theme, dark, locale } = useApp()
    const direction = localeDirection(locale)
    const [fontsLoaded, fontError] = useFonts({
        HostGrotesk: require('../../assets/fonts/host-grotesk-400.ttf'),
        HostGroteskMedium: require('../../assets/fonts/host-grotesk-500.ttf'),
        HostGroteskSemiBold: require('../../assets/fonts/host-grotesk-600.ttf'),
        HostGroteskBold: require('../../assets/fonts/host-grotesk-700.ttf'),
        NotoSansArabic: require('../../assets/fonts/noto-sans-arabic-400.ttf'),
        NotoSansArabicMedium: require('../../assets/fonts/noto-sans-arabic-500.ttf'),
        NotoSansArabicSemiBold: require('../../assets/fonts/noto-sans-arabic-600.ttf'),
        NotoSansArabicBold: require('../../assets/fonts/noto-sans-arabic-700.ttf'),
        Vazirmatn: require('../../assets/fonts/vazirmatn-400.ttf'),
        VazirmatnMedium: require('../../assets/fonts/vazirmatn-500.ttf'),
        VazirmatnSemiBold: require('../../assets/fonts/vazirmatn-600.ttf'),
        VazirmatnBold: require('../../assets/fonts/vazirmatn-700.ttf'),
    })
    // The web preview has no native layout direction, so the document carries
    // it. Yoga mirrors the native tree from the direction style below without
    // an app restart.
    useEffect(() => {
        if (Platform.OS !== 'web') return
        document.documentElement.dir = direction
        document.documentElement.lang = locale
    }, [direction, locale])
    if (!ready || (!fontsLoaded && fontError === null)) return <Splash />

    return (
        <View style={{ flex: 1, direction, backgroundColor: theme.background }}>
            <Stack screenOptions={{ headerShown: false }}>
                <Stack.Screen name="connect" />
                <Stack.Screen name="(tabs)" />
                <Stack.Screen name="compose" />
                <Stack.Screen name="media" />
                <Stack.Screen name="assistant/index" />
                <Stack.Screen name="assistant/shared" />
                <Stack.Screen name="assistant/browser" />
                <Stack.Screen name="assistant/settings" />
                <Stack.Screen name="assistant/connection" />
                <Stack.Screen name="assistant/limits" />
                <Stack.Screen name="assistant/budgets" />
                <Stack.Screen name="assistant/writing-help" />
                <Stack.Screen name="assistant/transcription" />
                <Stack.Screen name="assistant/web-search" />
                <Stack.Screen name="assistant/memory-settings" />
                <Stack.Screen name="assistant/guideline-limits" />
                <Stack.Screen name="assistant/memory" />
                <Stack.Screen name="assistant/memory-edit" />
                <Stack.Screen name="assistant/[conversationId]" />
                <Stack.Screen name="bots/new" />
                <Stack.Screen name="bots/[botId]/index" />
                <Stack.Screen name="bots/[botId]/about" />
                <Stack.Screen name="settings" options={{ presentation: 'modal' }} />
                <Stack.Screen name="notification-settings" />
                <Stack.Screen name="api-keys" />
                <Stack.Screen name="trash" />
                <Stack.Screen name="ideas" />
                <Stack.Screen name="channels" />
                <Stack.Screen name="channel-new" />
                <Stack.Screen name="channel-instruction" />
                <Stack.Screen name="channel-rules" />
                <Stack.Screen name="channel-set" />
                <Stack.Screen name="notifications" />
                <Stack.Screen name="activity" />
                <Stack.Screen name="projects" />
                <Stack.Screen name="invite" />
                <Stack.Screen name="tags" />
                <Stack.Screen name="project-settings" />
                <Stack.Screen name="links-page" />
                <Stack.Screen name="feed-items" />
                <Stack.Screen name="webhook" />
                <Stack.Screen name="installation" />
                <Stack.Screen name="installation-email" />
                <Stack.Screen name="installation-sign-in" />
                <Stack.Screen name="installation-people" />
                <Stack.Screen name="installation-applications" />
                <Stack.Screen name="installation-application" />
                <Stack.Screen name="installation-backups" />
                <Stack.Screen name="diagnostics" />
                <Stack.Screen name="import-posts" />
                <Stack.Screen name="webhook-deliveries" />
                <Stack.Screen name="people" />
                <Stack.Screen name="workspace" />
                <Stack.Screen name="workspace-people" />
                <Stack.Screen name="workspace-channels" />
                <Stack.Screen name="automations" />
                <Stack.Screen name="performance" />
                <Stack.Screen name="report" />
                <Stack.Screen name="approvals" />
                <Stack.Screen name="publication" />
                <Stack.Screen name="sub-page" />
                <Stack.Screen name="publication-edit" />
                <Stack.Screen name="publication-review-links" />
                {/* A drag on the page must never be taken for the way back. */}
                <Stack.Screen
                    name="image-editor"
                    options={{ presentation: 'fullScreenModal', gestureEnabled: false }}
                />
            </Stack>
            <PublicationDeepLinkGate />
            <SessionGate />
            <BotsLive />
            <IncomingShare />
            <AskHost />
            <ToastHost />
            <StatusBar style={dark ? 'light' : 'dark'} />
            {/* Phones with buttons under the page: they stand on the page's own color. */}
            {Platform.OS === 'android' ? <NavigationBar style={dark ? 'light' : 'dark'} /> : null}
        </View>
    )
}

export default function Layout() {
    return (
        <SafeAreaProvider>
            <GestureHandlerRootView style={{ flex: 1 }}>
                <KeyboardProvider>
                    <AppProvider>
                        <RootLayout />
                    </AppProvider>
                </KeyboardProvider>
            </GestureHandlerRootView>
        </SafeAreaProvider>
    )
}

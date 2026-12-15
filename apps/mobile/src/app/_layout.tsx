import { useFonts } from 'expo-font'
import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useEffect } from 'react'
import { Platform, View } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { KeyboardProvider } from 'react-native-keyboard-controller'
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context'

import '../global.css'

import { PostdotLogo } from '../components/brand/PostdotLogo'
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

function RootLayout() {
    const { ready, theme, dark, locale } = useApp()
    const direction = localeDirection(locale)
    const [fontsLoaded, fontError] = useFonts({
        HostGrotesk: require('../../assets/fonts/host-grotesk-400.ttf'),
        HostGroteskMedium: require('../../assets/fonts/host-grotesk-500.ttf'),
        HostGroteskSemiBold: require('../../assets/fonts/host-grotesk-600.ttf'),
        HostGroteskBold: require('../../assets/fonts/host-grotesk-700.ttf'),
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
                <Stack.Screen name="settings" options={{ presentation: 'modal' }} />
            </Stack>
            <StatusBar style={dark ? 'light' : 'dark'} />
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

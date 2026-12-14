import { useFonts } from 'expo-font'
import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { View } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { KeyboardProvider } from 'react-native-keyboard-controller'
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context'

import '../global.css'

import { PostdotLogo } from '../components/brand/PostdotLogo'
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
            <PostdotLogo size={32} color={theme.foreground} />
            <StatusBar style={dark ? 'light' : 'dark'} />
        </SafeAreaView>
    )
}

function RootLayout() {
    const { ready, theme, dark } = useApp()
    const [fontsLoaded, fontError] = useFonts({
        HostGrotesk: require('../../assets/fonts/host-grotesk-400.ttf'),
        HostGroteskMedium: require('../../assets/fonts/host-grotesk-500.ttf'),
        HostGroteskSemiBold: require('../../assets/fonts/host-grotesk-600.ttf'),
        HostGroteskBold: require('../../assets/fonts/host-grotesk-700.ttf'),
    })
    if (!ready || (!fontsLoaded && fontError === null)) return <Splash />

    return (
        <View style={{ flex: 1, backgroundColor: theme.background }}>
            <Stack screenOptions={{ headerShown: false }}>
                <Stack.Screen name="connect" />
                <Stack.Screen name="(tabs)" />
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

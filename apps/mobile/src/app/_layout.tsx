import { useFonts } from 'expo-font'
import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { View } from 'react-native'
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context'

import { SolarIcon } from '../components/Icon'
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
            <SolarIcon name="layers" color={theme.foreground} size={32} />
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
                <Stack.Screen name="index" />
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
            <AppProvider>
                <RootLayout />
            </AppProvider>
        </SafeAreaProvider>
    )
}

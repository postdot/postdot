import { useRouter } from 'expo-router'
import { SafeAreaView } from 'react-native-safe-area-context'

import { ScreenHeader } from '../components/ScreenHeader'
import { useApp } from '../lib/state'
import { PerformanceScreen } from '../screens/PerformanceScreen'

export default function Performance() {
    const router = useRouter()
    const { t, theme } = useApp()
    return (
        <SafeAreaView style={{ flex: 1, backgroundColor: theme.background }}>
            <ScreenHeader
                title={t('nav_performance')}
                onBack={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)'))}
            />
            <PerformanceScreen />
        </SafeAreaView>
    )
}

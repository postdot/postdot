import { useRouter } from 'expo-router'
import { SafeAreaView } from 'react-native-safe-area-context'

import { ScreenHeader } from '../components/ScreenHeader'
import { useApp } from '../lib/state'
import { ApprovalsScreen } from '../screens/ApprovalsScreen'

export default function Approvals() {
    const router = useRouter()
    const { t, theme } = useApp()
    return (
        <SafeAreaView style={{ flex: 1, backgroundColor: theme.background }}>
            <ScreenHeader
                title={t('approvals_title')}
                onBack={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)'))}
            />
            <ApprovalsScreen />
        </SafeAreaView>
    )
}

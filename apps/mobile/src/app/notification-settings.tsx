import { useRouter } from 'expo-router'

import { NotificationSettingsScreen } from '../screens/NotificationSettingsScreen'

export default function NotificationSettingsRoute() {
    const router = useRouter()
    return (
        <NotificationSettingsScreen
            onClose={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)'))}
        />
    )
}

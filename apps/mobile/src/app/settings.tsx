import { Redirect, useRouter } from 'expo-router'

import { useApp } from '../lib/state'
import { SettingsScreen } from '../screens/SettingsScreen'

export default function Settings() {
    const router = useRouter()
    const { connection, projectId } = useApp()
    if (connection === null || projectId === null) return <Redirect href="/connect" />
    return (
        <SettingsScreen
            onClose={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)'))}
        />
    )
}

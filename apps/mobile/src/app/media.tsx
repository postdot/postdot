import { Redirect, useRouter } from 'expo-router'

import { useApp } from '../lib/state'
import { MediaScreen } from '../screens/MediaScreen'

export default function Media() {
    const router = useRouter()
    const { connection, projectId } = useApp()
    if (connection === null || projectId === null) return <Redirect href="/connect" />
    return (
        <MediaScreen
            onClose={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)'))}
        />
    )
}

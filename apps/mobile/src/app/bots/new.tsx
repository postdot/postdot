import { Redirect, useRouter } from 'expo-router'

import { useApp } from '../../lib/state'
import { BotNewScreen } from '../../screens/BotNewScreen'

export default function BotNew() {
    const router = useRouter()
    const { connection, projectId } = useApp()
    if (connection === null || projectId === null) return <Redirect href="/connect" />
    return (
        <BotNewScreen
            onClose={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)'))}
        />
    )
}

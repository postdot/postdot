import { Redirect, useRouter } from 'expo-router'

import { useApp } from '../../lib/state'
import { AssistantScreen } from '../../screens/AssistantScreen'

export default function SharedConversations() {
    const router = useRouter()
    const { connection, projectId } = useApp()
    if (connection === null || projectId === null) return <Redirect href="/connect" />
    return (
        <AssistantScreen
            onClose={() => (router.canGoBack() ? router.back() : router.replace('/assistant'))}
        />
    )
}

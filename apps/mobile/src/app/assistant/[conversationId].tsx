import { Redirect, useLocalSearchParams, useRouter } from 'expo-router'

import { useApp } from '../../lib/state'
import { ConversationScreen } from '../../screens/ConversationScreen'

export default function Conversation() {
    const router = useRouter()
    const { connection, projectId } = useApp()
    const { conversationId } = useLocalSearchParams<{ conversationId: string }>()
    if (connection === null || projectId === null) return <Redirect href="/connect" />
    if (!conversationId) return <Redirect href="/assistant" />
    return (
        <ConversationScreen
            conversationId={conversationId}
            onClose={() => (router.canGoBack() ? router.back() : router.replace('/assistant'))}
        />
    )
}

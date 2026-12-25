import { Redirect, useLocalSearchParams, useRouter } from 'expo-router'

import { useApp } from '../../lib/state'
import { AssistantChatScreen } from '../../screens/AssistantChatScreen'
import { AssistantKeyScreen } from '../../screens/AssistantKeyScreen'

/** An account has its own conversations. An API key has none, and is told so first. */
export default function Assistant() {
    const router = useRouter()
    const { conversation, message } = useLocalSearchParams<{
        conversation?: string
        message?: string
    }>()
    const { connection, projectId } = useApp()
    if (connection === null || projectId === null) return <Redirect href="/connect" />
    const close = () => (router.canGoBack() ? router.back() : router.replace('/(tabs)'))
    return connection.credentials.kind === 'cookie' ? (
        <AssistantChatScreen
            onClose={close}
            initialConversationId={conversation ?? null}
            initialMessageId={message ?? null}
        />
    ) : (
        <AssistantKeyScreen onClose={close} />
    )
}

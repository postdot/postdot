import { Redirect, useRouter } from 'expo-router'

import { useApp } from '../../lib/state'
import { AssistantChatScreen } from '../../screens/AssistantChatScreen'
import { AssistantScreen } from '../../screens/AssistantScreen'

/** An account has its own conversations. An API key only reaches those shared in a project. */
export default function Assistant() {
    const router = useRouter()
    const { connection, projectId } = useApp()
    if (connection === null || projectId === null) return <Redirect href="/connect" />
    const close = () => (router.canGoBack() ? router.back() : router.replace('/(tabs)'))
    return connection.credentials.kind === 'cookie' ? (
        <AssistantChatScreen onClose={close} />
    ) : (
        <AssistantScreen onClose={close} />
    )
}

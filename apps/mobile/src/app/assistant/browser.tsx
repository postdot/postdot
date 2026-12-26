import { Redirect, useLocalSearchParams, useRouter } from 'expo-router'

import { useApp } from '../../lib/state'
import { AssistantBrowserScreen } from '../../screens/AssistantBrowserScreen'
import { AssistantKeyScreen } from '../../screens/AssistantKeyScreen'

/** The browser is signed in for the project, so only somebody signed in may look at it. */
export default function AssistantBrowser() {
    const router = useRouter()
    const { conversation } = useLocalSearchParams<{ conversation?: string }>()
    const { connection, projectId } = useApp()
    if (connection === null || projectId === null) return <Redirect href="/connect" />
    const close = () => (router.canGoBack() ? router.back() : router.replace('/(tabs)'))
    return connection.credentials.kind === 'cookie' ? (
        <AssistantBrowserScreen
            key={`${projectId}:${conversation ?? ''}`}
            projectId={projectId}
            conversationId={conversation ?? null}
            onClose={close}
        />
    ) : (
        <AssistantKeyScreen onClose={close} />
    )
}

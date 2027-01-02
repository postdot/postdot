import { Redirect, useLocalSearchParams, useRouter } from 'expo-router'

import { useApp } from '../../../lib/state'
import { AssistantKeyScreen } from '../../../screens/AssistantKeyScreen'
import { BotScreen } from '../../../screens/BotScreen'

export default function Bot() {
    const router = useRouter()
    const { botId, line } = useLocalSearchParams<{ botId: string; line?: string }>()
    const { connection, projectId } = useApp()
    if (connection === null || projectId === null) return <Redirect href="/connect" />
    const close = () => (router.canGoBack() ? router.back() : router.replace('/(tabs)'))
    if (connection.credentials.kind !== 'cookie') return <AssistantKeyScreen onClose={close} />
    const lineId = Number(line)
    return (
        <BotScreen
            botId={botId}
            lineId={Number.isInteger(lineId) && lineId > 0 ? lineId : null}
            onClose={close}
        />
    )
}

import { Redirect, useLocalSearchParams, useRouter } from 'expo-router'

import { useApp } from '../../../lib/state'
import { BotAboutScreen } from '../../../screens/BotAboutScreen'

export default function BotAbout() {
    const router = useRouter()
    const { botId } = useLocalSearchParams<{ botId: string }>()
    const { connection, projectId } = useApp()
    if (connection === null || projectId === null) return <Redirect href="/connect" />
    return (
        <BotAboutScreen
            botId={botId}
            onClose={() =>
                router.canGoBack()
                    ? router.back()
                    : router.replace({ pathname: '/bots/[botId]', params: { botId } })
            }
        />
    )
}

import { api } from '@/lib/api'
import { DailydevConnectionDialog } from '@/providers/dailydev/connection-dialog'

import type { ProviderConnectionProps } from '../contract'

export default function Connection(props: ProviderConnectionProps) {
    return (
        <DailydevConnectionDialog
            channel={props.channel}
            disabled={props.disabled}
            reconnect={props.reconnect}
            onLoadSquads={async (channelId, apiKey) => {
                const result = await api.listDailydevSquads(
                    props.channel.projectId,
                    channelId,
                    apiKey
                )
                return result.squads
            }}
            onConnect={async (channelId, input) => {
                await api.connectDailydevPublisher(props.channel.projectId, channelId, input)
                return props.onConnected()
            }}
        />
    )
}

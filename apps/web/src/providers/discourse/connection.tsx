import { api } from '@/lib/api'
import { DiscourseConnectionDialog } from '@/providers/discourse/connection-dialog'

import type { ProviderConnectionProps } from '../contract'

export default function Connection(props: ProviderConnectionProps) {
    return (
        <DiscourseConnectionDialog
            channel={props.channel}
            disabled={props.disabled}
            reconnect={props.reconnect}
            onConnect={async (channelId, input) => {
                await api.connectDiscoursePublisher(props.channel.projectId, channelId, input)
                return props.onConnected()
            }}
        />
    )
}

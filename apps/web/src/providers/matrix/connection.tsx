import { api } from '@/lib/api'
import { MatrixConnectionDialog } from '@/providers/matrix/connection-dialog'

import type { ProviderConnectionProps } from '../contract'

export default function Connection(props: ProviderConnectionProps) {
    return (
        <MatrixConnectionDialog
            channel={props.channel}
            disabled={props.disabled}
            reconnect={props.reconnect}
            onConnect={async (channelId, input) => {
                await api.connectMatrixPublisher(props.channel.projectId, channelId, input)
                return props.onConnected()
            }}
        />
    )
}

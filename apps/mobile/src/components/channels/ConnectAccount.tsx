import type { AccountKind } from '../../lib/channel-connect'
import { ConnectPanel } from './ConnectPanel'
import { HttpConnectPanel } from './HttpConnectPanel'

/** Connects what a channel publishes to: an account on a network, or an endpoint of one's own. */
export function ConnectAccount({
    channelId,
    account,
    onConnected,
}: {
    readonly channelId: string
    readonly account: AccountKind | null
    readonly onConnected: () => void
}) {
    if (account === null) return null
    return account.kind === 'http' ? (
        <HttpConnectPanel channelId={channelId} onConnected={onConnected} />
    ) : (
        <ConnectPanel channelId={channelId} network={account.network} onConnected={onConnected} />
    )
}

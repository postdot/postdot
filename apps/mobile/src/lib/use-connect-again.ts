import { useRouter } from 'expo-router'
import { useCallback } from 'react'

/** Opens Channels with the account of this channel ready to be connected again. */
export function useConnectAgain(): (channelId: string) => void {
    const router = useRouter()
    return useCallback(
        channelId => router.push({ pathname: '/channels', params: { connect: channelId } }),
        [router]
    )
}

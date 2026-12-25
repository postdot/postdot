import { useLocalSearchParams, useRouter } from 'expo-router'

import { FeedItemsScreen } from '../screens/FeedItemsScreen'

/** `?feedId=` names the feed, and `name` titles the page while it is read. */
export default function FeedItemsRoute() {
    const router = useRouter()
    const { feedId, name } = useLocalSearchParams<{ feedId?: string; name?: string }>()
    return <FeedItemsScreen feedId={feedId ?? ''} name={name ?? ''} onClose={() => router.back()} />
}

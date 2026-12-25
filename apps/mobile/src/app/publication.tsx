import { Redirect, useLocalSearchParams, useRouter } from 'expo-router'

import { useApp } from '../lib/state'
import { PublicationScreen } from '../screens/PublicationScreen'

export default function PublicationRoute() {
    const router = useRouter()
    const { connection, projectId } = useApp()
    const { publicationId } = useLocalSearchParams<{ publicationId?: string }>()
    if (connection === null || projectId === null) return <Redirect href="/connect" />
    if (publicationId === undefined) return <Redirect href="/planning" />
    return (
        <PublicationScreen
            key={publicationId}
            publicationId={publicationId}
            onClose={() => (router.canGoBack() ? router.back() : router.replace('/planning'))}
        />
    )
}

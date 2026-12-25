import { useLocalSearchParams, useRouter } from 'expo-router'

import { PublicationRemoteEditScreen } from '../screens/PublicationRemoteEditScreen'

function param(value: string | string[] | undefined): string {
    return Array.isArray(value) ? (value[0] ?? '') : (value ?? '')
}

export default function PublicationRemoteEditRoute() {
    const router = useRouter()
    const params = useLocalSearchParams<{
        publicationId?: string | string[]
        platform?: string | string[]
        channel?: string | string[]
        thread?: string | string[]
    }>()
    return (
        <PublicationRemoteEditScreen
            publicationId={param(params.publicationId)}
            platform={param(params.platform)}
            channel={param(params.channel)}
            thread={param(params.thread) === '1'}
            onClose={() => router.back()}
        />
    )
}

import { useLocalSearchParams, useRouter } from 'expo-router'

import { PublicationReviewLinksScreen } from '../screens/PublicationReviewLinksScreen'

function param(value: string | string[] | undefined): string {
    return Array.isArray(value) ? (value[0] ?? '') : (value ?? '')
}

export default function PublicationReviewLinksRoute() {
    const router = useRouter()
    const params = useLocalSearchParams<{
        publicationId?: string | string[]
        postId?: string | string[]
    }>()
    return (
        <PublicationReviewLinksScreen
            publicationId={param(params.publicationId)}
            postId={param(params.postId)}
            onClose={() => router.back()}
        />
    )
}

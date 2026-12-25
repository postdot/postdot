import { useLocalSearchParams, useRouter } from 'expo-router'

import { WebhookScreen } from '../screens/WebhookScreen'

/** `?webhookId=` edits one webhook; without it, this makes one. */
export default function WebhookRoute() {
    const router = useRouter()
    const { webhookId } = useLocalSearchParams<{ webhookId?: string }>()
    return <WebhookScreen webhookId={webhookId ?? null} onClose={() => router.back()} />
}

import { useLocalSearchParams, useRouter } from 'expo-router'

import { WebhookDeliveriesScreen } from '../screens/WebhookDeliveriesScreen'

/** `?webhookId=` names the webhook. */
export default function WebhookDeliveriesRoute() {
    const router = useRouter()
    const { webhookId } = useLocalSearchParams<{ webhookId?: string }>()
    return <WebhookDeliveriesScreen webhookId={webhookId ?? ''} onClose={() => router.back()} />
}

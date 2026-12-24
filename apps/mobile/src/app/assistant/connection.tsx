import { useLocalSearchParams, useRouter } from 'expo-router'

import { AssistantConnectionScreen } from '../../screens/AssistantConnectionScreen'

/** `?id=` changes one of the connections; without it, this adds one. */
export default function AssistantConnection() {
    const router = useRouter()
    const { id } = useLocalSearchParams<{ id?: string }>()
    return <AssistantConnectionScreen connectionId={id ?? null} onClose={() => router.back()} />
}

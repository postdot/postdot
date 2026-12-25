import { useLocalSearchParams, useRouter } from 'expo-router'

import { AssistantMemoryEditScreen } from '../../screens/AssistantMemoryEditScreen'

/** `?id=` edits one saved preference; without it, this adds one. */
export default function AssistantMemoryEdit() {
    const router = useRouter()
    const { id } = useLocalSearchParams<{ id?: string }>()
    return <AssistantMemoryEditScreen memoryId={id ?? null} onClose={() => router.back()} />
}

import { useRouter } from 'expo-router'

import { AssistantMemoryScreen } from '../../screens/AssistantMemoryScreen'

export default function AssistantMemory() {
    const router = useRouter()
    return <AssistantMemoryScreen onClose={() => router.back()} />
}

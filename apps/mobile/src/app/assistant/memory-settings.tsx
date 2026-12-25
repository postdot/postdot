import { useRouter } from 'expo-router'

import { AssistantMemorySettingsScreen } from '../../screens/AssistantMemorySettingsScreen'

export default function AssistantMemorySettings() {
    const router = useRouter()
    return <AssistantMemorySettingsScreen onClose={() => router.back()} />
}

import { useRouter } from 'expo-router'

import { AssistantSettingsScreen } from '../../screens/AssistantSettingsScreen'

export default function AssistantSettings() {
    const router = useRouter()
    return <AssistantSettingsScreen onClose={() => router.back()} />
}

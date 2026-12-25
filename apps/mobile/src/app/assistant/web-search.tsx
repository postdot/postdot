import { useRouter } from 'expo-router'

import { WebSearchSettingsScreen } from '../../screens/WebSearchSettingsScreen'

export default function AssistantWebSearch() {
    const router = useRouter()
    return <WebSearchSettingsScreen onClose={() => router.back()} />
}

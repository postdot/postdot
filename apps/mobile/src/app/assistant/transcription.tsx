import { useRouter } from 'expo-router'

import { TranscriptionSettingsScreen } from '../../screens/TranscriptionSettingsScreen'

export default function AssistantTranscription() {
    const router = useRouter()
    return <TranscriptionSettingsScreen onClose={() => router.back()} />
}

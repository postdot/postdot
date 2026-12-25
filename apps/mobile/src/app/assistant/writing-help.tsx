import { useRouter } from 'expo-router'

import { ComposerAssistSettingsScreen } from '../../screens/ComposerAssistSettingsScreen'

export default function AssistantWritingHelp() {
    const router = useRouter()
    return <ComposerAssistSettingsScreen onClose={() => router.back()} />
}

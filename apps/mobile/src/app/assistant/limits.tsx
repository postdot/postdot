import { useRouter } from 'expo-router'

import { AssistantLimitsScreen } from '../../screens/AssistantLimitsScreen'

export default function AssistantLimits() {
    const router = useRouter()
    return <AssistantLimitsScreen onClose={() => router.back()} />
}

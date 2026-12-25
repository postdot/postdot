import { useRouter } from 'expo-router'

import { AssistantBudgetsScreen } from '../../screens/AssistantBudgetsScreen'

export default function AssistantBudgets() {
    const router = useRouter()
    return <AssistantBudgetsScreen onClose={() => router.back()} />
}

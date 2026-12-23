import { useRouter } from 'expo-router'

import { AutomationsScreen } from '../screens/AutomationsScreen'

export default function AutomationsRoute() {
    const router = useRouter()
    return <AutomationsScreen onClose={() => router.back()} />
}

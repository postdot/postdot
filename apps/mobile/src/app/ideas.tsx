import { useRouter } from 'expo-router'

import { IdeasScreen } from '../screens/IdeasScreen'

export default function IdeasRoute() {
    const router = useRouter()
    return <IdeasScreen onClose={() => router.back()} />
}

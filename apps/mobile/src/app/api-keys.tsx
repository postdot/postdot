import { useRouter } from 'expo-router'

import { ApiKeysScreen } from '../screens/ApiKeysScreen'

export default function ApiKeysRoute() {
    const router = useRouter()
    return <ApiKeysScreen onClose={() => router.back()} />
}

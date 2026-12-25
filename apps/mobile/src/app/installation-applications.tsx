import { useRouter } from 'expo-router'

import { NetworkApplicationsScreen } from '../screens/NetworkApplicationsScreen'

export default function NetworkApplicationsRoute() {
    const router = useRouter()
    return <NetworkApplicationsScreen onClose={() => router.back()} />
}

import { useRouter } from 'expo-router'

import { BackupsScreen } from '../screens/BackupsScreen'

export default function BackupsRoute() {
    const router = useRouter()
    return <BackupsScreen onClose={() => router.back()} />
}

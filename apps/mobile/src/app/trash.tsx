import { useRouter } from 'expo-router'

import { TrashScreen } from '../screens/TrashScreen'

export default function TrashRoute() {
    const router = useRouter()
    return <TrashScreen onClose={() => router.back()} />
}

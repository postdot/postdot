import { useRouter } from 'expo-router'

import { NoticesScreen } from '../screens/NoticesScreen'

export default function NoticesRoute() {
    const router = useRouter()
    return <NoticesScreen onClose={() => router.back()} />
}

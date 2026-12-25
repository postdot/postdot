import { useRouter } from 'expo-router'

import { LinksPageScreen } from '../screens/LinksPageScreen'

export default function LinksPageRoute() {
    const router = useRouter()
    return <LinksPageScreen onClose={() => router.back()} />
}

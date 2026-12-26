import { useRouter } from 'expo-router'

import { ImportPostsScreen } from '../screens/ImportPostsScreen'

export default function ImportPostsRoute() {
    const router = useRouter()
    return <ImportPostsScreen onClose={() => router.back()} />
}

import { useRouter } from 'expo-router'

import { TagsScreen } from '../screens/TagsScreen'

export default function TagsRoute() {
    const router = useRouter()
    return <TagsScreen onClose={() => router.back()} />
}

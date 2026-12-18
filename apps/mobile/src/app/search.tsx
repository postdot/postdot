import { Redirect, useRouter } from 'expo-router'

import { useApp } from '../lib/state'
import { SearchScreen } from '../screens/SearchScreen'

export default function Search() {
    const router = useRouter()
    const { connection, projectId } = useApp()
    if (connection === null || projectId === null) return <Redirect href="/connect" />
    return (
        <SearchScreen
            onClose={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)'))}
        />
    )
}

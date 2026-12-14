import { useRouter } from 'expo-router'

import { ComposeScreen } from '../../screens/ComposeScreen'

export default function Compose() {
    const router = useRouter()
    return <ComposeScreen onCreated={() => router.navigate('/(tabs)')} />
}

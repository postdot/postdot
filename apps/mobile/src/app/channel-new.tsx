import { useRouter } from 'expo-router'

import { AddChannelScreen } from '../screens/AddChannelScreen'

export default function ChannelNewRoute() {
    const router = useRouter()
    return <AddChannelScreen onClose={() => router.back()} />
}

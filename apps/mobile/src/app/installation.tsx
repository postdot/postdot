import { useRouter } from 'expo-router'

import { InstallationScreen } from '../screens/InstallationScreen'

export default function InstallationRoute() {
    const router = useRouter()
    return <InstallationScreen onClose={() => router.back()} />
}

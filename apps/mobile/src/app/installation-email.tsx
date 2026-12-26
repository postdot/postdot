import { useRouter } from 'expo-router'

import { InstallationEmailScreen } from '../screens/InstallationEmailScreen'

export default function InstallationEmailRoute() {
    const router = useRouter()
    return <InstallationEmailScreen onClose={() => router.back()} />
}

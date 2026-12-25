import { useRouter } from 'expo-router'

import { InstallationSignInScreen } from '../screens/InstallationSignInScreen'

export default function InstallationSignInRoute() {
    const router = useRouter()
    return <InstallationSignInScreen onClose={() => router.back()} />
}

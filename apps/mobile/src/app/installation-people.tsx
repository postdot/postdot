import { useRouter } from 'expo-router'

import { InstallationPeopleScreen } from '../screens/InstallationPeopleScreen'

export default function InstallationPeopleRoute() {
    const router = useRouter()
    return <InstallationPeopleScreen onClose={() => router.back()} />
}

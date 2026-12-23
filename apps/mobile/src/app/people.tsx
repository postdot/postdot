import { useRouter } from 'expo-router'

import { PeopleScreen } from '../screens/PeopleScreen'

export default function PeopleRoute() {
    const router = useRouter()
    return <PeopleScreen onClose={() => router.back()} />
}

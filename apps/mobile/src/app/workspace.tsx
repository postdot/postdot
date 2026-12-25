import { useRouter } from 'expo-router'

import { WorkspaceScreen } from '../screens/WorkspaceScreen'

export default function WorkspaceRoute() {
    const router = useRouter()
    return <WorkspaceScreen onClose={() => router.back()} />
}

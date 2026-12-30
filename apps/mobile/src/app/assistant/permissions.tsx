import { useLocalSearchParams, useRouter } from 'expo-router'

import { AssistantPermissionsScreen } from '../../screens/AssistantPermissionsScreen'

export default function AssistantPermissions() {
    const router = useRouter()
    const { projectId } = useLocalSearchParams<{ projectId?: string }>()
    return (
        <AssistantPermissionsScreen projectId={projectId ?? null} onClose={() => router.back()} />
    )
}

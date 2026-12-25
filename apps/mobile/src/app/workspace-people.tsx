import { Redirect, useLocalSearchParams, useRouter } from 'expo-router'

import { WorkspacePeopleScreen } from '../screens/WorkspacePeopleScreen'

export default function WorkspacePeopleRoute() {
    const router = useRouter()
    const { workspaceId } = useLocalSearchParams<{ workspaceId?: string }>()
    if (workspaceId === undefined) return <Redirect href="/workspace" />
    return <WorkspacePeopleScreen workspaceId={workspaceId} onClose={() => router.back()} />
}

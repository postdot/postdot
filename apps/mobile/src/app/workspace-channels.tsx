import { Redirect, useLocalSearchParams, useRouter } from 'expo-router'

import { WorkspaceChannelsScreen } from '../screens/WorkspaceChannelsScreen'

export default function WorkspaceChannelsRoute() {
    const router = useRouter()
    const { workspaceId } = useLocalSearchParams<{ workspaceId?: string }>()
    if (workspaceId === undefined) return <Redirect href="/workspace" />
    return <WorkspaceChannelsScreen workspaceId={workspaceId} onClose={() => router.back()} />
}

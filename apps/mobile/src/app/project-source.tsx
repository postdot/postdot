import { Redirect, useLocalSearchParams, useRouter } from 'expo-router'

import { useApp } from '../lib/state'
import { ProjectSourceScreen } from '../screens/ProjectSourceScreen'

export default function ProjectSourceRoute() {
    const router = useRouter()
    const { projectId, sourceId } = useLocalSearchParams<{ projectId: string; sourceId: string }>()
    const project = useApp().projects.find(({ id }) => id === projectId)
    if (project === undefined) return <Redirect href="/connect" />
    return (
        <ProjectSourceScreen project={project} sourceId={sourceId} onClose={() => router.back()} />
    )
}

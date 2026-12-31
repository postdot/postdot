import { Redirect, useLocalSearchParams, useRouter } from 'expo-router'

import { useApp } from '../lib/state'
import { ProjectMethodsScreen } from '../screens/ProjectMethodsScreen'

export default function ProjectMethodsRoute() {
    const router = useRouter()
    const { projectId: asked } = useLocalSearchParams<{ projectId?: string }>()
    const { projects, projectId } = useApp()
    const project = projects.find(({ id }) => id === (asked ?? projectId))
    if (project === undefined) return <Redirect href="/connect" />
    return <ProjectMethodsScreen project={project} onClose={() => router.back()} />
}

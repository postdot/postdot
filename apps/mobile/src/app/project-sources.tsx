import { Redirect, useLocalSearchParams, useRouter } from 'expo-router'

import { useApp } from '../lib/state'
import { ProjectSourcesScreen } from '../screens/ProjectSourcesScreen'

/** `?projectId=` names another project than the one in front, as the page of a bot does. */
export default function ProjectSourcesRoute() {
    const router = useRouter()
    const { projectId: asked } = useLocalSearchParams<{ projectId?: string }>()
    const { projects, projectId } = useApp()
    const project = projects.find(({ id }) => id === (asked ?? projectId))
    if (project === undefined) return <Redirect href="/connect" />
    return <ProjectSourcesScreen project={project} onClose={() => router.back()} />
}

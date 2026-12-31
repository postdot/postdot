import { Redirect, useLocalSearchParams, useRouter } from 'expo-router'

import { useApp } from '../lib/state'
import { ProjectMethodScreen } from '../screens/ProjectMethodsScreen'

export default function ProjectMethodRoute() {
    const router = useRouter()
    const { projectId, method, correct } = useLocalSearchParams<{
        projectId: string
        method: string
        correct?: string
    }>()
    const project = useApp().projects.find(({ id }) => id === projectId)
    if (project === undefined) return <Redirect href="/connect" />
    return (
        <ProjectMethodScreen
            project={project}
            shown={method}
            correct={correct === '1'}
            onClose={() => router.back()}
        />
    )
}

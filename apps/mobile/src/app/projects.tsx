import { useRouter } from 'expo-router'

import { ProjectsScreen } from '../screens/ProjectsScreen'

export default function ProjectsRoute() {
    const router = useRouter()
    return <ProjectsScreen onClose={() => router.back()} />
}

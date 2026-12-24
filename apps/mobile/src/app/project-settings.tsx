import { useRouter } from 'expo-router'

import { ProjectSettingsScreen } from '../screens/ProjectSettingsScreen'

export default function ProjectSettingsRoute() {
    const router = useRouter()
    return <ProjectSettingsScreen onClose={() => router.back()} />
}

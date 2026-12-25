import { useRouter } from 'expo-router'

import { ProjectGuidelineLimitsScreen } from '../../screens/ProjectGuidelineLimitsScreen'

export default function AssistantGuidelineLimits() {
    const router = useRouter()
    return <ProjectGuidelineLimitsScreen onClose={() => router.back()} />
}

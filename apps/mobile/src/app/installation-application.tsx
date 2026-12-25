import { useLocalSearchParams, useRouter } from 'expo-router'

import { NetworkApplicationScreen } from '../screens/NetworkApplicationScreen'

/** `?applicationId=` edits one application; `?platform=` makes one for that network. */
export default function NetworkApplicationRoute() {
    const router = useRouter()
    const { applicationId, platform } = useLocalSearchParams<{
        applicationId?: string
        platform?: string
    }>()
    return (
        <NetworkApplicationScreen
            applicationId={applicationId ?? null}
            platform={platform ?? null}
            onClose={() => router.back()}
        />
    )
}

import { useLocalSearchParams, useRouter } from 'expo-router'

import { FullReportScreen } from '../screens/FullReportScreen'

export default function Report() {
    const router = useRouter()
    const { days, channelId } = useLocalSearchParams<{ days?: string; channelId?: string }>()
    return (
        <FullReportScreen
            days={days}
            channelId={channelId}
            onClose={() => (router.canGoBack() ? router.back() : router.replace('/performance'))}
        />
    )
}

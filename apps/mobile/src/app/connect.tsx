import { Redirect } from 'expo-router'

import { useApp } from '../lib/state'
import { ConnectScreen } from '../screens/ConnectScreen'

export default function Connect() {
    const { connection, projectId } = useApp()
    if (connection !== null && projectId !== null) return <Redirect href="/(tabs)" />
    return <ConnectScreen />
}

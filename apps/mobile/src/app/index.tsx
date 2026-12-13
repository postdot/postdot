import { Redirect } from 'expo-router'

import { useApp } from '../lib/state'

/** Entry route: a connected session lands on the tabs, everyone else connects. */
export default function Index() {
    const { connection, projectId } = useApp()
    if (connection !== null && projectId !== null) return <Redirect href="/(tabs)" />
    return <Redirect href="/connect" />
}

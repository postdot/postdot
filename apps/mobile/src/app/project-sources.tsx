import { Redirect, useLocalSearchParams } from 'expo-router'

/** The sources moved to the page of the Assistant and the bots: an address kept somewhere follows. */
export default function ProjectSourcesRoute() {
    const params = useLocalSearchParams<{ projectId?: string }>()
    return <Redirect href={{ pathname: '/project-bots', params }} />
}

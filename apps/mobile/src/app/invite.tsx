import { Redirect, useLocalSearchParams, useRouter } from 'expo-router'
import { useEffect, useMemo } from 'react'

import { holdLink, invitationOfRoute } from '../lib/join'
import { useApp } from '../lib/state'
import { InvitationScreen } from '../screens/InvitationScreen'

/** Where Studio's page of an invitation leads, `postdot://invite`. */
export default function InviteRoute() {
    const router = useRouter()
    const { connection } = useApp()
    const params = useLocalSearchParams<{
        server?: string
        token?: string
        invitationId?: string
        projectId?: string
    }>()
    const { server, token, invitationId, projectId } = params
    const link = useMemo(
        () => invitationOfRoute({ server, token, invitationId, projectId }),
        [server, token, invitationId, projectId]
    )
    const signedOut = connection === null
    useEffect(() => {
        // The session gate then leads to the page where somebody signs in, which reads it.
        if (signedOut && link !== null) holdLink(link)
    }, [signedOut, link])
    if (link === null) return <Redirect href="/" />
    if (signedOut) return null
    return (
        <InvitationScreen
            link={link}
            onClose={() => (router.canGoBack() ? router.back() : router.replace('/'))}
        />
    )
}

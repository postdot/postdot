import { Redirect, usePathname } from 'expo-router'
import { useEffect } from 'react'

import { useApp } from '../lib/state'

/**
 * Catch-all for incoming links the file routes do not name: a push tap
 * converted to the app scheme (`postdot:///dashboard/projects/...`) or a
 * web-shaped deep link. The path is validated by the app provider, which
 * keeps an actionable target for sign-in and opens the publication once
 * signed in; anything else simply lands on the default screen here.
 * Known screens still win — only unmatched paths reach this route.
 */
export default function DeepLinkCatchAll() {
    const pathname = usePathname()
    const { captureDeepLink } = useApp()
    useEffect(() => {
        if (pathname !== '') captureDeepLink(pathname)
    }, [pathname, captureDeepLink])
    return <Redirect href="/" />
}

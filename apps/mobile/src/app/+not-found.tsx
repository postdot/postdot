import { Redirect } from 'expo-router'

/**
 * Unmatched paths land on the home tab instead of the unmatched-route
 * screen. A push tap's web path is captured earlier by the catch-all
 * deep-link route (`[...deepLink]`), which validates it and keeps the
 * target across sign-in; this screen is the final fallback.
 */
export default function NotFound() {
    return <Redirect href="/" />
}

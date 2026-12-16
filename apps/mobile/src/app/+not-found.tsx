import { Redirect } from 'expo-router'

/**
 * Web deep links (for example a push notification tap converted to the
 * app scheme by the native handler) carry web paths with no matching
 * mobile route. Land on the home tab instead of the unmatched-route
 * screen; publication-level routing from a tap rides on the JS push
 * handlers in `src/lib/push.ts`.
 */
export default function NotFound() {
    return <Redirect href="/" />
}

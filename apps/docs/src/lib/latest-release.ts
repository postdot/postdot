/**
 * The newest published release, read from the releases page when the site builds
 * (`vite.config.ts`). Components name the version through this, never by hand.
 */
export const latestRelease = JSON.parse(import.meta.env.VITE_LATEST_RELEASE ?? '{}') as {
    version: string
    released: string | null
}

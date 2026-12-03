import type { api } from '@/lib/api'

export const defaultApplicationProvider = 'linkedin'
export const defaultHandleResolver = 'https://bsky.social'

export function readApplicationCallbacks(
    response: Awaited<ReturnType<typeof api.listProviderApplications>>
) {
    return {
        x: response.xCallbackUri,
        facebook: response.facebookCallbackUri,
        instagram: response.instagramCallbackUri,
        youtube: response.youtubeCallbackUri,
    }
}

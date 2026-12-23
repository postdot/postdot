import { mediaContentSource, mediaPreviewSource, type MobileCredentials } from '../lib/api'
import { SHOWCASE_ENABLED } from '../lib/showcase'
import { showcaseMediaSource } from './brand/showcase-media'
import type { PreviewPicture } from './PostPreview'

/** A file of the project, as a preview shows it: screen-wide, or whole when it has no copy. */
export function assetPicture(
    connection: { readonly serverUrl: string; readonly credentials: MobileCredentials },
    projectId: string,
    assetId: string,
    kind: PreviewPicture['kind'] = null
): PreviewPicture {
    if (SHOWCASE_ENABLED)
        return {
            id: assetId,
            kind,
            source: showcaseMediaSource(assetId) ?? {
                uri: `https://picsum.photos/seed/postdot-${encodeURIComponent(assetId)}/640/640`,
            },
        }
    const { serverUrl, credentials } = connection
    return {
        id: assetId,
        kind,
        source: mediaPreviewSource(serverUrl, credentials, projectId, assetId),
        fallback: mediaContentSource(serverUrl, credentials, projectId, assetId),
    }
}

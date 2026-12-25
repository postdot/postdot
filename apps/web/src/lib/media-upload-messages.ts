import { formatApiError } from '@/lib/api-error'
import { formatBytes } from '@/lib/format'
import { MediaVerificationError } from '@/lib/media-errors'
import type { PostdotMediaUploadPolicy } from '@/lib/postdot-media-upload'
import * as m from '@/paraglide/messages.js'

/** Why a file is refused before it is sent, with what would be accepted. */
export function mediaRestrictionMessage(
    file: { readonly name: string; readonly size: number | null } | undefined,
    policy: PostdotMediaUploadPolicy,
    locale: string
): string {
    if (file === undefined) return m.media_upload_rejected()
    if (file.size !== null && policy.maxFileSize !== null && file.size > policy.maxFileSize) {
        return m.media_upload_rejected_size({
            filename: file.name,
            size: formatBytes(policy.maxFileSize, locale),
        })
    }
    return m.media_upload_rejected_type({
        filename: file.name,
        types: policy.allowedContentTypes.map(mediaContentTypeLabel).join(', '),
    })
}

export function mediaContentTypeLabel(contentType: string): string {
    const subtype = contentType.split('/', 2)[1]
    return subtype === undefined ? contentType : subtype.toUpperCase()
}

/** Why an upload did not finish. */
export function mediaUploadErrorMessage(error: unknown): string {
    if (error instanceof MediaVerificationError) {
        if (error.detail === null) {
            return error.code === 'media_verification_failed'
                ? m.media_verification_failed()
                : m.media_verification_failed_code({ code: error.code })
        }
        return m.media_verification_failed_detail({ code: error.code, detail: error.detail })
    }
    if (error instanceof Error && error.message === 'media_verification_pending')
        return m.media_verification_pending()
    return formatApiError(error)
}

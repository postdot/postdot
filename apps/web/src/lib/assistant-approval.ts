import {
    isAssistantMemorySnapshot,
    isProjectGuidelineSnapshot,
    type ProjectGuidelineSnapshot,
    parseAssistantPublishedUrl,
    type AssistantApprovalSnapshot,
    type AssistantMemorySnapshot,
    type AssistantApprovalTarget,
} from '@postdot/core'

export const approvalPreviewLimit = 3

export interface ApprovalRequest {
    readonly name: string
    readonly arguments: Readonly<Record<string, unknown>>
    readonly snapshot?:
        | AssistantApprovalSnapshot
        | AssistantMemorySnapshot
        | ProjectGuidelineSnapshot
}

export interface ApprovalDetails {
    readonly snapshot: AssistantApprovalSnapshot
    /** The first targets, always shown. */
    readonly preview: readonly AssistantApprovalTarget[]
    /** Every target, listed in a disclosure when there are more than the preview shows. */
    readonly targets: readonly AssistantApprovalTarget[]
    readonly hidden: number
    readonly url?: string
    readonly canApprove: boolean
    /** Relative Studio path of the record under review, inside the pinned project. */
    readonly path: string
}

const recordId = /^[A-Za-z0-9_-]{1,100}$/

/**
 * Derives what the approval card shows from the snapshot the server captured before parking the
 * call (ADR-105). Nothing is resolved from mutable names or client caches; without a snapshot the
 * action can only be declined.
 */
export function loadApprovalDetails(approval: ApprovalRequest): ApprovalDetails | null {
    const snapshot = approval.snapshot
    // Memory cards render from their own snapshot (ADR-106).
    if (
        snapshot === undefined ||
        isAssistantMemorySnapshot(snapshot) ||
        isProjectGuidelineSnapshot(snapshot)
    )
        return null
    if (!recordId.test(snapshot.project.id)) return null
    const targets = snapshot.targets.filter(target => recordId.test(target.id))
    if (targets.length !== snapshot.targets.length) return null
    let canApprove = true
    let url: string | undefined
    let path: string
    switch (approval.name) {
        case 'create_draft':
            canApprove = (snapshot.channels?.length ?? 0) > 0
            path = 'posts'
            break
        case 'edit_draft':
            canApprove =
                snapshot.post !== undefined &&
                recordId.test(snapshot.post.id) &&
                targets.length > 0 &&
                (snapshot.summaryLines?.length ?? 0) > 0
            path = snapshot.post === undefined ? 'posts' : `posts/${snapshot.post.id}`
            break
        case 'attach_media':
            canApprove =
                snapshot.post !== undefined &&
                recordId.test(snapshot.post.id) &&
                (snapshot.media?.length ?? 0) > 0
            path = snapshot.post === undefined ? 'posts' : `posts/${snapshot.post.id}`
            break
        case 'cancel_post':
            canApprove =
                snapshot.post !== undefined &&
                recordId.test(snapshot.post.id) &&
                targets.some(target => target.state === 'scheduled')
            path = snapshot.post === undefined ? 'posts' : `posts/${snapshot.post.id}`
            break
        case 'duplicate_post':
            canApprove =
                snapshot.post !== undefined &&
                recordId.test(snapshot.post.id) &&
                (snapshot.channels?.length ?? 0) > 0
            path = snapshot.post === undefined ? 'posts' : `posts/${snapshot.post.id}`
            break
        case 'delete_post':
        case 'restore_post':
            canApprove = snapshot.post !== undefined && recordId.test(snapshot.post.id)
            path = snapshot.post === undefined ? 'posts' : `posts/${snapshot.post.id}`
            break
        case 'schedule_publications':
            canApprove = targets.length > 0 && typeof snapshot.scheduledAt === 'number'
            path = targets.length === 1 ? `publications/${targets[0]!.id}` : 'queue'
            break
        case 'create_bot':
            canApprove = snapshot.bot !== undefined
            path = 'overview'
            break
        case 'generate_image':
        case 'generate_video':
            canApprove = (snapshot.generation?.prompt ?? '') !== ''
            path = 'media'
            break
        case 'reply_to_comment':
            canApprove = targets.length === 1 && (snapshot.summaryLines?.length ?? 0) === 2
            path = 'inbox'
            break
        case 'mark_published': {
            // Mirrors the server rule: the requested URL must parse, and match what was pinned.
            const requested = parseAssistantPublishedUrl(approval.arguments.url)
            url = snapshot.url
            canApprove = targets.length === 1 && requested !== null && requested === snapshot.url
            path = targets.length === 1 ? `publications/${targets[0]!.id}` : 'queue'
            break
        }
        case 'tab_submit':
        case 'tab_click':
        case 'tab_press':
        case 'tab_open':
        case 'tab_type':
        case 'tab_upload':
        case 'browser_submit':
        case 'browser_click':
        case 'browser_press':
        case 'browser_type': {
            const browserSubmit = snapshot.browserSubmit
            url = browserSubmit?.url ?? snapshot.url
            canApprove = browserSubmit !== undefined
            path = targets.length === 1 ? `publications/${targets[0]!.id}` : 'queue'
            break
        }
        case 'create_tag':
        case 'rename_tag':
        case 'archive_tag':
            canApprove = targets.length > 0
            path = 'tags'
            break
        case 'assign_tags':
            canApprove = targets.length > 0
            path = targets.length === 1 ? `publications/${targets[0]!.id}` : 'queue'
            break
        case 'create_channel_set':
        case 'rename_channel_set':
        case 'delete_channel_set':
        case 'create_signature':
        case 'edit_signature':
        case 'delete_signature':
            canApprove = targets.length > 0
            path = 'channels'
            break
        case 'edit_design':
        case 'export_design':
            canApprove = targets.length > 0
            path = 'media'
            break
        case 'create_project':
            canApprove = targets.length > 0
            path = 'overview'
            break
        case 'create_client':
        case 'rename_client':
        case 'delete_client':
            canApprove = targets.length > 0
            // Clients belong to the workspace; the pinned project's settings show its client.
            path = 'settings'
            break
        case 'assign_client':
            // Clearing a client pins no target row; the project and the label carry the review.
            canApprove = true
            path = 'settings'
            break
        case 'add_source':
        case 'rename_source':
        case 'refresh_source':
        case 'remove_source':
        case 'restore_source':
        case 'set_source_ours':
            url = snapshot.url
            canApprove = targets.length > 0 || snapshot.sourceOurs !== undefined
            path = 'sources'
            break
        default:
            canApprove = targets.length > 0
            path = targets.length === 1 ? `publications/${targets[0]!.id}` : 'queue'
    }
    return {
        snapshot,
        preview: targets.slice(0, approvalPreviewLimit),
        targets,
        hidden: Math.max(0, targets.length - approvalPreviewLimit),
        ...(url === undefined ? {} : { url }),
        canApprove,
        path,
    }
}

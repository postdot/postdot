import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'

import { ChannelAvatar } from '@/components/identity-visuals'
import { api, type PublicationEditorState } from '@/lib/api'
import { channelValidationRefusal } from '@/lib/channel-validation-refusal'
import { useLanguage } from '@/lib/i18n'
import { projectQueryKeys } from '@/lib/project-query-keys'
import * as m from '@/paraglide/messages.js'

/**
 * What "Review required" means, and what a person does about it (ADR-103 §1, QA N5).
 *
 * A channel version is marked for review when it does not meet the channel's content rules, as it
 * was written or since they changed: it will not publish as it stands, and the notice says which
 * rule stops it. An approval policy is the other reason the product stops a
 * version: somebody else has to decide. Both name the channel they are about and give the one
 * next step — open that channel version, or ask the person who can approve.
 */
export function PublicationReviewNotice({
    editors,
    projectId,
}: {
    readonly editors: readonly PublicationEditorState[]
    readonly projectId: string
}) {
    useLanguage()
    const underReview = editors.filter(editor => editor.draft.reviewState === 'review_required')
    const publicationIds = new Set(editors.map(editor => editor.publication.id))
    const approvals = useQuery({
        queryKey: projectQueryKeys.publicationApprovals(projectId),
        queryFn: () => api.listPublicationApprovalRequests(projectId),
        staleTime: 30_000,
        // Nothing to ask for when no version waits on anybody.
        enabled: editors.length > 0,
    })
    const requests = (approvals.data?.requests ?? []).filter(request =>
        publicationIds.has(request.publicationId)
    )
    if (underReview.length === 0 && requests.length === 0) return null
    const otherApproverCount = approvals.data?.otherApproverCount ?? 0
    return (
        <div
            className="space-y-1 text-xs"
            data-publication-review-notice="true"
            role="group"
            aria-label={m.editor_target_review_required()}>
            {/* The state word the queue and the chips use, so the reason below reads as its
                answer instead of a remark about the post (QA N5). */}
            <p className="font-medium text-foreground">{m.editor_target_review_required()}</p>
            {underReview.map(editor => (
                <p key={editor.publication.id} className="flex flex-wrap items-baseline gap-x-2">
                    <span className="inline-flex items-center gap-1.5 font-medium">
                        <ChannelAvatar channel={editor.channel} size="xs" className="size-4" />
                        <span dir="auto">{editor.channel.name}</span>
                    </span>
                    <span className="text-muted-foreground">
                        {channelValidationRefusal(editor) ??
                            m.publication_review_content_rules_note()}
                    </span>
                    <Link
                        className="text-link hover:underline"
                        data-publication-review-link="true"
                        to="/dashboard/projects/$projectId/publications/$publicationId"
                        params={{
                            projectId,
                            publicationId: editor.publication.id,
                        }}>
                        {m.publication_review_open_channel()}
                    </Link>
                </p>
            ))}
            {requests.map(request => (
                <p key={request.id} className="flex flex-wrap items-baseline gap-x-2">
                    <span className="inline-flex items-center gap-1.5 font-medium">
                        {m.publication_review_approval_note()}
                    </span>
                    {request.canDecide ? (
                        <Link
                            className="text-link hover:underline"
                            data-publication-review-approve="true"
                            to="/dashboard/projects/$projectId/queue"
                            params={{ projectId }}
                            search={{ filter: undefined, sort: undefined, tagIds: undefined }}>
                            {m.publication_review_approve()}
                        </Link>
                    ) : (
                        <span className="text-muted-foreground">
                            {otherApproverCount > 0
                                ? m.publication_review_approver_hint()
                                : m.approval_requests_other_approver_note()}
                        </span>
                    )}
                </p>
            ))}
        </div>
    )
}

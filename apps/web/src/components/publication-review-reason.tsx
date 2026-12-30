import { useQuery } from '@tanstack/react-query'

import { api } from '@/lib/api'
import { channelValidationRefusal } from '@/lib/channel-validation-refusal'
import { projectQueryKeys } from '@/lib/project-query-keys'
import * as m from '@/paraglide/messages.js'

/** The rule the version does not meet, read when somebody points at the chip. */
export function PublicationReviewReason({
    projectId,
    publicationId,
}: {
    readonly projectId: string
    readonly publicationId: string
}) {
    const editor = useQuery({
        queryKey: projectQueryKeys.publicationEditor(projectId, publicationId),
        queryFn: () => api.getPublicationEditor(projectId, publicationId),
        staleTime: 30_000,
    })
    return (
        <span className="block">
            {(editor.data ? channelValidationRefusal(editor.data.editor) : null) ??
                m.publication_review_content_rules_note()}
        </span>
    )
}

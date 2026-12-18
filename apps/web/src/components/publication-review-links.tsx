import { Button } from '@postdot/ui/components/button'
import { ShareIcon } from '@solar-icons/react/linear/share'
import { lazy, Suspense, useState } from 'react'

import * as m from '@/paraglide/messages.js'

/**
 * One quiet action on a waiting request: share it with somebody who has no account.
 *
 * The button is part of the queue's first load; the dialog behind it arrives the
 * first time an editor opens it, so the form controls do not weigh on every visit.
 */

const PublicationReviewLinkDialog = lazy(() =>
    import('./publication-review-link-dialog').then(module => ({
        default: module.PublicationReviewLinkDialog,
    }))
)

export function PublicationReviewLinkAction({
    projectId,
    publicationId,
    requestId,
    timeZone,
}: {
    readonly projectId: string
    readonly publicationId: string
    readonly requestId: string
    readonly timeZone: string
}) {
    const [open, setOpen] = useState(false)
    const [hasOpened, setHasOpened] = useState(false)
    return (
        <>
            <Button
                className="text-muted-foreground hover:text-foreground"
                onClick={() => {
                    setHasOpened(true)
                    setOpen(true)
                }}
                size="sm"
                type="button"
                variant="ghost">
                <ShareIcon aria-hidden="true" className="size-3.5" />
                {m.approval_share_for_review()}
            </Button>
            {hasOpened ? (
                <Suspense fallback={null}>
                    <PublicationReviewLinkDialog
                        onOpenChange={setOpen}
                        open={open}
                        projectId={projectId}
                        publicationId={publicationId}
                        requestId={requestId}
                        timeZone={timeZone}
                    />
                </Suspense>
            ) : null}
        </>
    )
}

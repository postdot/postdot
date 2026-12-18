import { Button } from '@postdot/ui/components/button'
import { lazy, Suspense, useState } from 'react'

import * as m from '@/paraglide/messages.js'

import type { ReviewLinkDestination } from './publication-review-link-dialog'

/**
 * One quiet action to share a post with somebody who has no account.
 *
 * The button is part of the surface's first load; the dialog behind it arrives the
 * first time an editor opens it, so the form controls do not weigh on every visit.
 */

const PublicationReviewLinkDialog = lazy(() =>
    import('./publication-review-link-dialog').then(module => ({
        default: module.PublicationReviewLinkDialog,
    }))
)

export function PublicationReviewLinkAction({
    projectId,
    destinations,
    requestId,
    timeZone,
}: {
    readonly projectId: string
    readonly destinations: readonly ReviewLinkDestination[]
    /** Set when the link hangs on a pending approval request; omit to share the post alone. */
    readonly requestId?: string | null
    readonly timeZone: string
}) {
    const [open, setOpen] = useState(false)
    const [hasOpened, setHasOpened] = useState(false)
    if (destinations.length === 0) return null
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
                {m.approval_share_for_review()}
            </Button>
            {hasOpened ? (
                <Suspense fallback={null}>
                    <PublicationReviewLinkDialog
                        onOpenChange={setOpen}
                        open={open}
                        projectId={projectId}
                        destinations={destinations}
                        requestId={requestId ?? null}
                        timeZone={timeZone}
                    />
                </Suspense>
            ) : null}
        </>
    )
}

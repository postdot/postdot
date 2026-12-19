import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@postdot/ui/components/dialog'
import { lazy, Suspense } from 'react'

import type { WorkspaceClient } from '@/lib/api'
import { browserTimeZone } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

/**
 * The dialog behind the share action of a workspace client: a read-only
 * calendar or report page for the client group, for somebody without an
 * account. Loaded the first time a manager opens it, like the review dialog.
 */

const ShareLinksForm = lazy(() =>
    import('./share-links-form').then(module => ({
        default: module.ShareLinksForm,
    }))
)

export function ClientShareLinksDialog({
    client,
    workspaceId,
    open,
    onOpenChange,
}: {
    readonly client: WorkspaceClient | null
    readonly workspaceId: string
    readonly open: boolean
    readonly onOpenChange: (open: boolean) => void
}) {
    useLanguage()
    return (
        <Dialog onOpenChange={onOpenChange} open={open}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>{m.share_links_title()}</DialogTitle>
                </DialogHeader>
                <p className="text-sm text-muted-foreground" dir="auto">
                    {client === null ? '' : m.share_links_client_description({ name: client.name })}
                </p>
                {open && client !== null ? (
                    <Suspense fallback={null}>
                        <ShareLinksForm
                            scope={{
                                kind: 'client',
                                workspaceId,
                                clientId: client.id,
                            }}
                            timeZone={browserTimeZone()}
                        />
                    </Suspense>
                ) : null}
            </DialogContent>
        </Dialog>
    )
}

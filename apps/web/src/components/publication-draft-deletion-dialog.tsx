import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { TrashBinMinimalisticIcon } from '@solar-icons/react/linear/trash-bin-minimalistic'

import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

export function PublicationDraftDeletionDialog({
    onDelete,
    onOpenChange,
    open,
    pending,
    title,
    description,
    submitLabel,
}: {
    readonly onDelete: () => Promise<boolean>
    readonly onOpenChange: (open: boolean) => void
    readonly open: boolean
    readonly pending: boolean
    /** Overrides for the composer-draft discard, which is not a deletion. */
    readonly title?: string
    readonly description?: string
    readonly submitLabel?: string
}) {
    useLanguage()

    function handleDelete() {
        void onDelete().then(succeeded => {
            if (succeeded) onOpenChange(false)
        })
    }

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="max-w-md">
                <DialogHeader>
                    <DialogTitle>{title ?? m.queue_delete_draft_title()}</DialogTitle>
                    <DialogDescription>
                        {description ?? m.queue_delete_draft_description()}
                    </DialogDescription>
                </DialogHeader>

                <DialogFooter>
                    <Button
                        type="button"
                        variant="ghost"
                        onClick={() => onOpenChange(false)}
                        disabled={pending}>
                        {m.common_cancel()}
                    </Button>
                    <Button
                        type="button"
                        variant="destructive"
                        data-publication-draft-delete-confirm="true"
                        onClick={handleDelete}
                        disabled={pending}>
                        <TrashBinMinimalisticIcon aria-hidden="true" />
                        {pending
                            ? m.common_loading()
                            : (submitLabel ?? m.queue_delete_draft_submit())}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}

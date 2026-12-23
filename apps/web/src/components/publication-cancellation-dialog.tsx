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

export function PublicationCancellationDialog({
    onCancel,
    onOpenChange,
    open,
    pending,
}: {
    readonly onCancel: () => Promise<boolean>
    readonly onOpenChange: (open: boolean) => void
    readonly open: boolean
    readonly pending: boolean
}) {
    useLanguage()

    function handleCancel() {
        void onCancel().then(succeeded => {
            if (succeeded) onOpenChange(false)
        })
    }

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>{m.publication_cancel_title()}</DialogTitle>
                    <DialogDescription>{m.publication_cancel_description()}</DialogDescription>
                </DialogHeader>

                <DialogFooter>
                    <Button
                        type="button"
                        variant="ghost"
                        onClick={() => onOpenChange(false)}
                        disabled={pending}>
                        {m.post_cancel_all_keep()}
                    </Button>
                    <Button
                        type="button"
                        variant="destructive"
                        data-publication-cancel-confirm="true"
                        onClick={handleCancel}
                        disabled={pending}
                        aria-busy={pending}>
                        <TrashBinMinimalisticIcon aria-hidden="true" />
                        {m.publication_cancel_submit()}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}

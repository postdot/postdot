import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'

import * as m from '@/paraglide/messages.js'

import type { usePublicationPin } from './use-publication-pin'

export function PublicationPinDialog({
    pin,
    channel,
    thread,
}: {
    readonly pin: ReturnType<typeof usePublicationPin>
    readonly channel: string
    readonly thread: boolean
}) {
    const confirmation = pin.confirmation
    if (!confirmation) return null
    const unpin = confirmation.pinned
    return (
        <Dialog
            open
            onOpenChange={open => {
                if (!open) pin.close()
            }}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>
                        {unpin
                            ? m.publication_pin_unpin_action({ platform: pin.platform })
                            : m.publication_pin_action({ platform: pin.platform })}
                    </DialogTitle>
                    <DialogDescription>
                        {unpin
                            ? m.publication_pin_confirm_unpin({ channel })
                            : m.publication_pin_confirm_pin({ channel })}
                    </DialogDescription>
                </DialogHeader>
                {thread ? (
                    <p className="text-sm text-muted-foreground">{m.publication_pin_thread()}</p>
                ) : null}
                {!unpin && confirmation.replacesPrevious ? (
                    <p className="text-sm text-muted-foreground">{m.publication_pin_replace()}</p>
                ) : null}
                {pin.error ? (
                    <p role="alert" className="text-sm text-destructive-foreground">
                        {pin.error}
                    </p>
                ) : null}
                <DialogFooter>
                    <Button
                        type="button"
                        disabled={pin.pending || pin.uncertain}
                        onClick={() => void pin.confirm()}>
                        {unpin
                            ? m.publication_pin_unpin_action({ platform: pin.platform })
                            : m.publication_pin_action({ platform: pin.platform })}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}

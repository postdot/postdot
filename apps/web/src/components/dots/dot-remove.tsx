import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogClose,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { useNavigate } from '@tanstack/react-router'

import { useDotChange, type Dot } from '@/lib/dots'
import * as m from '@/paraglide/messages.js'

/** Asks before a bot is removed, with what goes away with it. */
export function RemoveDot({
    dot,
    open,
    onClose,
}: {
    readonly dot: Pick<Dot, 'id' | 'name'>
    readonly open: boolean
    readonly onClose: () => void
}) {
    const change = useDotChange(dot.id)
    const navigate = useNavigate()
    return (
        <Dialog open={open} onOpenChange={next => !next && onClose()}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>{m.dot_remove_title({ name: dot.name })}</DialogTitle>
                    <DialogDescription>{m.dot_remove_description()}</DialogDescription>
                </DialogHeader>
                {change.isError ? (
                    <p role="alert" className="text-sm text-destructive-foreground">
                        {m.dot_save_failed_label()}
                    </p>
                ) : null}
                <DialogFooter>
                    <DialogClose render={<Button variant="ghost" />}>
                        {m.common_cancel()}
                    </DialogClose>
                    <Button
                        variant="destructive"
                        disabled={change.isPending}
                        onClick={() =>
                            void change
                                .mutateAsync({ method: 'DELETE' })
                                .then(() => navigate({ to: '/dashboard/bots/new' }))
                                .catch(() => {})
                        }>
                        {m.dot_remove_button({ name: dot.name })}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}

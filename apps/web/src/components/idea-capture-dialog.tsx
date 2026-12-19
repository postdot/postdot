import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { Textarea } from '@postdot/ui/components/textarea'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'

import { api } from '@/lib/api'
import * as m from '@/paraglide/messages.js'

/**
 * Quick idea capture from anywhere in the project: press i (outside a text
 * field, like n for a new post), write one line, and it is saved as a
 * destination-less post. The dialog stays out of the way: saving closes it
 * where the person already is.
 */

function isEditableTarget(target: EventTarget | null) {
    return (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
            target instanceof HTMLInputElement ||
            target instanceof HTMLTextAreaElement ||
            target instanceof HTMLSelectElement)
    )
}

export function IdeaCaptureDialog({
    projectId,
    canEdit,
}: {
    readonly projectId: string | null
    readonly canEdit: boolean
}) {
    const [open, setOpen] = useState(false)
    const [text, setText] = useState('')
    const queryClient = useQueryClient()

    useEffect(() => {
        if (projectId === null || !canEdit) return
        function onKeyDown(event: globalThis.KeyboardEvent) {
            if (event.isComposing) return
            if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
            if (event.key.toLowerCase() !== 'i') return
            if (isEditableTarget(event.target)) return
            event.preventDefault()
            setOpen(true)
        }
        document.addEventListener('keydown', onKeyDown)
        return () => document.removeEventListener('keydown', onKeyDown)
    }, [canEdit, projectId])

    const capture = useMutation({
        mutationFn: (value: string) =>
            api.createIdea(projectId as string, {
                sourceContent: { body: { text: value, format: 'plain_text' as const }, media: [] },
            }),
        onSuccess: async () => {
            setText('')
            setOpen(false)
            await queryClient.invalidateQueries({ queryKey: ['project-ideas', projectId] })
        },
    })

    if (projectId === null || !canEdit) return null

    return (
        <Dialog
            open={open}
            onOpenChange={next => {
                setOpen(next)
                if (!next) setText('')
            }}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>{m.ideas_capture_label()}</DialogTitle>
                    <DialogDescription>{m.ideas_capture_placeholder()}</DialogDescription>
                </DialogHeader>
                <form
                    onSubmit={event => {
                        event.preventDefault()
                        const value = text.trim()
                        if (value.length > 0) capture.mutate(value)
                    }}>
                    <Textarea
                        autoFocus
                        value={text}
                        onChange={event => setText(event.target.value)}
                        placeholder={m.ideas_capture_placeholder()}
                        rows={3}
                    />
                    <DialogFooter className="mt-4">
                        <Button
                            type="button"
                            variant="ghost"
                            onClick={() => setOpen(false)}>
                            {m.common_cancel()}
                        </Button>
                        <Button type="submit" disabled={text.trim().length === 0 || capture.isPending}>
                            {m.ideas_capture_label()}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    )
}

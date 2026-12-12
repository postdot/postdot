import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { Field, FieldError, FieldLabel } from '@postdot/ui/components/field'
import { Input } from '@postdot/ui/components/input'
import { AddIcon } from '@solar-icons/react/linear/add'
import { useState, type FormEvent, type ReactNode, type RefObject } from 'react'

import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

interface ResourceCreationDialogProps {
    readonly children?: ReactNode
    /** Element focus returns to when the dialog closes. These dialogs open from state, not a
     * DialogTrigger, so Base UI has no trigger to return to on its own. */
    readonly finalFocusRef?: RefObject<HTMLElement | null>
    readonly id: string
    readonly label: string
    readonly maxLength: number
    readonly onOpenChange: (open: boolean) => void
    readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void
    readonly onValueChange: (value: string) => void
    readonly open: boolean
    readonly pending: boolean
    readonly placeholder: string
    readonly submitLabel: string
    readonly title: string
    readonly value: string
}

export function ResourceCreationDialog({
    children,
    finalFocusRef,
    id,
    label,
    maxLength,
    onOpenChange,
    onSubmit,
    onValueChange,
    open,
    pending,
    placeholder,
    submitLabel,
    title,
    value,
}: ResourceCreationDialogProps) {
    useLanguage()
    // Empty-name validation is inline, never the browser's native bubble
    // (onboarding-21): the form opts out of native validation and the
    // field says what is missing in the app's own words.
    const [attempted, setAttempted] = useState(false)
    const showError = attempted && value.trim() === ''
    const errorId = `${id}-error`

    function handleOpenChange(nextOpen: boolean) {
        if (!nextOpen) setAttempted(false)
        onOpenChange(nextOpen)
    }

    function handleSubmit(event: FormEvent<HTMLFormElement>) {
        if (value.trim() === '') {
            event.preventDefault()
            setAttempted(true)
            return
        }
        onSubmit(event)
    }

    return (
        <Dialog open={open} onOpenChange={handleOpenChange}>
            <DialogContent className="w-[calc(100%-2rem)] max-w-sm" finalFocus={finalFocusRef}>
                <DialogHeader>
                    <DialogTitle>{title}</DialogTitle>
                </DialogHeader>
                <form className="space-y-4" noValidate={true} onSubmit={handleSubmit}>
                    <Field className="gap-1.5">
                        <FieldLabel htmlFor={id}>{label}</FieldLabel>
                        <Input
                            id={id}
                            aria-describedby={showError ? errorId : undefined}
                            aria-invalid={showError || undefined}
                            autoFocus
                            maxLength={maxLength}
                            onChange={event => onValueChange(event.target.value)}
                            placeholder={placeholder}
                            value={value}
                        />
                        {showError ? (
                            <FieldError id={errorId}>{m.common_name_required()}</FieldError>
                        ) : null}
                    </Field>
                    {children}
                    <DialogFooter>
                        <Button
                            disabled={pending}
                            onClick={() => handleOpenChange(false)}
                            type="button"
                            variant="ghost">
                            {m.common_cancel()}
                        </Button>
                        <Button disabled={pending} type="submit">
                            <AddIcon aria-hidden="true" />
                            {submitLabel}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    )
}

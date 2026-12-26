import { Button } from '@postdot/ui/components/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@postdot/ui/components/field'
import { Input } from '@postdot/ui/components/input'
import { useState, type FormEvent, type ReactNode } from 'react'

import { api, formatApiError } from '@/lib/api'
import { isPasskeyPromptDismissed, isPasskeyUnavailable } from '@/lib/passkeys'
import * as m from '@/paraglide/messages.js'

/** Names a passkey, then lets the browser create it. */
export function PasskeyForm({
    initialName = '',
    actions,
    onAdded,
    onPending,
    onRefused,
}: {
    readonly initialName?: string
    /** Puts the submit button where the form is shown. A full-width button by default. */
    readonly actions?: (submit: ReactNode) => ReactNode
    readonly onAdded: () => Promise<void> | void
    readonly onPending?: (pending: boolean) => void
    /** True when the refusal was dealt with, so the form says nothing. */
    readonly onRefused?: (error: unknown) => boolean
}) {
    const [name, setName] = useState(initialName)
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)

    function wait(next: boolean) {
        setPending(next)
        onPending?.(next)
    }

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        if (name.trim() === '') {
            setError(m.passkeys_name_required())
            return
        }
        wait(true)
        setError(null)
        try {
            await api.addPasskey(name.trim())
            wait(false)
            await onAdded()
        } catch (caught) {
            wait(false)
            if (onRefused?.(caught) === true) return
            setError(
                isPasskeyPromptDismissed(caught)
                    ? m.passkeys_prompt_dismissed()
                    : isPasskeyUnavailable(caught)
                      ? m.passkeys_no_authenticator_message()
                      : formatApiError(caught)
            )
        }
    }

    const label = pending ? m.passkeys_waiting() : m.common_continue()
    return (
        <form className="grid gap-4" noValidate onSubmit={event => void submit(event)}>
            <Field>
                <FieldLabel htmlFor="passkey-name">{m.passkeys_name_label()}</FieldLabel>
                <Input
                    id="passkey-name"
                    autoComplete="off"
                    maxLength={60}
                    placeholder={m.passkeys_name_placeholder()}
                    value={name}
                    onChange={event => setName(event.target.value)}
                />
                <FieldDescription>{m.passkeys_name_hint()}</FieldDescription>
                {error ? <FieldError>{error}</FieldError> : null}
            </Field>
            {actions === undefined ? (
                <Button className="h-11 w-full" disabled={pending} size="lg" type="submit">
                    {label}
                </Button>
            ) : (
                actions(
                    <Button type="submit" disabled={pending}>
                        {label}
                    </Button>
                )
            )}
        </form>
    )
}

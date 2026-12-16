import { Button } from '@postdot/ui/components/button'
import { Field, FieldError, FieldLabel } from '@postdot/ui/components/field'
import { Input } from '@postdot/ui/components/input'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useId, useRef, useState, type FormEvent } from 'react'

import { AuthShell } from '@/components/auth-shell'
import { ApiError, api, formatApiError } from '@/lib/api'
import { passwordFieldError } from '@/lib/auth-validation'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

export const Route = createFileRoute('/reset-password')({
    validateSearch: (search: Record<string, unknown>) => ({
        error: typeof search.error === 'string' ? search.error : undefined,
        token: typeof search.token === 'string' ? search.token : undefined,
    }),
    component: ResetPasswordPage,
})

function ResetPasswordPage() {
    // Re-render when a lazily loaded locale catalog arrives.
    useLanguage()
    const navigate = useNavigate()
    const search = Route.useSearch()
    const passwordId = useId()
    const confirmationId = useId()
    const passwordInput = useRef<HTMLInputElement>(null)
    const confirmationInput = useRef<HTMLInputElement>(null)
    const [password, setPassword] = useState('')
    const [confirmation, setConfirmation] = useState('')
    const [pending, setPending] = useState(false)
    const [complete, setComplete] = useState(false)
    const [passwordError, setPasswordError] = useState<string | null>(null)
    const [confirmationError, setConfirmationError] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)
    const invalidLink = search.error !== undefined || search.token === undefined

    async function handleSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        setError(null)
        // Both fields state their own mistake at once, in the interface's language,
        // instead of leaving it to a browser bubble or one message for two fields.
        const invalidPassword = passwordFieldError(password, { choosing: true })
        const invalidConfirmation =
            invalidPassword !== undefined
                ? undefined
                : confirmation === ''
                  ? m.auth_password_required()
                  : password !== confirmation
                    ? m.auth_password_reset_mismatch()
                    : undefined
        setPasswordError(invalidPassword ?? null)
        setConfirmationError(invalidConfirmation ?? null)
        if (invalidPassword !== undefined) {
            passwordInput.current?.focus()
            return
        }
        if (invalidConfirmation !== undefined) {
            confirmationInput.current?.focus()
            return
        }
        if (search.token === undefined) return

        setPending(true)
        try {
            await api.resetPassword(search.token, password)
            setComplete(true)
        } catch (caughtError) {
            setError(
                caughtError instanceof ApiError && caughtError.status === 400
                    ? m.auth_password_reset_invalid_token()
                    : formatApiError(caughtError)
            )
        } finally {
            setPending(false)
        }
    }

    return (
        <AuthShell>
            <h1 className="font-heading text-3xl font-semibold tracking-tight">
                {complete
                    ? m.auth_password_reset_complete_title()
                    : invalidLink
                      ? m.auth_password_reset_invalid_title()
                      : m.auth_password_reset_new_title()}
            </h1>

            {complete ? (
                <>
                    <p className="mt-3 text-sm leading-6 text-muted-foreground">
                        {m.auth_password_reset_complete_description()}
                    </p>
                    <Button
                        className="mt-8 h-11 w-full rounded-lg"
                        onClick={() =>
                            void navigate({ to: '/login', search: { continue: undefined } })
                        }
                        size="lg">
                        {m.auth_sign_in_button()}
                    </Button>
                </>
            ) : invalidLink ? (
                <>
                    <p className="mt-3 text-sm leading-6 text-muted-foreground">
                        {m.auth_password_reset_invalid_description()}
                    </p>
                    <Button
                        className="mt-8 h-11 w-full rounded-lg"
                        onClick={() => void navigate({ to: '/forgot-password' })}
                        size="lg">
                        {m.auth_password_reset_request_again()}
                    </Button>
                </>
            ) : (
                <form
                    className="mt-8 grid gap-5"
                    noValidate
                    onSubmit={event => void handleSubmit(event)}>
                    <Field data-invalid={passwordError !== null || undefined}>
                        <FieldLabel htmlFor={passwordId}>{m.auth_password_new()}</FieldLabel>
                        <Input
                            aria-describedby={
                                passwordError !== null ? `${passwordId}-error` : undefined
                            }
                            aria-invalid={passwordError !== null || undefined}
                            autoComplete="new-password"
                            className="h-11 bg-surface-raised px-3.5"
                            id={passwordId}
                            maxLength={128}
                            ref={passwordInput}
                            required
                            type="password"
                            value={password}
                            onChange={event => {
                                setPassword(event.target.value)
                                setPasswordError(null)
                            }}
                        />
                        {passwordError !== null ? (
                            <FieldError id={`${passwordId}-error`}>{passwordError}</FieldError>
                        ) : null}
                    </Field>
                    <Field data-invalid={confirmationError !== null || undefined}>
                        <FieldLabel htmlFor={confirmationId}>
                            {m.auth_password_confirm()}
                        </FieldLabel>
                        <Input
                            aria-describedby={
                                confirmationError !== null ? `${confirmationId}-error` : undefined
                            }
                            aria-invalid={confirmationError !== null || undefined}
                            autoComplete="new-password"
                            className="h-11 bg-surface-raised px-3.5"
                            id={confirmationId}
                            maxLength={128}
                            ref={confirmationInput}
                            required
                            type="password"
                            value={confirmation}
                            onChange={event => {
                                setConfirmation(event.target.value)
                                setConfirmationError(null)
                            }}
                        />
                        {confirmationError !== null ? (
                            <FieldError id={`${confirmationId}-error`}>
                                {confirmationError}
                            </FieldError>
                        ) : null}
                    </Field>

                    {/* Reserved so the answer never moves the button that asked for it. */}
                    <div className="grid min-h-14 content-start">
                        {error !== null ? (
                            <p
                                className="rounded-[3px] bg-state-failed/10 px-3 py-2 text-sm text-state-failed shadow-field"
                                role="alert">
                                {error}
                            </p>
                        ) : null}
                    </div>

                    <Button className="h-11 w-full" disabled={pending} size="lg" type="submit">
                        {pending ? m.auth_working() : m.auth_password_reset_save()}
                    </Button>
                </form>
            )}
        </AuthShell>
    )
}

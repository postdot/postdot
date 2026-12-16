import { Button } from '@postdot/ui/components/button'
import { Field, FieldError, FieldLabel } from '@postdot/ui/components/field'
import { Input } from '@postdot/ui/components/input'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useId, useRef, useState, type FormEvent } from 'react'

import { AuthShell } from '@/components/auth-shell'
import { ApiError, api, formatApiError } from '@/lib/api'
import { emailFieldError } from '@/lib/auth-validation'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

export const Route = createFileRoute('/forgot-password')({ component: ForgotPasswordPage })

function ForgotPasswordPage() {
    // Re-render when a lazily loaded locale catalog arrives.
    useLanguage()
    const navigate = useNavigate()
    const emailId = useId()
    const emailInput = useRef<HTMLInputElement>(null)
    const [email, setEmail] = useState('')
    const [pending, setPending] = useState(false)
    const [submitted, setSubmitted] = useState(false)
    const [fieldError, setFieldError] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)

    async function handleSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        setError(null)
        // The field states its own mistake in the interface's language, so the
        // browser never raises its own bubble over a French or German page.
        const invalidEmail = emailFieldError(email)
        setFieldError(invalidEmail ?? null)
        if (invalidEmail !== undefined) {
            emailInput.current?.focus()
            return
        }
        setPending(true)

        try {
            await api.requestPasswordReset(email.trim(), `${window.location.origin}/reset-password`)
            setSubmitted(true)
        } catch (caughtError) {
            setError(
                caughtError instanceof ApiError && caughtError.code === 'RESET_PASSWORD_DISABLED'
                    ? m.auth_password_reset_unavailable()
                    : formatApiError(caughtError)
            )
        } finally {
            setPending(false)
        }
    }

    return (
        <AuthShell>
            <h1 className="font-heading text-3xl font-semibold tracking-tight">
                {m.auth_password_reset_title()}
            </h1>
            <p className="mt-3 text-sm leading-6 text-muted-foreground">
                {m.auth_password_reset_description()}
            </p>

            {submitted ? (
                <p
                    aria-live="polite"
                    className="mt-8 rounded-[3px] bg-muted px-4 py-3 text-sm leading-6"
                    role="status">
                    {m.auth_password_reset_requested()}
                </p>
            ) : (
                <form
                    className="mt-8 grid gap-5"
                    noValidate
                    onSubmit={event => void handleSubmit(event)}>
                    <Field data-invalid={fieldError !== null || undefined}>
                        <FieldLabel htmlFor={emailId}>{m.auth_email()}</FieldLabel>
                        <Input
                            aria-describedby={fieldError !== null ? `${emailId}-error` : undefined}
                            aria-invalid={fieldError !== null || undefined}
                            autoComplete="email"
                            className="h-11 bg-surface-raised px-3.5"
                            id={emailId}
                            ref={emailInput}
                            required
                            type="email"
                            value={email}
                            onChange={event => {
                                setEmail(event.target.value)
                                setFieldError(null)
                            }}
                        />
                        {fieldError !== null ? (
                            <FieldError id={`${emailId}-error`}>{fieldError}</FieldError>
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
                        {pending ? m.auth_working() : m.auth_password_reset_send()}
                    </Button>
                </form>
            )}

            <div className="mt-6 text-center">
                <Button
                    onClick={() => void navigate({ to: '/login', search: { continue: undefined } })}
                    size="sm"
                    variant="link">
                    {m.auth_back_to_sign_in()}
                </Button>
            </div>
        </AuthShell>
    )
}

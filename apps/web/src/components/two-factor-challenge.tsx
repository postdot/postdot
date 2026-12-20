import { Button } from '@postdot/ui/components/button'
import { Checkbox } from '@postdot/ui/components/checkbox'
import { Field, FieldDescription, FieldLabel } from '@postdot/ui/components/field'
import { Input } from '@postdot/ui/components/input'
import { useId, useState, type FormEvent } from 'react'

import { ApiError, formatApiError } from '@/lib/api-error'
import { authApi } from '@/lib/auth-api'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

type ChallengeMethod = 'app' | 'backup'

/**
 * Second sign-in step for an account with two-factor turned on. The password step already
 * opened a short two-factor session cookie; a correct code here turns it into a session.
 */
export function TwoFactorChallenge({
    onVerified,
    onCancel,
}: {
    readonly onVerified: () => void | Promise<void>
    readonly onCancel: () => void
}) {
    useLanguage()
    const formId = useId()
    const codeId = `two-factor-code-${formId}`
    const [method, setMethod] = useState<ChallengeMethod>('app')
    const [code, setCode] = useState('')
    const [trustDevice, setTrustDevice] = useState(false)
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const isApp = method === 'app'

    function switchMethod() {
        setMethod(isApp ? 'backup' : 'app')
        setCode('')
        setError(null)
    }

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        setError(null)
        setPending(true)
        try {
            if (isApp) {
                await authApi.verifyTwoFactorCode(code, { trustDevice })
            } else {
                await authApi.verifyTwoFactorBackupCode(code, { trustDevice })
            }
            await onVerified()
        } catch (caught) {
            setError(
                caught instanceof ApiError && (caught.status === 400 || caught.status === 401)
                    ? isApp
                        ? m.two_factor_error_code()
                        : m.two_factor_error_backup_code()
                    : formatApiError(caught)
            )
        } finally {
            setPending(false)
        }
    }

    return (
        <div>
            <h1 className="font-heading text-3xl font-semibold tracking-tight">
                {m.two_factor_challenge_title()}
            </h1>
            <p className="mt-3 text-sm leading-6 text-muted-foreground">
                {isApp
                    ? m.two_factor_challenge_app_description()
                    : m.two_factor_challenge_backup_description()}
            </p>

            <form className="mt-8 grid gap-5" onSubmit={event => void submit(event)}>
                <Field>
                    <FieldLabel htmlFor={codeId}>
                        {isApp ? m.two_factor_code_label() : m.two_factor_backup_code_label()}
                    </FieldLabel>
                    <Input
                        aria-invalid={error !== null || undefined}
                        autoComplete="one-time-code"
                        autoFocus
                        className="h-11 bg-surface-raised px-3.5 font-mono tracking-widest"
                        id={codeId}
                        inputMode={isApp ? 'numeric' : 'text'}
                        maxLength={isApp ? 6 : 32}
                        required
                        spellCheck={false}
                        value={code}
                        onChange={event => {
                            setCode(
                                isApp
                                    ? event.target.value.replace(/\D/gu, '').slice(0, 6)
                                    : event.target.value.trim()
                            )
                            setError(null)
                        }}
                    />
                    {isApp ? null : (
                        <FieldDescription>{m.two_factor_backup_code_hint()}</FieldDescription>
                    )}
                </Field>

                <label className="flex items-center gap-2 text-sm">
                    <Checkbox
                        checked={trustDevice}
                        onCheckedChange={checked => setTrustDevice(checked === true)}
                    />
                    {m.two_factor_trust_device()}
                </label>

                {error ? (
                    <div
                        aria-live="polite"
                        className="rounded-[3px] bg-state-failed/10 px-3 py-2 text-sm text-state-failed shadow-field"
                        role="alert">
                        {error}
                    </div>
                ) : null}

                <Button
                    className="h-11 w-full"
                    disabled={pending || (isApp ? code.length !== 6 : code.length === 0)}
                    size="lg"
                    type="submit">
                    {pending ? m.auth_working() : m.two_factor_challenge_submit()}
                </Button>
            </form>

            <div className="mt-6 flex flex-col items-center gap-3 text-sm">
                <button
                    className="font-medium text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline"
                    onClick={switchMethod}
                    type="button">
                    {isApp ? m.two_factor_use_backup_code() : m.two_factor_use_app()}
                </button>
                <button
                    className="font-medium text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline"
                    onClick={onCancel}
                    type="button">
                    {m.auth_back_to_sign_in()}
                </button>
            </div>
        </div>
    )
}

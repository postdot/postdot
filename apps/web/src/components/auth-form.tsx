import { Button } from '@postdot/ui/components/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@postdot/ui/components/field'
import { Input } from '@postdot/ui/components/input'
import { EyeIcon } from '@solar-icons/react/linear/eye'
import { EyeClosedIcon } from '@solar-icons/react/linear/eye-closed'
import {
    useEffect,
    useId,
    useRef,
    useState,
    type FormEvent,
    type ReactNode,
    type RefObject,
} from 'react'

import {
    emailFieldError,
    nameFieldError,
    passwordFieldError,
    type AuthFieldErrors,
} from '@/lib/auth-validation'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

export type AuthMode = 'sign-in' | 'sign-up'

export interface AuthFormValues {
    readonly name?: string
    readonly email: string
    readonly password: string
    readonly bootstrapToken?: string
}

interface AuthFormProps {
    /** Another way to sign in, shown under the form in sign-in mode. */
    readonly alternative?: ReactNode
    readonly beforeForm?: ReactNode
    /** Set when the last sign-in was refused for its email and password pair. */
    readonly credentialsRejected?: boolean
    readonly description?: string
    readonly emailReadOnly?: boolean
    readonly error?: string | null
    readonly initialEmail?: string
    readonly mode?: AuthMode
    readonly modeToggleLabels?: {
        readonly signIn: string
        readonly signUp: string
    }
    readonly onModeChange?: (mode: AuthMode) => void
    readonly onForgotPassword?: () => void
    readonly onSubmit: (values: AuthFormValues) => void | Promise<void>
    readonly pending?: boolean
    readonly showBootstrapToken?: boolean
    readonly showSetupAction?: boolean
    readonly title?: string
}

function focusField(ref: RefObject<HTMLInputElement | null>) {
    ref.current?.focus()
}

export function AuthForm({
    alternative,
    beforeForm,
    credentialsRejected = false,
    description,
    emailReadOnly = false,
    error = null,
    initialEmail = '',
    mode = 'sign-in',
    modeToggleLabels,
    onModeChange,
    onForgotPassword,
    onSubmit,
    pending = false,
    showBootstrapToken = false,
    showSetupAction = true,
    title,
}: AuthFormProps) {
    useLanguage()
    const formId = useId()
    const [name, setName] = useState('')
    const [email, setEmail] = useState(initialEmail)
    const [password, setPassword] = useState('')
    const [passwordVisible, setPasswordVisible] = useState(false)
    const [bootstrapToken, setBootstrapToken] = useState('')
    const [bootstrapTokenVisible, setBootstrapTokenVisible] = useState(false)
    const [fieldErrors, setFieldErrors] = useState<AuthFieldErrors>({})
    const nameInput = useRef<HTMLInputElement>(null)
    const emailInput = useRef<HTMLInputElement>(null)
    const passwordInput = useRef<HTMLInputElement>(null)
    const bootstrapTokenInput = useRef<HTMLInputElement>(null)
    const isSignUp = mode === 'sign-up'
    const requiresBootstrapToken = isSignUp && showBootstrapToken
    const nameId = `auth-name-${formId}`
    const emailId = `auth-email-${formId}`
    const passwordId = `auth-password-${formId}`
    const bootstrapTokenId = `auth-bootstrap-token-${formId}`
    const nameErrorId = `${nameId}-error`
    const emailErrorId = `${emailId}-error`
    const passwordErrorId = `${passwordId}-error`
    const bootstrapTokenErrorId = `${bootstrapTokenId}-error`
    const formErrorId = `auth-error-${formId}`
    const resolvedModeToggleLabels = modeToggleLabels ?? {
        signIn: m.auth_setup_postdot(),
        signUp: m.auth_back_to_sign_in(),
    }

    useEffect(() => {
        setName('')
        setPassword('')
        setPasswordVisible(false)
        setBootstrapToken('')
        setBootstrapTokenVisible(false)
        setFieldErrors({})
    }, [mode])

    function clearFieldError(field: keyof AuthFieldErrors) {
        setFieldErrors(current => {
            if (current[field] === undefined) return current
            const next = { ...current }
            delete next[field]
            return next
        })
    }

    function handleSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        // Every field states its own mistake at once, and the first one takes focus,
        // so a person corrects the form in one pass instead of one round trip per field.
        const nextErrors: AuthFieldErrors = {
            ...(isSignUp ? { name: nameFieldError(name) } : {}),
            email: emailFieldError(email),
            password: passwordFieldError(password, { choosing: isSignUp }),
            ...(requiresBootstrapToken && bootstrapToken.trim() === ''
                ? { bootstrapToken: m.auth_setup_invalid_bootstrap_token() }
                : {}),
        }
        const shownErrors = Object.fromEntries(
            Object.entries(nextErrors).filter(([, message]) => message !== undefined)
        ) as AuthFieldErrors
        setFieldErrors(shownErrors)

        if (shownErrors.name !== undefined) {
            focusField(nameInput)
            return
        }
        if (shownErrors.email !== undefined) {
            focusField(emailInput)
            return
        }
        if (shownErrors.password !== undefined) {
            focusField(passwordInput)
            return
        }
        if (shownErrors.bootstrapToken !== undefined) {
            focusField(bootstrapTokenInput)
            return
        }

        void onSubmit({
            ...(isSignUp ? { name } : {}),
            email,
            password,
            ...(requiresBootstrapToken ? { bootstrapToken } : {}),
        })
    }

    function handleModeChange(nextMode: AuthMode) {
        setPasswordVisible(false)
        setBootstrapTokenVisible(false)
        setFieldErrors({})
        onModeChange?.(nextMode)
    }

    const emailRejected = credentialsRejected || fieldErrors.email !== undefined
    const credentialsBlamed = credentialsRejected || fieldErrors.password !== undefined
    const emailDescribedBy =
        [
            fieldErrors.email !== undefined ? emailErrorId : null,
            credentialsRejected && error ? formErrorId : null,
        ]
            .filter(Boolean)
            .join(' ') || undefined
    const passwordDescribedBy =
        [
            fieldErrors.password !== undefined ? passwordErrorId : null,
            credentialsRejected && error ? formErrorId : null,
        ]
            .filter(Boolean)
            .join(' ') || undefined

    return (
        <div>
            <h1 className="font-heading text-3xl font-semibold tracking-tight">
                {title ?? (isSignUp ? m.auth_start_workspace_title() : m.auth_sign_in_title())}
            </h1>
            {description ? (
                <p className="mt-3 text-sm leading-6 text-muted-foreground">{description}</p>
            ) : null}

            {beforeForm}

            <form className="mt-8 grid gap-5" noValidate onSubmit={handleSubmit}>
                {isSignUp ? (
                    <Field data-invalid={fieldErrors.name !== undefined || undefined}>
                        <FieldLabel htmlFor={nameId}>{m.auth_name()}</FieldLabel>
                        <Input
                            aria-describedby={
                                fieldErrors.name !== undefined ? nameErrorId : undefined
                            }
                            aria-invalid={fieldErrors.name !== undefined || undefined}
                            autoComplete="name"
                            className="h-11 bg-surface-raised px-3.5"
                            id={nameId}
                            ref={nameInput}
                            required
                            value={name}
                            onChange={event => {
                                setName(event.target.value)
                                clearFieldError('name')
                            }}
                        />
                        {fieldErrors.name !== undefined ? (
                            <FieldError id={nameErrorId}>{fieldErrors.name}</FieldError>
                        ) : null}
                    </Field>
                ) : null}

                <Field data-invalid={emailRejected || undefined}>
                    <FieldLabel htmlFor={emailId}>{m.auth_email()}</FieldLabel>
                    <Input
                        aria-describedby={emailDescribedBy}
                        aria-invalid={emailRejected || undefined}
                        autoComplete="email"
                        className="h-11 bg-surface-raised px-3.5"
                        id={emailId}
                        readOnly={emailReadOnly}
                        ref={emailInput}
                        required
                        type="email"
                        value={email}
                        onChange={event => {
                            setEmail(event.target.value)
                            clearFieldError('email')
                        }}
                    />
                    {fieldErrors.email !== undefined ? (
                        <FieldError id={emailErrorId}>{fieldErrors.email}</FieldError>
                    ) : null}
                </Field>

                <Field data-invalid={credentialsBlamed || undefined}>
                    <FieldLabel htmlFor={passwordId}>{m.auth_password()}</FieldLabel>
                    <div className="relative">
                        <Input
                            aria-describedby={passwordDescribedBy}
                            aria-invalid={credentialsBlamed || undefined}
                            autoComplete={isSignUp ? 'new-password' : 'current-password'}
                            className="h-11 bg-surface-raised px-3.5 pe-10"
                            id={passwordId}
                            ref={passwordInput}
                            required
                            type={passwordVisible ? 'text' : 'password'}
                            value={password}
                            onChange={event => {
                                setPassword(event.target.value)
                                clearFieldError('password')
                            }}
                        />
                        <Button
                            aria-label={
                                passwordVisible ? m.auth_hide_password() : m.auth_show_password()
                            }
                            className="absolute top-1/2 end-1 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                            onClick={() => setPasswordVisible(value => !value)}
                            size="icon-sm"
                            type="button"
                            variant="ghost">
                            {passwordVisible ? (
                                <EyeClosedIcon aria-hidden="true" />
                            ) : (
                                <EyeIcon aria-hidden="true" />
                            )}
                        </Button>
                    </div>
                    {fieldErrors.password !== undefined ? (
                        <FieldError id={passwordErrorId}>{fieldErrors.password}</FieldError>
                    ) : null}
                </Field>

                {requiresBootstrapToken ? (
                    <Field data-invalid={fieldErrors.bootstrapToken !== undefined || undefined}>
                        <FieldLabel htmlFor={bootstrapTokenId}>
                            {m.auth_bootstrap_token()}
                        </FieldLabel>
                        <div className="relative">
                            <Input
                                aria-describedby={
                                    fieldErrors.bootstrapToken !== undefined
                                        ? bootstrapTokenErrorId
                                        : undefined
                                }
                                aria-invalid={fieldErrors.bootstrapToken !== undefined || undefined}
                                autoComplete="one-time-code"
                                className="h-11 bg-surface-raised px-3.5 pe-10"
                                id={bootstrapTokenId}
                                ref={bootstrapTokenInput}
                                required
                                type={bootstrapTokenVisible ? 'text' : 'password'}
                                value={bootstrapToken}
                                onChange={event => {
                                    setBootstrapToken(event.target.value)
                                    clearFieldError('bootstrapToken')
                                }}
                            />
                            <Button
                                aria-label={
                                    bootstrapTokenVisible
                                        ? m.auth_hide_bootstrap_token()
                                        : m.auth_show_bootstrap_token()
                                }
                                className="absolute top-1/2 end-1 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                                onClick={() => setBootstrapTokenVisible(value => !value)}
                                size="icon-sm"
                                type="button"
                                variant="ghost">
                                {bootstrapTokenVisible ? (
                                    <EyeClosedIcon aria-hidden="true" />
                                ) : (
                                    <EyeIcon aria-hidden="true" />
                                )}
                            </Button>
                        </div>
                        <FieldDescription>{m.auth_bootstrap_token_hint()}</FieldDescription>
                        {fieldErrors.bootstrapToken !== undefined ? (
                            <FieldError id={bootstrapTokenErrorId}>
                                {fieldErrors.bootstrapToken}
                            </FieldError>
                        ) : null}
                    </Field>
                ) : null}

                {!isSignUp && onForgotPassword ? (
                    <div className="-mt-3 flex justify-end">
                        <button
                            className="text-sm font-medium text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline"
                            onClick={onForgotPassword}
                            type="button">
                            {m.auth_forgot_password()}
                        </button>
                    </div>
                ) : null}

                <Button className="h-11 w-full" disabled={pending} size="lg" type="submit">
                    {pending
                        ? m.auth_working()
                        : isSignUp
                          ? m.auth_create_account_button()
                          : m.auth_sign_in_button()}
                </Button>

                {/*
                 * The message follows the button it answers, so a refusal appears
                 * without moving a field, the eye toggle or the primary action under
                 * the pointer that asked for it (ADR-103 §1, §6). Only what comes
                 * after it - another way in, a link - steps down.
                 */}
                {error ? (
                    <div
                        className="-mt-1 rounded-[3px] bg-state-failed/10 px-3 py-2 text-sm text-state-failed shadow-field"
                        id={formErrorId}
                        role="alert">
                        {error}
                    </div>
                ) : null}
            </form>

            {!isSignUp && alternative ? (
                <div className="mt-4 grid gap-4">
                    <div className="flex items-center gap-3 text-xs text-muted-foreground">
                        <span className="h-px flex-1 bg-border" />
                        {m.auth_or()}
                        <span className="h-px flex-1 bg-border" />
                    </div>
                    {alternative}
                </div>
            ) : null}

            {showSetupAction && onModeChange ? (
                <div className="mt-6 text-center text-sm">
                    <button
                        className="font-medium text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline"
                        onClick={() => handleModeChange(isSignUp ? 'sign-in' : 'sign-up')}
                        type="button">
                        {isSignUp
                            ? resolvedModeToggleLabels.signUp
                            : resolvedModeToggleLabels.signIn}
                    </button>
                </div>
            ) : null}
        </div>
    )
}

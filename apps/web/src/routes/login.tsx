import { Button } from '@postdot/ui/components/button'
import { FingerprintIcon } from '@solar-icons/react/linear/fingerprint'
import { LoginIcon } from '@solar-icons/react/linear/login'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { lazy, Suspense, useState } from 'react'

import { AuthForm, type AuthFormValues, type AuthMode } from '@/components/auth-form'
import { AuthShell } from '@/components/auth-shell'
import { api, ApiError, formatApiError } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import { isPasskeyPromptDismissed, passkeysSupported } from '@/lib/passkeys'
import * as m from '@/paraglide/messages.js'

// Loaded only after a password is accepted, to keep the sign-in page within its script budget.
const TwoFactorChallenge = lazy(() =>
    import('@/components/two-factor-challenge').then(module => ({
        default: module.TwoFactorChallenge,
    }))
)

interface SignInError {
    readonly message: string
    /** A refused email and password pair marks both fields, not the password alone. */
    readonly credentials: boolean
}

export const Route = createFileRoute('/login')({
    loader: async () => {
        try {
            return await api.getInstanceSetupStatus()
        } catch {
            // Login remains usable if the discovery endpoint is temporarily
            // unavailable; setup simply stays hidden until it can be confirmed.
            return {
                setupAvailable: false,
                bootstrapMode: 'claimed' as const,
                singleSignOn: null,
            }
        }
    },
    validateSearch: (
        search: Record<string, unknown>
    ): { readonly continue?: string; readonly error?: string } => ({
        continue:
            typeof search.continue === 'string' ? safeDashboardPath(search.continue) : undefined,
        // Set by Better Auth when the identity provider sign-in did not finish.
        ...(typeof search.error === 'string' ? { error: search.error.slice(0, 80) } : {}),
    }),
    component: LoginPage,
})

function LoginPage() {
    // Re-render when a lazily loaded locale catalog arrives.
    useLanguage()
    const navigate = useNavigate()
    const search = Route.useSearch()
    const invitationFlow = isOrganizationInvitationContinuation(search.continue)
    const [mode, setMode] = useState<AuthMode>('sign-in')
    const setupStatus = Route.useLoaderData()
    const [error, setError] = useState<SignInError | null>(() =>
        search.error === undefined
            ? null
            : {
                  message: m.sso_sign_in_failed({
                      provider: setupStatus.singleSignOn?.label ?? '',
                  }),
                  credentials: false,
              }
    )
    const [pending, setPending] = useState(false)
    const [twoFactorStep, setTwoFactorStep] = useState(false)

    async function handleSubmit({ name, email, password }: AuthFormValues) {
        setError(null)
        setPending(true)

        try {
            if (mode === 'sign-up') {
                await api.signUp(name ?? '', email, password)
            } else {
                const result = await api.signIn(email, password)
                if ('twoFactorRedirect' in result && result.twoFactorRedirect) {
                    setTwoFactorStep(true)
                    return
                }
            }
            await continueAfterAuthentication()
        } catch (caughtError) {
            // Better Auth answers a wrong email or password with 401; say so plainly and mark
            // both fields, because the pair is what failed, not the password alone.
            setError(
                mode === 'sign-in' && caughtError instanceof ApiError && caughtError.status === 401
                    ? { message: m.auth_invalid_credentials(), credentials: true }
                    : { message: formatApiError(caughtError), credentials: false }
            )
        } finally {
            setPending(false)
        }
    }

    async function handleSingleSignOn(providerId: string) {
        setError(null)
        setPending(true)
        try {
            const continuation = search.continue ?? '/dashboard'
            const { url } = await api.startSingleSignOn({
                providerId,
                callbackURL: continuation,
                errorCallbackURL:
                    search.continue === undefined
                        ? '/login'
                        : `/login?${new URLSearchParams({ continue: search.continue }).toString()}`,
            })
            window.location.assign(url)
        } catch (caughtError) {
            setError({ message: formatApiError(caughtError), credentials: false })
            setPending(false)
        }
    }

    async function handlePasskeySignIn() {
        setError(null)
        setPending(true)
        try {
            await api.signInWithPasskey()
            await continueAfterAuthentication()
        } catch (caughtError) {
            setError({
                credentials: false,
                message: isPasskeyPromptDismissed(caughtError)
                    ? m.passkeys_prompt_dismissed()
                    : caughtError instanceof ApiError && caughtError.status === 401
                      ? m.passkeys_sign_in_failed()
                      : formatApiError(caughtError),
            })
        } finally {
            setPending(false)
        }
    }

    function handleSetup() {
        setError(null)
        void navigate({ to: '/setup' })
    }

    function handleModeChange(nextMode: AuthMode) {
        setError(null)
        if (invitationFlow) {
            setMode(nextMode)
        } else {
            handleSetup()
        }
    }

    async function continueAfterAuthentication() {
        if (search.continue !== undefined) {
            window.location.assign(search.continue)
        } else {
            await navigate({ to: '/dashboard' })
        }
    }

    if (twoFactorStep) {
        return (
            <AuthShell>
                <Suspense fallback={null}>
                    <TwoFactorChallenge
                        onCancel={() => setTwoFactorStep(false)}
                        onVerified={continueAfterAuthentication}
                    />
                </Suspense>
            </AuthShell>
        )
    }

    return (
        <AuthShell>
            <AuthForm
                alternative={
                    passkeysSupported() || setupStatus.singleSignOn !== null ? (
                        <>
                            {setupStatus.singleSignOn !== null ? (
                                <Button
                                    className="h-11 w-full"
                                    disabled={pending}
                                    size="lg"
                                    type="button"
                                    variant="outline"
                                    onClick={() =>
                                        void handleSingleSignOn(
                                            setupStatus.singleSignOn!.providerId
                                        )
                                    }>
                                    <LoginIcon aria-hidden="true" />
                                    {m.sso_sign_in_with({
                                        provider: setupStatus.singleSignOn.label,
                                    })}
                                </Button>
                            ) : null}
                            {passkeysSupported() ? (
                                <Button
                                    className="h-11 w-full"
                                    disabled={pending}
                                    size="lg"
                                    type="button"
                                    variant="outline"
                                    onClick={() => void handlePasskeySignIn()}>
                                    <FingerprintIcon aria-hidden="true" />
                                    {m.passkeys_sign_in()}
                                </Button>
                            ) : null}
                        </>
                    ) : undefined
                }
                credentialsRejected={error?.credentials ?? false}
                description={invitationFlow ? m.auth_invitation_account_description() : undefined}
                error={error?.message ?? null}
                mode={mode}
                modeToggleLabels={
                    invitationFlow
                        ? {
                              signIn: m.auth_create_account_instead(),
                              signUp: m.auth_already_have_account(),
                          }
                        : undefined
                }
                onForgotPassword={
                    invitationFlow ? undefined : () => void navigate({ to: '/forgot-password' })
                }
                onModeChange={handleModeChange}
                onSubmit={handleSubmit}
                pending={pending}
                showSetupAction={invitationFlow || setupStatus.setupAvailable}
                title={invitationFlow && mode === 'sign-up' ? m.auth_join_postdot() : undefined}
            />
        </AuthShell>
    )
}

function isOrganizationInvitationContinuation(value: string | undefined) {
    if (value === undefined) return false

    try {
        const url = new URL(value, 'https://postdot.invalid')
        return (
            url.origin === 'https://postdot.invalid' &&
            ((url.pathname === '/invite' && url.searchParams.has('invitationId')) ||
                (url.pathname === '/dashboard/settings/access' &&
                    url.searchParams.has('organizationInvitation')))
        )
    } catch {
        return false
    }
}

function safeDashboardPath(value: string) {
    if (value.includes('\\')) return undefined

    try {
        const url = new URL(value, 'https://postdot.invalid')
        if (url.origin !== 'https://postdot.invalid') return undefined
        const path = url.pathname
        if (
            path === '/dashboard' ||
            path.startsWith('/dashboard/') ||
            path.startsWith('/invite') ||
            (path === '/oauth/consent' && url.searchParams.get('request_id') !== null) ||
            path === '/oauth/device'
        ) {
            return value
        }
        return undefined
    } catch {
        return undefined
    }
}

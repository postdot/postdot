import { Button } from '@postdot/ui/components/button'
import { FingerprintIcon } from '@solar-icons/react/linear/fingerprint'
import { LoginIcon } from '@solar-icons/react/linear/login'
import { PlayIcon } from '@solar-icons/react/linear/play'
import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'

import { InvitationInApp } from '@/components/app-hand-off'
import { AuthForm, type AuthFormValues, type AuthMode } from '@/components/auth-form'
import { AuthShell } from '@/components/auth-shell'
import { ApiError, formatApiError } from '@/lib/api-error'
import { signInWay, type SignInWay } from '@/lib/app-hand-off'
import { authApi } from '@/lib/auth-api'
import { useLanguage } from '@/lib/i18n'
import { passkeySignInFailureMessage, passkeysSupported } from '@/lib/passkeys'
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

async function readSetupStatus() {
    try {
        return await authApi.getInstanceSetupStatus()
    } catch {
        // Login remains usable if the discovery endpoint is temporarily unavailable; setup simply
        // stays hidden until it can be confirmed.
        return {
            setupAvailable: false,
            firstRun: false,
            demoMode: false,
            bootstrapMode: 'claimed' as const,
            singleSignOn: null,
            studioUrl: null,
        }
    }
}

export const Route = createFileRoute('/login')({
    loader: async () => {
        const status = await readSetupStatus()
        if (status.firstRun) throw redirect({ to: '/setup', replace: true })
        return status
    },
    validateSearch: (
        search: Record<string, unknown>
    ): {
        readonly continue?: string
        readonly error?: string
        readonly with?: SignInWay
    } => ({
        continue:
            typeof search.continue === 'string' ? safeDashboardPath(search.continue) : undefined,
        // Set by Better Auth when the identity provider sign-in did not finish.
        ...(typeof search.error === 'string' ? { error: search.error.slice(0, 80) } : {}),
        // The phone app asks for the way the person chose there, so they do not choose it twice.
        with: signInWay(search.with),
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
                await authApi.signUp(name ?? '', email, password)
            } else {
                const result = await authApi.signIn(email, password)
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
            const { url } = await authApi.startSingleSignOn({
                providerId,
                // Whole addresses: the provider comes back to the API, which may not serve Studio.
                callbackURL: `${window.location.origin}${continuation}`,
                errorCallbackURL: `${window.location.origin}/login${
                    search.continue === undefined
                        ? ''
                        : `?${new URLSearchParams({ continue: search.continue }).toString()}`
                }`,
            })
            window.location.assign(url)
        } catch (caughtError) {
            setError({ message: formatApiError(caughtError), credentials: false })
            setPending(false)
        }
    }

    async function handleDemo() {
        setError(null)
        setPending(true)
        try {
            // Loaded only on demand: the demo client stays out of the
            // anonymous sign-in bundle entirely.
            const { startDemoSession } = await import('@/lib/demo-api')
            await startDemoSession()
            await continueAfterAuthentication()
        } catch {
            setError({ credentials: false, message: m.demo_unavailable_message() })
            setPending(false)
        }
    }

    async function handlePasskeySignIn() {
        setError(null)
        setPending(true)
        try {
            await authApi.signInWithPasskey()
            await continueAfterAuthentication()
        } catch (caughtError) {
            setError({ credentials: false, message: passkeySignInFailureMessage(caughtError) })
        } finally {
            setPending(false)
        }
    }

    const startedWay = useRef(false)
    useEffect(() => {
        if (startedWay.current) return
        startedWay.current = true
        if (search.with === 'passkey' && passkeysSupported()) void handlePasskeySignIn()
        else if (search.with === 'sso' && setupStatus.singleSignOn !== null)
            void handleSingleSignOn(setupStatus.singleSignOn.providerId)
        // Once, for the way the address asked for.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])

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
            {invitationFlow ? (
                <div className="mb-5 space-y-2.5">
                    <p className="text-xs font-medium text-muted-foreground">
                        {m.auth_invitation_step_one_label()}
                    </p>
                    <div
                        className="grid grid-cols-2 gap-1 rounded-lg border border-border bg-surface-inset p-1"
                        role="tablist"
                        aria-label={m.auth_invitation_account_choice_label()}>
                        <button
                            type="button"
                            role="tab"
                            aria-selected={mode === 'sign-in'}
                            className={
                                mode === 'sign-in'
                                    ? 'cursor-pointer rounded-md bg-surface-raised px-3 py-1.5 text-sm font-medium text-foreground shadow-surface'
                                    : 'cursor-pointer rounded-md px-3 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground'
                            }
                            onClick={() => handleModeChange('sign-in')}>
                            {m.auth_sign_in_tab()}
                        </button>
                        <button
                            type="button"
                            role="tab"
                            aria-selected={mode === 'sign-up'}
                            className={
                                mode === 'sign-up'
                                    ? 'cursor-pointer rounded-md bg-surface-raised px-3 py-1.5 text-sm font-medium text-foreground shadow-surface'
                                    : 'cursor-pointer rounded-md px-3 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground'
                            }
                            onClick={() => handleModeChange('sign-up')}>
                            {m.auth_create_account_tab()}
                        </button>
                    </div>
                </div>
            ) : null}
            <AuthForm
                alternative={
                    passkeysSupported() ||
                    setupStatus.singleSignOn !== null ||
                    (setupStatus.demoMode && !invitationFlow) ? (
                        <>
                            {setupStatus.demoMode && !invitationFlow ? (
                                <Button
                                    className="h-11 w-full"
                                    disabled={pending}
                                    size="lg"
                                    type="button"
                                    onClick={() => void handleDemo()}>
                                    <PlayIcon aria-hidden="true" />
                                    {m.demo_try_button()}
                                </Button>
                            ) : null}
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
            {invitationFlow ? <InvitationInApp {...invitationOf(search.continue)} /> : null}
        </AuthShell>
    )
}

function invitationOf(continuation: string | undefined) {
    const { searchParams } = new URL(continuation ?? '', 'https://postdot.invalid')
    return {
        invitationId:
            searchParams.get('invitationId') ??
            searchParams.get('organizationInvitation') ??
            undefined,
        projectId: searchParams.get('projectId') ?? undefined,
    }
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
            path === '/oauth/device' ||
            path === '/app-sign-in' ||
            path === '/app-passkey'
        ) {
            return value
        }
        return undefined
    } catch {
        return undefined
    }
}

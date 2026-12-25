import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router'
import { useEffect, useState } from 'react'

import { AuthForm, type AuthFormValues } from '@/components/auth-form'
import { AuthShell } from '@/components/auth-shell'
import { ApiError, formatApiError } from '@/lib/api-error'
import { authApi } from '@/lib/auth-api'
import { useLanguage } from '@/lib/i18n'
import { formatMessageNumber } from '@/lib/message-number'
import * as m from '@/paraglide/messages.js'

export const Route = createFileRoute('/setup')({
    loader: async () => {
        const status = await authApi.getInstanceSetupStatus()
        if (!status.setupAvailable) {
            throw redirect({
                to: '/login',
                search: { continue: undefined },
                replace: true,
            })
        }
        return status
    },
    component: SetupPage,
})

/**
 * The setup token of a link printed by the installer. It travels after `#`, which a browser never
 * sends: no server or proxy writes it in its log.
 */
function tokenFromLink(): string {
    return new URLSearchParams(window.location.hash.slice(1)).get('token')?.trim() ?? ''
}

function SetupPage() {
    // Re-render when a lazily loaded locale catalog arrives.
    useLanguage()
    const navigate = useNavigate()
    const status = Route.useLoaderData()
    const tokenRequired = status.bootstrapMode === 'token_required'
    const [error, setError] = useState<string | null>(null)
    const [linkToken, setLinkToken] = useState(tokenFromLink)
    // Read once, then gone from the address: it must not stay in the history or in a screenshot.
    useEffect(() => {
        if (window.location.hash === '') return
        window.history.replaceState(
            window.history.state,
            '',
            window.location.pathname + window.location.search
        )
    }, [])
    const [pending, setPending] = useState(false)

    async function handleSubmit({ name, email, password, bootstrapToken }: AuthFormValues) {
        setError(null)
        setPending(true)

        try {
            if (tokenRequired) {
                await authApi.bootstrapInstance({
                    name: name ?? '',
                    email,
                    password,
                    bootstrapToken: linkToken === '' ? bootstrapToken : linkToken,
                })
            } else {
                await authApi.signUp(name ?? '', email, password)
            }
            await navigate({ to: '/dashboard', replace: true })
        } catch (caughtError) {
            if (caughtError instanceof ApiError && caughtError.code === 'invalid_bootstrap_token') {
                setError(m.auth_setup_invalid_bootstrap_token())
                // The link was of an older start: the field comes back to type the right one.
                setLinkToken('')
            } else if (
                caughtError instanceof ApiError &&
                (caughtError.code === 'already_claimed' ||
                    caughtError.code === 'FAILED_TO_CREATE_USER')
            ) {
                setError(m.auth_setup_unavailable())
            } else {
                setError(formatApiError(caughtError))
            }
        } finally {
            setPending(false)
        }
    }

    return (
        <AuthShell>
            <AuthForm
                beforeForm={
                    <ol
                        aria-label={m.auth_setup_steps_label()}
                        className="mt-6 grid gap-2 text-sm leading-6 text-muted-foreground">
                        {[
                            m.auth_setup_step_admin(),
                            m.auth_setup_step_close(),
                            m.auth_setup_step_invite(),
                        ].map((step, index) => (
                            <li key={step} className="flex gap-3">
                                <span className="w-4 shrink-0 font-medium text-foreground tabular-nums">
                                    {formatMessageNumber(index + 1)}
                                </span>
                                <span>{step}</span>
                            </li>
                        ))}
                    </ol>
                }
                description={m.auth_setup_administrator_description()}
                mode="sign-up"
                onSubmit={handleSubmit}
                pending={pending}
                showBootstrapToken={tokenRequired && linkToken === ''}
                showSetupAction={false}
                error={error}
            />
        </AuthShell>
    )
}

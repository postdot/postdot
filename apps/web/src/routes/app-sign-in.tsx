import { Button } from '@postdot/ui/components/button'
import { createFileRoute } from '@tanstack/react-router'
import { useState } from 'react'

import { AppHandOffPage, BackToApp, useBrowserSession } from '@/components/app-hand-off'
import { ApiError, formatApiError } from '@/lib/api-error'
import { appSignedInUrl, isAppChallenge, signInWay, type SignInWay } from '@/lib/app-hand-off'
import { authApi, type Session } from '@/lib/auth-api'
import * as m from '@/paraglide/messages.js'

/** Signs the phone app in with the account of this browser, once the person agrees (SPEC-015). */
export const Route = createFileRoute('/app-sign-in')({
    validateSearch: (
        search: Record<string, unknown>
    ): { readonly challenge?: string; readonly with?: SignInWay } => ({
        challenge: isAppChallenge(search.challenge) ? search.challenge : undefined,
        with: signInWay(search.with),
    }),
    component: AppSignInPage,
})

function AppSignInPage() {
    const { challenge, with: way } = Route.useSearch()
    return challenge === undefined ? (
        <AppHandOffPage
            title={m.app_sign_in_title()}
            description={m.app_sign_in_expired_message()}
        />
    ) : (
        <Approval challenge={challenge} way={way} />
    )
}

function Approval({
    challenge,
    way,
}: {
    readonly challenge: string
    readonly way: SignInWay | undefined
}) {
    const { session, signIn } = useBrowserSession(way)
    const [code, setCode] = useState<string | null>(null)
    if (session === null) return <AppHandOffPage title={m.app_sign_in_title()} />
    if (code !== null) return <BackToApp title={m.app_sign_in_title()} url={appSignedInUrl(code)} />
    return (
        <AskPerson challenge={challenge} session={session} onSignIn={signIn} onApproved={setCode} />
    )
}

function AskPerson({
    challenge,
    session,
    onSignIn,
    onApproved,
}: {
    readonly challenge: string
    readonly session: Session
    readonly onSignIn: () => void
    readonly onApproved: (code: string) => void
}) {
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)

    async function approve() {
        setError(null)
        setPending(true)
        try {
            onApproved((await authApi.approveAppSignIn(challenge)).code)
        } catch (caught) {
            if (caught instanceof ApiError && caught.status === 401) return onSignIn()
            setError(formatApiError(caught))
            setPending(false)
        }
    }

    return (
        <AppHandOffPage
            title={m.app_sign_in_title()}
            description={m.app_sign_in_description({ email: session.user.email })}>
            <Button
                className="h-11 w-full"
                disabled={pending}
                size="lg"
                type="button"
                onClick={() => void approve()}>
                {pending ? m.auth_working() : m.app_sign_in_approve_button()}
            </Button>
            <Button
                className="h-11 w-full"
                disabled={pending}
                size="lg"
                type="button"
                variant="ghost"
                onClick={onSignIn}>
                {m.app_sign_in_other_account_button()}
            </Button>
            {error === null ? null : (
                <p className="text-sm text-state-failed" role="alert">
                    {error}
                </p>
            )}
        </AppHandOffPage>
    )
}

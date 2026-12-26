import { Button } from '@postdot/ui/components/button'
import { useNavigate } from '@tanstack/react-router'
import { useCallback, useEffect, useState, type ReactNode } from 'react'

import { AuthShell } from '@/components/auth-shell'
import { appInvitationUrl, hasApp, type SignInWay } from '@/lib/app-hand-off'
import { authApi, type Session } from '@/lib/auth-api'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

/** The person signed in to this browser. Without one, signing in comes first and leads back here. */
export function useBrowserSession(way?: SignInWay) {
    const navigate = useNavigate()
    const [session, setSession] = useState<Session | null>(null)
    const goToSignIn = useCallback(
        (chosen?: SignInWay) => {
            const here = `${window.location.pathname}${window.location.search}`
            void navigate({
                to: '/login',
                search: { continue: here, ...(chosen === undefined ? {} : { with: chosen }) },
                replace: true,
            })
        },
        [navigate]
    )
    useEffect(() => {
        let live = true
        void authApi
            .getSession()
            .catch(() => null)
            .then(found => {
                if (!live) return
                if (found === null) goToSignIn(way)
                else setSession(found)
            })
        return () => {
            live = false
        }
    }, [goToSignIn, way])
    // Asked for by hand, so the way is chosen again there.
    const signIn = useCallback(() => goToSignIn(), [goToSignIn])
    return { session, signIn }
}

export function AppHandOffPage({
    title,
    description,
    children,
}: {
    readonly title: string
    readonly description?: string
    readonly children?: ReactNode
}) {
    useLanguage()
    return (
        <AuthShell>
            <h1 className="font-heading text-3xl font-semibold tracking-tight">{title}</h1>
            {description === undefined ? null : (
                <p className="mt-3 text-sm leading-6 text-muted-foreground">{description}</p>
            )}
            {children === undefined ? null : <div className="mt-8 grid gap-3">{children}</div>}
        </AuthShell>
    )
}

/** The browser goes back to the app by itself. When it does not, this button does it. */
export function BackToApp({ title, url }: { readonly title: string; readonly url: string }) {
    useEffect(() => window.location.assign(url), [url])
    return (
        <AppHandOffPage title={title} description={m.app_hand_off_return_message()}>
            <Button
                className="h-11 w-full"
                size="lg"
                type="button"
                onClick={() => window.location.assign(url)}>
                {m.app_hand_off_open_button()}
            </Button>
        </AppHandOffPage>
    )
}

/** On a phone, an invitation can go on in the app instead of in this page. */
export function InvitationInApp({
    token,
    invitationId,
    projectId,
}: {
    readonly token?: string
    readonly invitationId?: string
    readonly projectId?: string
}) {
    if (!hasApp(window.navigator.userAgent)) return null
    const url = appInvitationUrl(window.location.origin, { token, invitationId, projectId })
    return (
        <Button
            className="mt-3 h-11 w-full"
            size="lg"
            type="button"
            variant="outline"
            onClick={() => window.location.assign(url)}>
            {m.app_sign_in_approve_button()}
        </Button>
    )
}

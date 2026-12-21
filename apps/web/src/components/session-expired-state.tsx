import { Button } from '@postdot/ui/components/button'
import { LoginIcon } from '@solar-icons/react/linear/login'
import { ShieldWarningIcon } from '@solar-icons/react/linear/shield-warning'

import { currentStudioContinuation, loginPath } from '@/lib/auth-required'
import * as m from '@/paraglide/messages.js'

/**
 * The state a protected Studio page shows when its session has ended (GitHub #647).
 * Retrying cannot bring a session back, so the only action is the sign-in that returns
 * the person to the page they asked for.
 */
export function SessionExpiredState({
    layout = 'page',
}: {
    /** `page` owns the viewport. `inline` keeps the shell around a failed child route. */
    readonly layout?: 'page' | 'inline'
}) {
    const panel = (
        <div className="w-full max-w-md text-center">
            <div className="mx-auto mb-5 flex size-11 items-center justify-center rounded-full bg-state-failed/10 text-state-failed">
                <ShieldWarningIcon aria-hidden="true" className="size-5" />
            </div>
            <h1 className="font-heading text-2xl font-semibold">{m.session_expired_title()}</h1>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
                {m.session_expired_description()}
            </p>
            <Button className="mt-6" render={<a href={loginPath(currentStudioContinuation())} />}>
                <LoginIcon aria-hidden="true" />
                {m.session_expired_sign_in()}
            </Button>
        </div>
    )

    if (layout === 'inline') return <div className="flex justify-center px-4 py-12">{panel}</div>

    return (
        <main className="flex min-h-svh items-center justify-center bg-surface-canvas px-6 py-12 text-foreground">
            {panel}
        </main>
    )
}

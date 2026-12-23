import { Button } from '@postdot/ui/components/button'
import { cn } from '@postdot/ui/lib/utils'
import { InfoCircleIcon } from '@solar-icons/react/linear/info-circle'
import { RefreshIcon } from '@solar-icons/react/linear/refresh'

import { SessionExpiredState } from '@/components/session-expired-state'
import { isAuthenticationRequiredError } from '@/lib/auth-required'
import { isLostFile, useInterruptedLoadRecovery } from '@/lib/page-recovery'
import * as m from '@/paraglide/messages.js'

interface AppErrorStateProps {
    /** The failure the boundary caught, so an expired session asks for a sign-in. */
    readonly error?: unknown
    readonly reset: () => void
    /** Inside the dashboard frame: the menu stays, and only the page asks again. */
    readonly inFrame?: boolean
}

export function AppErrorState({ error, reset, inFrame = false }: AppErrorStateProps) {
    useInterruptedLoadRecovery(error, !inFrame)
    // A missing session never recovers by itself: reloading or retrying answers 401 again.
    if (isAuthenticationRequiredError(error)) return <SessionExpiredState />

    function retry() {
        reset()
        if (!inFrame || isLostFile(error)) window.location.reload()
    }

    return (
        <main
            className={cn(
                'flex items-center justify-center px-6 py-12 text-foreground',
                inFrame ? 'min-h-[60svh]' : 'min-h-svh bg-surface-canvas'
            )}>
            <div className="w-full max-w-md text-center">
                <div className="mx-auto mb-5 flex size-11 items-center justify-center rounded-full bg-state-failed/10 text-state-failed">
                    <InfoCircleIcon aria-hidden="true" className="size-5" />
                </div>
                <h1 className="font-heading text-2xl font-semibold">{m.common_error_title()}</h1>
                <p className="mt-2 text-sm leading-6 text-muted-foreground">
                    {m.common_error_description()}
                </p>
                <Button className="mt-6" onClick={retry}>
                    <RefreshIcon aria-hidden="true" />
                    {m.common_retry()}
                </Button>
            </div>
        </main>
    )
}

/** Unknown URLs land here with a way back instead of a bare router default. */
export function NotFoundState() {
    return (
        <main className="flex min-h-svh items-center justify-center bg-surface-canvas px-6 py-12 text-foreground">
            <div className="w-full max-w-md text-center">
                <div className="mx-auto mb-5 flex size-11 items-center justify-center rounded-full bg-state-failed/10 text-state-failed">
                    <InfoCircleIcon aria-hidden="true" className="size-5" />
                </div>
                <h1 className="font-heading text-2xl font-semibold">
                    {m.common_not_found_title()}
                </h1>
                <p className="mt-2 text-sm leading-6 text-muted-foreground">
                    {m.common_not_found_description()}
                </p>
                <Button className="mt-6" render={<a href="/" />}>
                    {m.common_not_found_link()}
                </Button>
            </div>
        </main>
    )
}

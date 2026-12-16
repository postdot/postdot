import { PostdotLogo } from '@postdot/ui/components/postdot-logo'
import { lazy, Suspense, type ReactNode } from 'react'

// Decorative, wide screens only: keep its icon set and example strings out of the
// anonymous entry closure that the footprint budget guards.
const AuthDispatchStage = lazy(() =>
    import('@/components/auth-dispatch-stage').then(module => ({
        default: module.AuthDispatchStage,
    }))
)

interface AuthShellProps {
    readonly children: ReactNode
}

export function AuthShell({ children }: AuthShellProps) {
    return (
        <div className="grid min-h-svh bg-background lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
            <main className="flex min-h-svh flex-col px-6 py-8 sm:px-10 lg:min-h-0 lg:px-16 lg:py-12">
                <BrandLockup />
                {/*
                 * The card starts where the centred column put it and grows
                 * downward: a refusal under the primary button steps over the
                 * other ways in instead of re-centring the card and moving the
                 * field, eye toggle and button the pointer just used
                 * (ADR-103 §1, §6).
                 */}
                <div className="flex flex-1 flex-col items-center pt-[17svh] pb-12">
                    <div className="w-full max-w-sm">{children}</div>
                </div>
            </main>

            <Suspense fallback={null}>
                <AuthDispatchStage />
            </Suspense>
        </div>
    )
}

function BrandLockup() {
    return (
        <div className="flex items-center gap-2.5">
            <PostdotLogo className="size-7" />
            <span className="font-heading text-lg font-semibold">Postdot</span>
        </div>
    )
}

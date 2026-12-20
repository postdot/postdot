import { Alert, AlertDescription, AlertTitle } from '@postdot/ui/components/alert'
import { Button } from '@postdot/ui/components/button'
import { useEffect, useState } from 'react'

import { authApi } from '@/lib/auth-api'
import * as m from '@/paraglide/messages.js'

/**
 * Non-intrusive notice shown in the authenticated shell while demo mode is
 * active. Renders nothing on ordinary installations.
 */
export function DemoModeBanner() {
    const [demoMode, setDemoMode] = useState(false)
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)

    useEffect(() => {
        let cancelled = false
        authApi
            .getInstanceSetupStatus()
            .then(status => {
                if (!cancelled) setDemoMode(status.demoMode)
            })
            .catch(() => undefined)
        return () => {
            cancelled = true
        }
    }, [])

    if (!demoMode) return null

    async function handleReset() {
        setError(null)
        setPending(true)
        try {
            const { resetDemoWorkspace } = await import('@/lib/demo-api')
            await resetDemoWorkspace()
            window.location.reload()
        } catch {
            setError(m.demo_reset_failed_message())
            setPending(false)
        }
    }

    return (
        <div className="px-4 pt-4 sm:px-6 lg:px-8">
            <Alert>
                <AlertTitle>{m.demo_mode_title()}</AlertTitle>
                <AlertDescription>
                    <span className="flex flex-wrap items-center gap-x-4 gap-y-2">
                        <span>{m.demo_mode_description()}</span>
                        <Button
                            disabled={pending}
                            onClick={() => void handleReset()}
                            size="sm"
                            type="button"
                            variant="outline">
                            {m.demo_reset_button()}
                        </Button>
                    </span>
                    {error !== null ? <span className="mt-1 block">{error}</span> : null}
                </AlertDescription>
            </Alert>
        </div>
    )
}

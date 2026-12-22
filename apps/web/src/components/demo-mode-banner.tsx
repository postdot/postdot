import { Button } from '@postdot/ui/components/button'
import { Popover, PopoverContent, PopoverTrigger } from '@postdot/ui/components/popover'
import { RefreshIcon } from '@solar-icons/react/linear/refresh'
import { useEffect, useState } from 'react'

import { authApi } from '@/lib/auth-api'
import * as m from '@/paraglide/messages.js'

/**
 * Compact header indicator shown in the top bar while demo mode is active.
 * Keeps demo context visible on every page without displacing page content,
 * and opens a small popover with the reset action. Renders nothing on
 * ordinary installations.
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
        <Popover>
            <PopoverTrigger
                render={
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        data-slot="demo-mode-trigger"
                        className="h-7 gap-1.5 rounded-full border-state-pending/35 bg-state-pending/10 px-2.5 text-xs font-medium text-foreground shadow-none hover:bg-state-pending/15"
                    />
                }>
                <span
                    aria-hidden="true"
                    className="size-1.5 shrink-0 rounded-full bg-state-pending"
                />
                <span>{m.demo_mode_title()}</span>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-72 space-y-3 p-4">
                <div className="space-y-1">
                    <p className="flex items-center gap-2 text-sm font-medium text-foreground">
                        <span
                            aria-hidden="true"
                            className="size-2 shrink-0 rounded-full bg-state-pending"
                        />
                        {m.demo_mode_title()}
                    </p>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                        {m.demo_mode_description()}
                    </p>
                </div>
                {error !== null ? (
                    <p role="alert" className="text-xs text-state-failed">
                        {error}
                    </p>
                ) : null}
                <Button
                    className="w-full"
                    disabled={pending}
                    onClick={() => void handleReset()}
                    size="sm"
                    type="button"
                    variant="outline">
                    <RefreshIcon aria-hidden="true" className="size-3.5" />
                    {m.demo_reset_button()}
                </Button>
            </PopoverContent>
        </Popover>
    )
}

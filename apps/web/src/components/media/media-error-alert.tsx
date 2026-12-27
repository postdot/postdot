import { Alert, AlertAction, AlertDescription, AlertTitle } from '@postdot/ui/components/alert'
import { Button } from '@postdot/ui/components/button'

import * as m from '@/paraglide/messages.js'

export function MediaErrorAlert({
    error,
    disabled,
    onRetry,
    onDismiss,
    className,
}: {
    readonly error: string | null
    readonly disabled: boolean
    readonly onRetry?: (() => void) | undefined
    readonly onDismiss?: (() => void) | undefined
    readonly className?: string
}) {
    if (error === null) return null
    const action = onRetry ?? onDismiss
    return (
        <Alert variant="destructive" className={className}>
            <AlertTitle>{m.media_action_failed()}</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
            {action ? (
                <AlertAction>
                    <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        disabled={disabled}
                        onClick={action}>
                        {onRetry ? m.common_retry() : m.common_dismiss()}
                    </Button>
                </AlertAction>
            ) : null}
        </Alert>
    )
}

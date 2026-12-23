import { Button } from '@postdot/ui/components/button'
import { cn } from '@postdot/ui/lib/utils'
import { InfoCircleIcon } from '@solar-icons/react/linear/info-circle'
import { RefreshIcon } from '@solar-icons/react/linear/refresh'

import { EmptyState } from '@/components/empty-state'
import * as m from '@/paraglide/messages.js'

export function QueryErrorState({
    className,
    onRetry,
    title,
    description,
}: {
    readonly className?: string
    readonly onRetry: () => void
    readonly title?: string
    readonly description?: string
}) {
    return (
        <EmptyState
            action={
                <Button onClick={onRetry} size="sm" variant="ghost">
                    <RefreshIcon aria-hidden="true" />
                    {m.common_retry()}
                </Button>
            }
            className={className}
            description={description ?? m.common_error_description()}
            icon={<InfoCircleIcon aria-hidden="true" className="size-5 text-state-failed" />}
            layout="compact"
            title={title ?? m.common_error_title()}
        />
    )
}

/**
 * A list inside a page or a dialog that could not be read. An empty list is a statement, "there
 * is none", so a failed read never falls through to it.
 */
export function ListErrorNote({
    className,
    onRetry,
}: {
    readonly className?: string
    readonly onRetry: () => void
}) {
    return (
        <div
            role="alert"
            className={cn('flex flex-wrap items-center gap-x-3 gap-y-1 text-sm', className)}>
            <p className="text-state-failed">{m.common_list_error_message()}</p>
            <Button onClick={onRetry} size="sm" type="button" variant="ghost">
                <RefreshIcon aria-hidden="true" />
                {m.common_retry()}
            </Button>
        </div>
    )
}

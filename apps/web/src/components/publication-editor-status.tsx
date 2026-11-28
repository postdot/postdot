import { cn } from '@postdot/ui/lib/utils'
import { DangerTriangleIcon } from '@solar-icons/react/linear/danger-triangle'
import { InfoCircleIcon } from '@solar-icons/react/linear/info-circle'

export type PublicationEditorSaveState = 'saved' | 'saving' | 'local_only' | 'conflict' | 'error'

export function PublicationEditorStatus({
    message,
    passive = false,
    saveState,
}: {
    readonly passive?: boolean
    readonly message: string | null
    readonly saveState: PublicationEditorSaveState
}) {
    if (!message) return null
    const failed = saveState === 'error'
    if (passive && !failed) {
        return (
            <p
                data-publication-editor-message="true"
                data-passive-update="true"
                role="status"
                className="mt-3 px-1 text-xs leading-5 break-words text-muted-foreground">
                {message}
            </p>
        )
    }
    return (
        <div
            data-publication-editor-message="true"
            role={failed ? 'alert' : 'status'}
            className={cn(
                'mt-4 flex min-w-0 items-start gap-2.5 rounded-lg border border-border bg-surface-raised px-3 py-2.5 text-sm',
                failed ? 'text-state-failed' : 'text-muted-foreground'
            )}>
            {failed ? (
                <DangerTriangleIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            ) : (
                <InfoCircleIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            )}
            <p className="min-w-0 flex-1 break-words leading-5">{message}</p>
        </div>
    )
}

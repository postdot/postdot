import { Button } from '@postdot/ui/components/button'
import { Tooltip, TooltipTrigger, TooltipContent } from '@postdot/ui/components/tooltip'
import { cn } from '@postdot/ui/lib/utils'
import { DangerTriangleIcon } from '@solar-icons/react/linear/danger-triangle'
import { InfoCircleIcon } from '@solar-icons/react/linear/info-circle'

import type { PublicationEditorSaveState } from '@/components/publication-editor-sidebar'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

interface PublicationEditorStatusProps {
    readonly passive?: boolean
    readonly message: string | null
    readonly saveState: PublicationEditorSaveState
    readonly onReviewConflict: () => void
    readonly onCheckServer?: () => void
    readonly checkingServer?: boolean
    readonly checkServerDisabled?: boolean
}

export function PublicationEditorStatus({
    message,
    passive = false,
    saveState,
    onReviewConflict,
    onCheckServer,
    checkingServer = false,
    checkServerDisabled = false,
}: PublicationEditorStatusProps) {
    useLanguage()
    const needsAttention = saveState === 'error' || saveState === 'conflict'
    if (message !== null && passive && !needsAttention) {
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
        <>
            {message ? (
                <div
                    data-publication-editor-message="true"
                    role={needsAttention ? 'alert' : 'status'}
                    className={cn(
                        'mt-4 flex min-w-0 flex-wrap items-start gap-2.5 rounded-lg border border-border bg-surface-raised px-3 py-2.5 text-sm',
                        needsAttention ? 'text-state-failed' : 'text-muted-foreground'
                    )}>
                    {needsAttention ? (
                        <DangerTriangleIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                    ) : (
                        <InfoCircleIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                    )}
                    <p className="min-w-0 flex-1 basis-48 break-words leading-5">{message}</p>
                    {onCheckServer ? (
                        <Button
                            size="sm"
                            variant="secondary"
                            onClick={onCheckServer}
                            disabled={checkServerDisabled}
                            aria-busy={checkingServer}>
                            {checkingServer ? m.realtime_refreshing() : m.editor_check_server()}
                        </Button>
                    ) : null}
                    {saveState === 'conflict' ? (
                        <Button size="sm" variant="secondary" onClick={onReviewConflict}>
                            {m.editor_review_conflict()}
                        </Button>
                    ) : null}
                </div>
            ) : null}
        </>
    )
}

export function PublicationEditorSaveIndicator({
    state,
    pendingApply = false,
    notApplied = false,
    compactOnMobile = false,
}: {
    readonly state: PublicationEditorSaveState
    /** The edits are kept but not yet applied to what will be published (audit D2). */
    readonly pendingApply?: boolean
    /** Nothing was edited; the channels were simply never applied (ISSUE-217). */
    readonly notApplied?: boolean
    readonly compactOnMobile?: boolean
}) {
    useLanguage()
    const label =
        state === 'saved'
            ? notApplied
                ? m.editor_not_applied()
                : pendingApply
                  ? m.editor_draft_kept()
                  : m.editor_saved()
            : state === 'saving'
              ? m.editor_saving()
              : state === 'rebasing'
                ? m.editor_rebasing()
                : state === 'local_only'
                  ? m.editor_local_recovery()
                  : state === 'conflict'
                    ? m.editor_conflict()
                    : m.editor_save_failed()

    return (
        <Tooltip>
            <TooltipTrigger
                render={
                    <div
                        aria-label={label}
                        className="flex items-center gap-2 text-xs font-medium text-muted-foreground"
                        role="status">
                        <span
                            className={
                                compactOnMobile ? 'max-w-28 truncate sm:max-w-none' : undefined
                            }>
                            {label}
                        </span>
                    </div>
                }
            />
            <TooltipContent>{label}</TooltipContent>
        </Tooltip>
    )
}

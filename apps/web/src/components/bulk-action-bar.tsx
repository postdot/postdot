import { Button } from '@postdot/ui/components/button'
import { ButtonGroup } from '@postdot/ui/components/button-group'
import { Tooltip, TooltipTrigger, TooltipContent } from '@postdot/ui/components/tooltip'
import { cn } from '@postdot/ui/lib/utils'
import type { ReactNode } from 'react'

export type BulkActionVariant =
    | 'default'
    | 'outline'
    | 'secondary'
    | 'ghost'
    | 'destructive'
    | 'link'

export interface BulkAction {
    readonly id: string
    readonly label: string
    readonly icon?: ReactNode
    readonly variant?: BulkActionVariant
    readonly disabled?: boolean
    readonly disabledReason?: string
    readonly onSelect: () => void
}

export function BulkActionBar({
    actions,
    allSelected = false,
    ariaLabel,
    clearLabel,
    className,
    leadingContent,
    onClear,
    onToggleAll,
    quietWhenEmpty = false,
    selectedCount,
    selectionSummary,
    showActions = true,
    showClearSelection = false,
    toggleAllLabel,
}: {
    readonly actions?: readonly BulkAction[]
    readonly allSelected?: boolean
    readonly ariaLabel: string
    readonly clearLabel: string
    readonly className?: string
    readonly leadingContent?: ReactNode
    readonly onClear: () => void
    readonly onToggleAll?: () => void
    readonly quietWhenEmpty?: boolean
    readonly selectedCount: number
    readonly selectionSummary: ReactNode
    readonly showActions?: boolean
    readonly showClearSelection?: boolean
    readonly toggleAllLabel?: string
}) {
    const quiet = quietWhenEmpty && selectedCount === 0

    return (
        <div
            role="toolbar"
            aria-label={ariaLabel}
            data-bulk-action-bar="true"
            className={cn(
                // One row on a page, stacked on a phone (QA2A-5): the bar states a count and the
                // actions on it, and neither wraps onto a second line at a desktop width.
                'flex flex-nowrap items-center justify-between gap-2 max-page-sm:flex-col max-page-sm:items-stretch',
                // The bar floats over the list (DESIGN.md "floating selection").
                quiet
                    ? 'px-0 py-0'
                    : 'rounded-lg border border-border bg-popover px-3 py-2 shadow-overlay',
                className
            )}>
            <div className="flex min-w-0 flex-1 items-center gap-2">
                {leadingContent}
                {selectionSummary !== null && selectionSummary !== undefined ? (
                    <div className="min-w-0 truncate text-sm font-medium">{selectionSummary}</div>
                ) : null}
            </div>
            {showActions ? (
                <div
                    className="flex shrink-0 items-center justify-end gap-2 max-page-sm:flex-wrap"
                    data-bulk-actions="true">
                    {onToggleAll !== undefined && toggleAllLabel !== undefined ? (
                        <ButtonGroup>
                            <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                disabled={selectedCount === 0 && allSelected}
                                aria-pressed={allSelected}
                                data-bulk-select-all="true"
                                onClick={onToggleAll}>
                                {toggleAllLabel}
                            </Button>
                            <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                disabled={selectedCount === 0}
                                data-bulk-clear-selection="true"
                                onClick={onClear}>
                                {clearLabel}
                            </Button>
                        </ButtonGroup>
                    ) : null}
                    {showClearSelection ? (
                        <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={selectedCount === 0}
                            data-bulk-clear-selection="true"
                            onClick={onClear}>
                            {clearLabel}
                        </Button>
                    ) : null}
                    {actions?.map(action => (
                        <Tooltip key={action.id}>
                            {/* A disabled button takes no pointer events, so the reason it is
                                greyed out never appeared. The wrapper holds the hover; the
                                button keeps its own focus ring and its own disabled state. */}
                            <TooltipTrigger render={<span className="inline-flex shrink-0" />}>
                                <Button
                                    type="button"
                                    variant={action.variant ?? 'secondary'}
                                    size="sm"
                                    disabled={selectedCount === 0 || action.disabled === true}
                                    data-bulk-action={action.id}
                                    onClick={action.onSelect}>
                                    {action.icon}
                                    {action.label}
                                </Button>
                            </TooltipTrigger>
                            <TooltipContent>
                                {action.disabled ? action.disabledReason : undefined}
                            </TooltipContent>
                        </Tooltip>
                    ))}
                </div>
            ) : null}
        </div>
    )
}

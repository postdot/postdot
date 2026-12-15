import { Button } from '@postdot/ui/components/button'
import { CheckIcon } from '@solar-icons/react/linear/check'
import type { ReactNode } from 'react'

/** One option of a radio group drawn as a quiet tile: a mark, a label and a check when chosen. */
export function ChoiceButton({
    disabled,
    label,
    mark,
    selected,
    onSelect,
}: {
    readonly disabled?: boolean
    readonly label: string
    readonly mark?: ReactNode
    readonly selected: boolean
    readonly onSelect: () => void
}) {
    return (
        <Button
            type="button"
            role="radio"
            aria-checked={selected}
            variant="ghost"
            disabled={disabled}
            className={`h-auto min-h-10 min-w-0 justify-start overflow-hidden px-3 py-2 text-start ${
                selected
                    ? 'bg-surface-inset text-foreground shadow-field hover:bg-surface-inset'
                    : 'bg-surface-control/70 hover:bg-surface-control'
            }`}
            onClick={onSelect}>
            {mark}
            <span className="min-w-0 truncate">{label}</span>
            {selected ? (
                <CheckIcon aria-hidden="true" className="ms-auto shrink-0 text-primary" />
            ) : null}
        </Button>
    )
}

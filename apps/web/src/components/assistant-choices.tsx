import type { AssistantBlock } from '@postdot/core'
import { Button } from '@postdot/ui/components/button'
import { useId } from 'react'

export function AssistantChoices({
    block,
    choice,
    disabled,
    onChoose,
}: {
    readonly block: Extract<AssistantBlock, { kind: 'choices' }>
    readonly choice?: string
    readonly disabled: boolean
    readonly onChoose: (option: string) => void
}) {
    const questionId = useId()
    return (
        <div role="group" aria-labelledby={questionId}>
            <p id={questionId} className="wrap-break-word text-sm font-medium">
                {block.question}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
                {block.options.map(option => (
                    <Button
                        className="h-auto max-w-full wrap-break-word whitespace-normal text-start"
                        key={option}
                        type="button"
                        variant={choice === option ? 'default' : 'outline'}
                        size="sm"
                        aria-pressed={choice === option}
                        disabled={disabled || choice !== undefined}
                        onClick={() => onChoose(option)}>
                        {option}
                    </Button>
                ))}
            </div>
        </div>
    )
}

import type { ImageDocument } from '@postdot/image-model'
import { IconButton } from '@postdot/ui/components/icon-button'
import { AddIcon } from '@solar-icons/react/linear/add'
import { MinusIcon } from '@solar-icons/react/linear/minus'
import type { ReactNode } from 'react'

import * as m from '@/paraglide/messages.js'

import type { History } from '../model/use-history'
import { ColorField, type ColorEdits } from './color-picker'
import { row, Section } from './section'

export const colors = (
    history: History<ImageDocument>,
    apply: (color: string) => void
): ColorEdits => ({
    onStart: history.begin,
    onChange: apply,
    onEnd: history.commit,
})

export function OptionalColor({
    history,
    used,
    title,
    color,
    onAdd,
    onRemove,
    onColor,
    children,
}: {
    readonly history: History<ImageDocument>
    readonly used: readonly string[]
    readonly title: string
    readonly color: string | null
    readonly onAdd: () => void
    readonly onRemove: () => void
    readonly onColor: (color: string) => void
    readonly children?: ReactNode
}) {
    return (
        <Section
            title={title}
            action={
                color === null ? (
                    <IconButton
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        label={`${m.common_add()}, ${title}`}
                        onClick={onAdd}>
                        <AddIcon aria-hidden="true" />
                    </IconButton>
                ) : (
                    <IconButton
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        label={`${m.common_remove()}, ${title}`}
                        onClick={onRemove}>
                        <MinusIcon aria-hidden="true" />
                    </IconButton>
                )
            }>
            {color === null ? null : (
                <div className={children ? row : 'flex'}>
                    <ColorField
                        label={title}
                        value={color}
                        used={used}
                        {...colors(history, onColor)}
                    />
                    {children}
                </div>
            )}
        </Section>
    )
}

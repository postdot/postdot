import type { ComponentProps, ReactNode } from 'react'

import { Button } from './button'
import { Kbd } from './kbd'
import { Tooltip, TooltipContent, TooltipTrigger } from './tooltip'

type IconButtonProps = Omit<ComponentProps<typeof Button>, 'aria-label' | 'size'> & {
    label: string
    size?: 'icon' | 'icon-xs' | 'icon-sm' | 'icon-lg'
    shortcut?: ReactNode
    /** Set false when the button is itself a tooltip trigger with different content. */
    tooltip?: boolean
}

function IconButton({ label, size = 'icon', shortcut, tooltip = true, ...props }: IconButtonProps) {
    const button = <Button {...props} aria-label={label} size={size} />
    if (!tooltip) return button
    return (
        <Tooltip disableHoverablePopup>
            <TooltipTrigger render={button} />
            <TooltipContent className="pointer-events-none">
                <span>{label}</span>
                {shortcut != null && <Kbd aria-hidden="true">{shortcut}</Kbd>}
            </TooltipContent>
        </Tooltip>
    )
}

export { IconButton }

import type { ComponentProps, ReactNode } from 'react'

import { Button } from './button'
import { Kbd } from './kbd'
import { Tooltip, TooltipContent, TooltipTrigger } from './tooltip'

type IconButtonProps = Omit<ComponentProps<typeof Button>, 'aria-label' | 'size'> & {
    label: string
    size?: 'icon' | 'icon-xs' | 'icon-sm' | 'icon-lg'
    shortcut?: ReactNode
}

function IconButton({ label, size = 'icon', shortcut, ...props }: IconButtonProps) {
    return (
        <Tooltip disableHoverablePopup>
            <TooltipTrigger render={<Button {...props} aria-label={label} size={size} />} />
            <TooltipContent className="pointer-events-none">
                <span>{label}</span>
                {shortcut != null && <Kbd aria-hidden="true">{shortcut}</Kbd>}
            </TooltipContent>
        </Tooltip>
    )
}

export { IconButton }

import type { ComponentProps } from 'react'

import { cn } from '../lib/utils'

/**
 * A keycap. Its keys read left to right in every language, while the cap itself keeps the
 * direction of the page, so `ms-` and `end-` place it on the side the page expects.
 */
function Kbd({ children, className, ...props }: ComponentProps<'kbd'>) {
    return (
        <kbd
            data-slot="kbd"
            className={cn(
                'pointer-events-none inline-flex h-4 min-w-4 items-center justify-center rounded-sm bg-current/10 px-1 font-mono text-[0.625rem] leading-none font-[650] text-current shadow-none',
                className
            )}
            {...props}>
            <bdi dir="ltr">{children}</bdi>
        </kbd>
    )
}

function KbdGroup({ className, ...props }: ComponentProps<'div'>) {
    return (
        <div
            data-slot="kbd-group"
            className={cn('inline-flex items-center gap-1', className)}
            {...props}
        />
    )
}

export { Kbd, KbdGroup }

import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuTrigger,
} from '@postdot/ui/components/dropdown-menu'
import { IconButton } from '@postdot/ui/components/icon-button'
import { MenuDotsIcon } from '@solar-icons/react/linear/menu-dots'
import type { ReactNode } from 'react'

import * as m from '@/paraglide/messages.js'

/**
 * The post and publication page's overflow menu (ADR-103 §5, audit D4). The header keeps
 * the page's next useful step; cancelling, duplicating and deleting live here, where a rare
 * or destructive action cannot carry the same weight as the work it sits beside.
 */
export function PostPageMenu({
    children,
    disabled = false,
}: {
    readonly children: ReactNode
    readonly disabled?: boolean
}) {
    return (
        <DropdownMenu modal={false}>
            <DropdownMenuTrigger
                data-post-page-menu="true"
                render={
                    <IconButton disabled={disabled} label={m.post_actions()} variant="ghost" />
                }>
                <MenuDotsIcon aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-44">
                {children}
            </DropdownMenuContent>
        </DropdownMenu>
    )
}

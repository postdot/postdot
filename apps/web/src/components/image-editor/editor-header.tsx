import { imageDesignNameMaxLength } from '@postdot/core'
import { DialogTitle } from '@postdot/ui/components/dialog'
import { IconButton } from '@postdot/ui/components/icon-button'
import { cn } from '@postdot/ui/lib/utils'
import { CloseIcon } from '@solar-icons/react/linear/close'
import { UndoLeftIcon } from '@solar-icons/react/linear/undo-left'
import { UndoRightIcon } from '@solar-icons/react/linear/undo-right'
import type { ReactNode } from 'react'

import type { MediaReference } from '@/lib/api'
import * as m from '@/paraglide/messages.js'

import type { History } from './model/use-history'

export function EditorHeader({
    asset,
    name,
    onRename,
    onClose,
    children,
}: {
    readonly asset: MediaReference | null
    /** The name of the design, which can be typed over. */
    readonly name?: string
    readonly onRename?: (name: string) => void
    readonly onClose: () => void
    readonly children?: ReactNode
}) {
    return (
        <header className="flex min-h-12 shrink-0 flex-wrap items-center gap-1 bg-surface-raised px-2 py-1 max-md:gap-x-0">
            <IconButton
                type="button"
                variant="ghost"
                size="icon"
                tooltip={false}
                label={m.common_close()}
                data-image-action="close"
                onClick={onClose}>
                <CloseIcon aria-hidden="true" />
            </IconButton>
            <DialogTitle
                className={cn('min-w-0 truncate text-sm max-md:max-w-24', onRename && 'sr-only')}>
                {asset?.asset.originalFilename ?? (name || m.image_editor_title())}
            </DialogTitle>
            {onRename ? (
                <input
                    type="text"
                    dir="auto"
                    value={name}
                    maxLength={imageDesignNameMaxLength}
                    aria-label={m.image_design_name_label()}
                    placeholder={m.image_design_untitled()}
                    data-image-design-name="true"
                    className="h-8 w-48 min-w-0 truncate rounded-md bg-transparent px-2 text-sm font-medium outline-none placeholder:text-foreground hover:bg-surface-hover focus:bg-surface-field focus-visible:ring-2 focus-visible:ring-ring max-md:w-28"
                    onChange={event => onRename(event.target.value)}
                    onKeyDown={event => {
                        if (event.key === 'Enter') event.currentTarget.blur()
                    }}
                />
            ) : null}
            {children}
        </header>
    )
}

export function UndoButtons({
    history,
    disabled = false,
}: {
    readonly history: Pick<History<object>, 'undo' | 'redo' | 'canUndo' | 'canRedo'>
    readonly disabled?: boolean
}) {
    return (
        <div className="flex items-center md:ms-3">
            <IconButton
                type="button"
                variant="ghost"
                label={m.common_undo()}
                shortcut="Ctrl Z"
                disabled={disabled || !history.canUndo}
                data-image-action="undo"
                onClick={history.undo}>
                <UndoLeftIcon aria-hidden="true" />
            </IconButton>
            <IconButton
                type="button"
                variant="ghost"
                label={m.image_redo_label()}
                shortcut="Ctrl Shift Z"
                disabled={disabled || !history.canRedo}
                data-image-action="redo"
                onClick={history.redo}>
                <UndoRightIcon aria-hidden="true" />
            </IconButton>
        </div>
    )
}

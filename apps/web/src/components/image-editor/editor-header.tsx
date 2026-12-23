import { DialogTitle } from '@postdot/ui/components/dialog'
import { IconButton } from '@postdot/ui/components/icon-button'
import { CloseIcon } from '@solar-icons/react/linear/close'
import { UndoLeftIcon } from '@solar-icons/react/linear/undo-left'
import { UndoRightIcon } from '@solar-icons/react/linear/undo-right'
import type { ReactNode } from 'react'

import type { MediaReference } from '@/lib/api'
import * as m from '@/paraglide/messages.js'

import type { History } from './model/use-history'

export function EditorHeader({
    asset,
    onClose,
    children,
}: {
    readonly asset: MediaReference | null
    readonly onClose: () => void
    readonly children?: ReactNode
}) {
    return (
        <header className="flex h-12 shrink-0 items-center gap-1 bg-surface-raised px-2 max-md:gap-0">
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
            <DialogTitle className="min-w-0 truncate text-sm max-md:max-w-24">
                {asset?.asset.originalFilename ?? m.image_editor_title()}
            </DialogTitle>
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

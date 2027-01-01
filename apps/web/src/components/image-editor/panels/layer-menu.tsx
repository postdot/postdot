import type { LayerMove } from '@postdot/image-model'
import { ContextMenuContent } from '@postdot/ui/components/context-menu'
import {
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuShortcut,
} from '@postdot/ui/components/dropdown-menu'

import * as m from '@/paraglide/messages.js'

export interface LayerActions {
    readonly picked: boolean
    readonly canPaste: boolean
    readonly canGroup: boolean
    readonly canUngroup: boolean
    /** What is picked is one thing, with a name. */
    readonly canRename: boolean
    /** What is picked is a path already, which Enter opens. */
    readonly pathPicked: boolean
    /** Everything picked is hidden, or locked: the action then undoes it. */
    readonly hidden: boolean
    readonly locked: boolean
    readonly copy: (cutting: boolean) => void
    readonly paste: () => void
    readonly duplicate: () => void
    readonly rename: () => void
    /** Null when what is picked has no points. A shape becomes a path for it. */
    readonly editPoints: (() => void) | null
    /** Null when what is picked is not a drawing that comes apart. */
    readonly split: (() => void) | null
    readonly group: () => void
    readonly ungroup: () => void
    readonly toggle: (what: 'hidden' | 'locked') => void
    readonly move: (to: LayerMove) => void
    readonly remove: () => void
}

/** What can be done with the picked objects, from the image and from the list of layers. */
export function LayerMenu({ actions }: { readonly actions: LayerActions }) {
    const item = (label: string, keys: string, onClick: () => void) => (
        <DropdownMenuItem onClick={onClick}>
            {label}
            {keys ? <DropdownMenuShortcut>{keys}</DropdownMenuShortcut> : null}
        </DropdownMenuItem>
    )
    const paste = actions.canPaste ? item(m.image_paste_label(), 'Ctrl V', actions.paste) : null
    if (!actions.picked) return <ContextMenuContent>{paste}</ContextMenuContent>
    return (
        <ContextMenuContent>
            {item(m.image_cut_label(), 'Ctrl X', () => actions.copy(true))}
            {item(m.common_copy(), 'Ctrl C', () => actions.copy(false))}
            {paste}
            {item(m.queue_duplicate_draft(), 'Ctrl D', actions.duplicate)}
            {actions.editPoints
                ? item(
                      m.image_path_edit_label(),
                      actions.pathPicked ? 'Enter' : '',
                      actions.editPoints
                  )
                : null}
            {actions.split ? item(m.image_vector_split_label(), '', actions.split) : null}
            {actions.canRename ? item(m.channel_rename(), 'F2', actions.rename) : null}
            <DropdownMenuSeparator />
            {actions.canGroup ? item(m.image_group_action(), 'Ctrl G', actions.group) : null}
            {actions.canUngroup
                ? item(m.image_ungroup_action(), 'Ctrl Shift G', actions.ungroup)
                : null}
            {item(
                actions.hidden ? m.image_show_label() : m.image_hide_label(),
                'Ctrl Shift H',
                () => actions.toggle('hidden')
            )}
            {item(
                actions.locked ? m.image_unlock_label() : m.image_lock_label(),
                'Ctrl Shift L',
                () => actions.toggle('locked')
            )}
            <DropdownMenuSeparator />
            {item(m.image_layer_front_label(), ']', () => actions.move('front'))}
            {item(m.image_layer_forward_label(), 'Ctrl ]', () => actions.move('forward'))}
            {item(m.image_layer_backward_label(), 'Ctrl [', () => actions.move('backward'))}
            {item(m.image_layer_back_label(), '[', () => actions.move('back'))}
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onClick={actions.remove}>
                {m.common_delete()}
                <DropdownMenuShortcut>Del</DropdownMenuShortcut>
            </DropdownMenuItem>
        </ContextMenuContent>
    )
}

import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@postdot/ui/components/dropdown-menu'
import { IconButton } from '@postdot/ui/components/icon-button'
import { AddIcon } from '@solar-icons/react/linear/add'
import { GalleryIcon } from '@solar-icons/react/linear/gallery'
import { MentionCircleIcon } from '@solar-icons/react/linear/mention-circle'
import { UploadIcon } from '@solar-icons/react/linear/upload'

import * as m from '@/paraglide/messages.js'

export function AssistantAttachMenu({
    disabled,
    onOpenLibrary,
    onUploadFromDevice,
    onInsertMention,
}: {
    readonly disabled: boolean
    readonly onOpenLibrary?: () => void
    readonly onUploadFromDevice?: () => void
    readonly onInsertMention: () => void
}) {
    return (
        <DropdownMenu>
            <DropdownMenuTrigger
                render={
                    <IconButton
                        type="button"
                        variant="ghost"
                        size="icon"
                        data-assistant-attach-trigger="true"
                        label={m.assistant_attach()}
                        disabled={disabled}
                        className="rounded-md text-muted-foreground hover:bg-surface-hover hover:text-foreground"
                    />
                }>
                <AddIcon aria-hidden="true" className="size-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent side="top" align="start" className="rounded-lg p-1">
                {onOpenLibrary ? (
                    <DropdownMenuItem className="rounded-[8px]" onClick={onOpenLibrary}>
                        <GalleryIcon aria-hidden="true" />
                        {m.assistant_attach_library()}
                    </DropdownMenuItem>
                ) : null}
                {onUploadFromDevice ? (
                    <DropdownMenuItem className="rounded-[8px]" onClick={onUploadFromDevice}>
                        <UploadIcon aria-hidden="true" />
                        {m.assistant_attach_device()}
                    </DropdownMenuItem>
                ) : null}
                <DropdownMenuItem className="rounded-[8px]" onClick={onInsertMention}>
                    <MentionCircleIcon aria-hidden="true" />
                    {m.assistant_attach_mention()}
                </DropdownMenuItem>
            </DropdownMenuContent>
        </DropdownMenu>
    )
}

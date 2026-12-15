import { cn } from '@postdot/ui/lib/utils'
import type { ReactNode } from 'react'

export interface PublicationComposerProps {
    readonly channelNavigation?: ReactNode
    readonly editor: ReactNode
    /**
     * Whether the frame draws the writing surface. Editors that compose their own
     * cards (the publication page) pass false so surfaces never nest.
     */
    readonly editorSurface?: boolean
    readonly footer?: ReactNode
    readonly preview?: ReactNode
    readonly settings?: ReactNode
    readonly className?: string
}

/**
 * Shared workspace frame for creating and editing a publication.
 *
 * The frame owns the responsive composition only. Each workflow can opt into
 * the pieces it supports without creating a second page-specific layout.
 */
export function PublicationComposer({
    channelNavigation,
    className,
    editor,
    editorSurface = true,
    footer,
    preview,
    settings,
}: PublicationComposerProps) {
    return (
        <div
            data-publication-composer="true"
            className={cn(
                'mx-auto grid min-w-0 max-w-6xl items-start gap-5',
                preview ? 'page-lg:grid-cols-[minmax(0,1.2fr)_minmax(17rem,0.8fr)]' : 'grid-cols-1',
                className
            )}>
            {channelNavigation ? (
                <div className="min-w-0 page-lg:col-span-full">{channelNavigation}</div>
            ) : null}
            {/* P4: the writing area is a defined surface with its toolbar attached. */}
            <div
                data-composer-editor="true"
                className={cn(
                    'min-w-0',
                    editorSurface && 'rounded-lg border border-border bg-surface-raised'
                )}>
                {editor}
            </div>
            {preview ? (
                // P14: the preview follows the editor, so a phone reads what it is writing before
                // its submit buttons. The desktop columns keep the preview beside the editor.
                <div
                    data-composer-preview="true"
                    className={cn(
                        'min-w-0 page-lg:col-start-2',
                        channelNavigation ? 'page-lg:row-start-2' : 'page-lg:row-start-1'
                    )}>
                    {preview}
                </div>
            ) : null}
            {settings ? (
                <div data-composer-settings="true" className="min-w-0 page-lg:col-span-full">
                    {settings}
                </div>
            ) : null}
            {footer ? (
                <div
                    data-composer-actions="true"
                    className="flex min-w-0 justify-end page-lg:col-span-full">
                    {footer}
                </div>
            ) : null}
        </div>
    )
}

import { IconButton } from '@postdot/ui/components/icon-button'
import { toast } from '@postdot/ui/components/toast'
import { cn } from '@postdot/ui/lib/utils'
import { CheckIcon } from '@solar-icons/react/linear/check'
import { CopyIcon } from '@solar-icons/react/linear/copy'
import { DownloadMinimalisticIcon } from '@solar-icons/react/linear/download-minimalistic'
import { useEffect, useRef, useState, type ReactNode } from 'react'

import { readyRepresentation } from '@/components/media-asset-card'
import { api, type MediaReference } from '@/lib/api'
import {
    canCopyImages,
    copyImageToClipboard,
    downloadFile,
    isCopyableImage,
} from '@/lib/manual-publication-media'
import * as m from '@/paraglide/messages.js'

const COPIED_FEEDBACK_MS = 2_000

/**
 * Copy controls drawn on a preview, for a channel published by hand (ISSUE-208): the content is
 * shown once, as the platform shows it, and each block carries its own copy action. The control
 * appears when the block is hovered or focused; touch screens, which cannot hover, always show
 * it. A copy that the browser refuses says so instead of failing silently.
 */
export const copyRevealClass =
    'opacity-0 transition-opacity group-hover/copy:opacity-100 group-focus-within/copy:opacity-100 focus-visible:opacity-100 motion-reduce:transition-none [@media(hover:none)]:opacity-100'

function useCopyFeedback() {
    const [done, setDone] = useState(false)
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
    useEffect(() => () => clearTimeout(timer.current), [])
    async function run(action: () => Promise<void>) {
        clearTimeout(timer.current)
        try {
            await action()
            setDone(true)
            timer.current = setTimeout(() => setDone(false), COPIED_FEEDBACK_MS)
        } catch {
            toast.add({ title: m.manual_kit_failed(), type: 'error' })
        }
    }
    return { done, run }
}

function CopyControl({
    action,
    className,
    icon,
    label,
    onCopy,
}: {
    readonly action: string
    readonly className?: string
    readonly icon?: ReactNode
    readonly label: string
    readonly onCopy: () => Promise<void>
}) {
    const { done, run } = useCopyFeedback()
    return (
        <>
            <IconButton
                type="button"
                size="icon-xs"
                variant="secondary"
                label={label}
                data-preview-copy={action}
                className={cn('shadow-control', copyRevealClass, done && 'opacity-100', className)}
                onClick={() => void run(onCopy)}>
                {done ? (
                    <CheckIcon aria-hidden="true" />
                ) : (
                    (icon ?? <CopyIcon aria-hidden="true" />)
                )}
            </IconButton>
            <span role="status" className="sr-only">
                {done ? m.manual_kit_copied() : ''}
            </span>
        </>
    )
}

/** A text block of the preview with its copy action in the corner. */
export function CopyableText({
    action,
    children,
    className,
    label,
    text,
}: {
    readonly action: string
    readonly children: ReactNode
    readonly className?: string
    readonly label: string
    /** Undefined when the channel is not copied by hand: the block is drawn as it is. */
    readonly text: string | undefined
}) {
    if (text === undefined || text.trim() === '') return <>{children}</>
    return (
        // The text keeps a gutter for its copy button, so the button never covers a word.
        <div className={cn('group/copy relative pe-8', className)} data-preview-copyable={action}>
            {children}
            <div className="absolute -top-1 right-0">
                <CopyControl
                    action={action}
                    label={label}
                    onCopy={() => navigator.clipboard.writeText(text)}
                />
            </div>
        </div>
    )
}

/** Copy, download and description actions over one image or video of the preview. */
export function MediaCopyTools({
    accessibilityText,
    asset,
}: {
    readonly accessibilityText: string
    readonly asset: MediaReference
}) {
    const projectId = asset.asset.projectId
    const name = asset.asset.originalFilename
    const url = api.mediaContentUrl(projectId, asset.asset.id)
    const representation = readyRepresentation(asset)
    const contentType = representation?.detectedContentType ?? representation?.declaredContentType
    const description = accessibilityText.trim()
    return (
        <div
            className="absolute right-2 bottom-2 flex items-center gap-1"
            data-preview-media-tools={asset.asset.id}>
            {canCopyImages() && isCopyableImage(contentType) ? (
                <CopyControl
                    action="copy-image"
                    label={m.manual_kit_copy_image({ name })}
                    onCopy={() => copyImageToClipboard(url)}
                />
            ) : null}
            <IconButton
                type="button"
                size="icon-xs"
                variant="secondary"
                label={m.manual_kit_download_media({ name })}
                data-preview-copy="download"
                className={cn('shadow-control', copyRevealClass)}
                onClick={() => downloadFile(url, name)}>
                <DownloadMinimalisticIcon aria-hidden="true" />
            </IconButton>
            {description ? (
                <CopyControl
                    action="copy-description"
                    label={m.manual_kit_copy_description({ name })}
                    icon={
                        <span aria-hidden="true" className="text-[0.625rem] font-semibold">
                            {m.media_accessibility_badge()}
                        </span>
                    }
                    onCopy={() => navigator.clipboard.writeText(description)}
                />
            ) : null}
        </div>
    )
}

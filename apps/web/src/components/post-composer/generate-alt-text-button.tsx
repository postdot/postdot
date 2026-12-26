import { Button } from '@postdot/ui/components/button'
import { MagicWand3Icon } from '@solar-icons/react/linear/magic-wand-3'
import { useEffect, useRef, useState } from 'react'

import { requestComposerAltText, useComposerAssistStatus } from '@/lib/composer-assist'
import * as m from '@/paraglide/messages.js'

/**
 * The spark beside an image's alt-text field. One click asks the configured model for alt
 * text (vision when the model takes images, otherwise the filename and post context) and
 * fills the field with the proposal; the person reviews, edits or clears it there before
 * anything is saved, exactly like accepting a writing proposal. Hidden unless writing
 * help is available to this person.
 */
export function GenerateAltTextButton({
    projectId,
    assetId,
    filename,
    mimeType,
    accessibilityText,
    postText,
    disabled,
    onGenerated,
}: {
    readonly projectId: string
    readonly assetId: string
    readonly filename?: string
    readonly mimeType?: string
    readonly accessibilityText?: string
    readonly postText?: string
    readonly disabled?: boolean
    readonly onGenerated: (text: string) => void
}) {
    const status = useComposerAssistStatus()
    const [pending, setPending] = useState(false)
    const [failed, setFailed] = useState(false)
    const runId = useRef(0)

    useEffect(
        () => () => {
            runId.current++
        },
        []
    )

    const available = status.data?.available === true && status.data?.optedOut === false
    if (!available) return null

    async function generate() {
        const run = ++runId.current
        setPending(true)
        setFailed(false)
        try {
            const proposal = await requestComposerAltText({
                projectId,
                assetId,
                ...(filename?.trim() ? { filename: filename.trim() } : {}),
                ...(mimeType?.trim() ? { mimeType: mimeType.trim() } : {}),
                ...(accessibilityText?.trim()
                    ? { accessibilityText: accessibilityText.trim() }
                    : {}),
                ...(postText?.trim() ? { postText: postText.trim() } : {}),
            })
            if (run !== runId.current) return
            onGenerated(proposal.proposedText)
        } catch {
            if (run === runId.current) setFailed(true)
        } finally {
            if (run === runId.current) setPending(false)
        }
    }

    return (
        <span className="inline-flex flex-col items-start gap-1">
            <Button
                type="button"
                variant="ghost"
                size="xs"
                disabled={disabled || pending}
                onClick={() => void generate()}
                className="-ms-1 h-6 gap-1 px-1 text-xs text-muted-foreground hover:text-foreground">
                <MagicWand3Icon aria-hidden="true" className="size-3.5" />
                {m.composer_assist_generate_alt_text()}
            </Button>
            {failed ? (
                <span role="alert" className="text-xs text-destructive-foreground">
                    {m.composer_assist_failed()}
                </span>
            ) : null}
        </span>
    )
}

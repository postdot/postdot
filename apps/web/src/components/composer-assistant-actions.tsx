import { Button } from '@postdot/ui/components/button'
import { ChatRoundIcon } from '@solar-icons/react/linear/chat-round'
import { useState } from 'react'

import {
    applyComposerBridgeText,
    composerBridgeNeedsConfirmation,
    useComposerBridgeRegistration,
} from '@/lib/composer-assistant-bridge'
import * as m from '@/paraglide/messages.js'

/**
 * The two bridge actions, as quiet buttons on their host surfaces.
 *
 * "Apply to composer" renders only while a Post Composer is mounted and unlocked for the
 * same project; with existing composer text it asks first, and it never publishes. The
 * composer itself keeps the replaced text one Undo away.
 *
 * "Continue in Assistant" is presentational: the composer decides visibility (Assistant
 * enabled, editor unlocked) and builds the handoff prompt.
 */

export function ApplyToComposerButton({
    text,
    projectId,
}: {
    /** The draft text this button would insert, already extracted for display. */
    readonly text: string
    /** The project the text belongs to; a composer for another project never matches. */
    readonly projectId?: string | null
}) {
    const registration = useComposerBridgeRegistration()
    const [confirming, setConfirming] = useState(false)
    const [applied, setApplied] = useState(false)

    const candidate = text.trim()
    if (registration === null || !registration.unlocked || candidate === '') return null
    if (projectId !== undefined && projectId !== null && registration.projectId !== projectId)
        return null

    function apply() {
        if (applyComposerBridgeText({ text: candidate, projectId })) {
            setConfirming(false)
            setApplied(true)
        }
    }

    if (applied) {
        return (
            <p role="status" className="mt-2 text-xs text-muted-foreground">
                {m.composer_bridge_applied_message()}
            </p>
        )
    }
    if (confirming) {
        return (
            <div className="mt-2 flex flex-wrap items-center gap-2">
                <p className="text-xs text-muted-foreground">
                    {m.composer_bridge_apply_replace_description()}
                </p>
                <Button type="button" size="sm" onClick={apply}>
                    {m.composer_bridge_apply_replace_text()}
                </Button>
                <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setConfirming(false)}>
                    {m.common_cancel()}
                </Button>
            </div>
        )
    }
    return (
        <div className="mt-2 flex justify-end">
            <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                    if (composerBridgeNeedsConfirmation(registration.getBody())) {
                        setConfirming(true)
                    } else {
                        apply()
                    }
                }}>
                {m.composer_bridge_apply_to_composer()}
            </Button>
        </div>
    )
}

export function ContinueInAssistantButton({
    visible,
    onContinue,
}: {
    readonly visible: boolean
    readonly onContinue: () => void
}) {
    if (!visible) return null
    return (
        <Button type="button" variant="ghost" size="sm" onClick={onContinue}>
            <ChatRoundIcon aria-hidden="true" />
            {m.composer_bridge_continue_in_assistant()}
        </Button>
    )
}

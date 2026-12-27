import { useNavigate } from '@tanstack/react-router'
import { useEffect, useEffectEvent } from 'react'

import { useAssistantWorkspace } from '@/components/assistant-workspace-context'
import { pictureName, takeHandover, usePanelHandover } from '@/lib/extension-panel'
import { holdIncomingShare, sharePath } from '@/lib/incoming-share'

/**
 * Takes what the person handed over from a page (SPEC-031): a new post goes through the page of
 * incoming shares, and a question to the Assistant is written in the conversation, which it opens.
 */
export function ExtensionHandover() {
    const workspace = useAssistantWorkspace()
    const navigate = useNavigate()
    const handover = usePanelHandover()
    const receive = useEffectEvent(async () => {
        if (handover === null) return
        if (handover.to === 'assistant') {
            await workspace.showAssistant()
            return
        }
        takeHandover(handover)
        const { picture, text } = handover
        holdIncomingShare({
            sharedAt: Date.now(),
            text,
            files:
                picture === null
                    ? []
                    : [new File([picture], pictureName(picture.type), { type: picture.type })],
            missed: 0,
        })
        if (workspace.assistant) await workspace.showStudio(sharePath)
        else await navigate({ to: sharePath })
    })
    useEffect(() => {
        void receive()
    }, [handover])
    return null
}

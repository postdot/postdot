import { IconButton } from '@postdot/ui/components/icon-button'
import { cn } from '@postdot/ui/lib/utils'
import { BotIcon } from '@solar-icons/react/linear/bot'
import { CloseIcon } from '@solar-icons/react/linear/close'
import { Suspense, useEffect } from 'react'

import { useAssistantWorkspaceOptional } from '@/components/assistant-workspace-context'
import { PaneErrorBoundary } from '@/components/pane-error-boundary'
import { PaneLoadingSurface } from '@/components/pane-loading-surface'
import { type OpenDesign, useInsideAssistant } from '@/lib/assistant-surface'
import { lazyPane } from '@/lib/lazy-pane'
import * as m from '@/paraglide/messages.js'

const AssistantConversation = lazyPane(
    async () => (await import('@/components/assistant-panel')).AssistantConversation
)

/** The conversation, unless there is none or the editor was opened from inside it. */
export function useEditorAssistant() {
    const workspace = useAssistantWorkspaceOptional()
    const inside = useInsideAssistant()
    return workspace?.enabled === true && inside === null ? workspace : null
}

export function EditorAssistantButton({
    open,
    onToggle,
}: {
    readonly open: boolean
    readonly onToggle: () => void
}) {
    const workspace = useEditorAssistant()
    if (workspace === null) return null
    return (
        <IconButton
            type="button"
            variant="ghost"
            label={open ? m.assistant_collapse() : m.assistant_open()}
            aria-pressed={open}
            data-image-action="assistant"
            className="relative aria-pressed:bg-surface-selected"
            onClick={onToggle}>
            <BotIcon aria-hidden="true" />
            {workspace.working && !open ? (
                <span
                    aria-hidden="true"
                    className="pointer-events-none absolute top-1 right-1 size-1.5 rounded-full bg-primary"
                />
            ) : null}
        </IconButton>
    )
}

/**
 * How many times the conversation shown has changed this design. It only grows during a
 * conversation: another number says that there may be something newer to read.
 */
export function useDesignChanges(designId: string | undefined): string {
    const workspace = useEditorAssistant()
    if (workspace === null || designId === undefined) return ''
    const shown = workspace.state.entries.filter(
        ({ block }) => block?.kind === 'image-design' && block.designId === designId
    )
    return `${workspace.conversationId}:${shown.length}`
}

/** The conversation beside the page, in place of the one behind the editor. */
export function EditorAssistant({
    projectId,
    openDesign,
    onClose,
}: {
    readonly projectId: string
    readonly openDesign: OpenDesign
    readonly onClose: () => void
}) {
    const workspace = useEditorAssistant()
    const lend = workspace?.lendConversation
    useEffect(() => lend?.(), [lend])
    if (workspace === null) return null
    return (
        <aside
            aria-label={m.assistant_title()}
            data-editor-assistant="true"
            className={cn(
                'flex shrink-0 flex-col bg-surface-raised md:w-88 xl:w-96',
                'max-md:h-[56dvh] max-md:pb-[env(safe-area-inset-bottom)]'
            )}>
            <Suspense
                fallback={
                    <PaneLoadingSurface className="bg-surface-raised" label={m.assistant_title()} />
                }>
                <PaneErrorBoundary onClose={onClose} resetKey={workspace.conversationId ?? 'new'}>
                    <AssistantConversation
                        visible
                        projectId={projectId}
                        openDesign={openDesign}
                        controls={
                            <IconButton
                                label={m.assistant_collapse()}
                                variant="ghost"
                                size="icon-sm"
                                onClick={onClose}>
                                <CloseIcon aria-hidden="true" />
                            </IconButton>
                        }
                    />
                </PaneErrorBoundary>
            </Suspense>
        </aside>
    )
}

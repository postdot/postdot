import { Button } from '@postdot/ui/components/button'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useEffect, useRef } from 'react'

import { useAssistantWorkspace } from '@/components/assistant-workspace-context'
import { useDashboardGlobal, useIsLabsFeatureEnabled } from '@/lib/dashboard-context'
import * as m from '@/paraglide/messages.js'

export interface BrowserSearch {
    conversation?: string
}

function BrowserRoutePage() {
    const navigate = useNavigate()
    const { projectId } = Route.useParams()
    const { conversation } = Route.useSearch()
    const workspace = useAssistantWorkspace()
    const { projects } = useDashboardGlobal()
    const browserLabsEnabled = useIsLabsFeatureEnabled('assistant-browser')
    const project = projects.find(entry => entry.id === projectId)
    const applied = useRef<{ done: boolean; conversation?: string }>({ done: false })

    useEffect(() => {
        if (!browserLabsEnabled) return
        // Apply once per conversation value, but react when an in-app
        // navigation changes ?conversation= while this page stays mounted.
        if (applied.current.done && applied.current.conversation === conversation) return
        applied.current = { done: true, conversation }
        if (conversation && conversation !== workspace.conversationId) {
            workspace.selectConversation(conversation)
        }
        workspace.setRouteBrowserConversationId(conversation ?? null)
        workspace.openBrowser('route')
        // eslint-disable-next-line react-hooks/exhaustive-deps -- workspace is the ambient shell API
    }, [browserLabsEnabled, conversation])

    if (!browserLabsEnabled) {
        return (
            <section className="px-4 py-6 sm:px-6 lg:px-8" aria-label={m.assistant_browser_title()}>
                <h1 className="text-lg font-semibold">{m.assistant_browser_title()}</h1>
                <p role="status" className="mt-3 text-sm text-muted-foreground">
                    {m.browser_labs_off()}
                </p>
                <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    className="mt-4"
                    onClick={() => void navigate({ to: '/dashboard/settings/assistant' })}>
                    {m.browser_open_settings()}
                </Button>
            </section>
        )
    }

    return (
        <section className="px-4 py-6 sm:px-6 lg:px-8" aria-label={m.assistant_browser_title()}>
            <div className="flex flex-wrap items-center justify-between gap-3">
                <h1 className="text-lg font-semibold">{m.assistant_browser_title()}</h1>
                {!workspace.browserOpen ? (
                    <Button type="button" size="sm" onClick={() => workspace.openBrowser('person')}>
                        {m.browser_empty_open()}
                    </Button>
                ) : null}
            </div>
            <p className="mt-3 text-sm text-muted-foreground">{m.browser_empty_host_line()}</p>
            <p className="text-sm text-muted-foreground">
                {m.browser_empty_signed_in({ project: project?.name ?? '' })}
            </p>
        </section>
    )
}

export const Route = createFileRoute('/dashboard/projects/$projectId/browser')({
    validateSearch: (search: Record<string, unknown>): BrowserSearch => {
        const validated: BrowserSearch = {}
        if (typeof search.conversation === 'string' && search.conversation.length <= 100) {
            validated.conversation = search.conversation
        }
        return validated
    },
    component: BrowserRoutePage,
})

import { Button } from '@postdot/ui/components/button'
import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useRef } from 'react'

import { useAssistantWorkspace } from '@/components/assistant-workspace-context'
import { useDashboardGlobal } from '@/lib/dashboard-context'
import * as m from '@/paraglide/messages.js'

export interface BrowserSearch {
    conversation?: string
}

function BrowserRoutePage() {
    const { projectId } = Route.useParams()
    const { conversation } = Route.useSearch()
    const workspace = useAssistantWorkspace()
    const { projects } = useDashboardGlobal()
    const project = projects.find(entry => entry.id === projectId)
    const applied = useRef(false)

    useEffect(() => {
        if (applied.current) return
        applied.current = true
        if (conversation && conversation !== workspace.conversationId) {
            workspace.selectConversation(conversation)
        }
        workspace.openBrowser('route')
        // eslint-disable-next-line react-hooks/exhaustive-deps -- address entry applies once
    }, [])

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
            <p className="mt-4 text-sm text-muted-foreground">{m.browser_empty_assistant_line()}</p>
            <p className="text-sm text-muted-foreground">{m.browser_empty_takeover_line()}</p>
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

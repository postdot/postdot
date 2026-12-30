import { createFileRoute } from '@tanstack/react-router'

import { DotConversationPage } from '@/components/dots/dot-conversation-page'

export const Route = createFileRoute('/dashboard/dots/$dotId/')({
    // The message to show, from a notification or from what the dot remembers.
    validateSearch: (search: Record<string, unknown>): { line?: number } => {
        const line = Number(search.line)
        return Number.isSafeInteger(line) && line > 0 ? { line } : {}
    },
    component: DotRoute,
})

function DotRoute() {
    const { dotId } = Route.useParams()
    const { line } = Route.useSearch()
    return <DotConversationPage key={dotId} dotId={dotId} line={line} />
}

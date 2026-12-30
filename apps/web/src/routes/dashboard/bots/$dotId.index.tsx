import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/dashboard/bots/$dotId/')({
    // The message to show, from a notification or from what the dot remembers.
    validateSearch: (search: Record<string, unknown>): { line?: number } => {
        const line = Number(search.line)
        return Number.isSafeInteger(line) && line > 0 ? { line } : {}
    },
    // The shell draws the conversation: it stays there when a page opens beside it.
    component: () => null,
})

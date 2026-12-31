import { createFileRoute } from '@tanstack/react-router'

import { MethodsPage } from '@/components/methods/methods-page'

export const Route = createFileRoute('/dashboard/projects/$projectId/methods')({
    // The method that is open; without it, the library.
    validateSearch: (search: Record<string, unknown>): { method?: string; correct?: true } => ({
        ...(typeof search.method === 'string' && search.method !== ''
            ? { method: search.method }
            : {}),
        ...(search.correct === true ? { correct: true } : {}),
    }),
    component: MethodsRoute,
})

function MethodsRoute() {
    const { method, correct } = Route.useSearch()
    return <MethodsPage shown={method} correct={correct === true} />
}

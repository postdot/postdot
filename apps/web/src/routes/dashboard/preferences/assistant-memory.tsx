import { createFileRoute } from '@tanstack/react-router'

import { AssistantMemoryPage } from '@/components/assistant-memory-page'

export const Route = createFileRoute('/dashboard/preferences/assistant-memory')({
    component: AssistantMemoryPage,
})

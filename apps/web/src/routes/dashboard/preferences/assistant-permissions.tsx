import { createFileRoute } from '@tanstack/react-router'

import { AssistantPermissionsPage } from '@/components/assistant-permissions-page'

export const Route = createFileRoute('/dashboard/preferences/assistant-permissions')({
    component: AssistantPermissionsPage,
})

import { createFileRoute } from '@tanstack/react-router'

import { LinksPageSettings } from '@/components/links-page/links-page-settings'

export const Route = createFileRoute('/dashboard/projects/$projectId/links-page')({
    component: LinksPageSettings,
})

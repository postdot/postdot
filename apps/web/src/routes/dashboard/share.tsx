import { createFileRoute } from '@tanstack/react-router'

import { IncomingSharePage } from '@/components/incoming-share-page'

export const Route = createFileRoute('/dashboard/share')({
    component: IncomingSharePage,
})

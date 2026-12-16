import { createFileRoute } from '@tanstack/react-router'

import { PersonalNotificationsPage } from '@/components/personal-notifications-page'

export const Route = createFileRoute('/dashboard/preferences/notifications')({
    component: PersonalNotificationsPage,
})

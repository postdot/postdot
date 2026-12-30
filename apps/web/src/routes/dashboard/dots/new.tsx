import { createFileRoute } from '@tanstack/react-router'

import { DotCreatePage } from '@/components/dots/dot-create-page'

export const Route = createFileRoute('/dashboard/dots/new')({ component: DotCreatePage })

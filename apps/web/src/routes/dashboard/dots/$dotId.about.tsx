import { createFileRoute } from '@tanstack/react-router'

import { DotAboutPage } from '@/components/dots/dot-about-page'

export const Route = createFileRoute('/dashboard/dots/$dotId/about')({ component: DotAboutRoute })

function DotAboutRoute() {
    const { dotId } = Route.useParams()
    return <DotAboutPage key={dotId} dotId={dotId} />
}

import { createFileRoute } from '@tanstack/react-router'

import { DocsRoot } from '@/components/docs-root'

export const Route = createFileRoute('/it/docs')({ component: DocsRootIt })

function DocsRootIt() {
    return <DocsRoot lang="it" />
}

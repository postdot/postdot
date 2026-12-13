import { createFileRoute } from '@tanstack/react-router'

import { DocsRoot } from '@/components/docs-root'

export const Route = createFileRoute('/de/docs')({ component: DocsRootDe })

function DocsRootDe() {
    return <DocsRoot lang="de" />
}

import { createFileRoute } from '@tanstack/react-router'

import { DocsRoot } from '@/components/docs-root'

export const Route = createFileRoute('/docs')({ component: DocsRootEn })

function DocsRootEn() {
    return <DocsRoot lang="en" />
}

import type { ReactNode } from 'react'

import { DashboardPageHeader } from '@/components/dashboard-page-header'
import type { PageColumnVariant } from '@/components/page-column'

/** Header for settings and project administration pages; these are navigation destinations and carry no return. */
export function AccessPageHeader({
    title,
    action,
    column,
    description,
    tabs,
}: {
    readonly title: string
    readonly action?: ReactNode
    readonly column?: PageColumnVariant
    readonly description?: string
    readonly tabs?: ReactNode
}) {
    return (
        <DashboardPageHeader
            action={action}
            column={column}
            description={description}
            tabs={tabs}
            title={title}
        />
    )
}

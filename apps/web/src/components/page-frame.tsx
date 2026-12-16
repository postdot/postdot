import type { ReactNode } from 'react'

import { DashboardPageHeader } from '@/components/dashboard-page-header'
import { PageColumn } from '@/components/page-column'

/**
 * One page frame (ADR-103 §2, SPEC-010 ANA-01): the page padding, the header row
 * and, when the page's job calls for it, its content column. Pages pass a title,
 * an optional action and their content; none of them composes its own anatomy.
 */
export function PageFrame({
    action,
    back,
    children,
    column,
    description,
    headerChildren,
    title,
}: {
    readonly action?: ReactNode
    readonly back?: ReactNode
    readonly children: ReactNode
    readonly column?: 'management' | 'reading'
    readonly description?: string
    readonly headerChildren?: ReactNode
    readonly title: string
}) {
    return (
        <main className="flex min-h-full min-w-0 flex-col px-4 py-8 page-sm:px-6 page-lg:px-8 page-lg:py-10 [&>*]:min-w-0 [&>section]:min-w-0 [&>section>*]:min-w-0 [&>section:not([aria-label]):not([aria-labelledby]):not([id])]:flex [&>section:not([aria-label]):not([aria-labelledby]):not([id])]:flex-1 [&>section:not([aria-label]):not([aria-labelledby]):not([id])]:flex-col">
            <DashboardPageHeader
                action={action}
                back={back}
                column={column}
                description={description}
                title={title}>
                {headerChildren}
            </DashboardPageHeader>
            {column ? <PageColumn variant={column}>{children}</PageColumn> : children}
        </main>
    )
}

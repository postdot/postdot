import { Link, useParams, useSearch } from '@tanstack/react-router'
import type { ReactNode } from 'react'

/**
 * GH #196: a person who can change the installation setting that blocks them gets a link
 * straight to it, inside the sentence that explains the block. The link keeps the current
 * project and workspace, so Settings still leads back to where the person was.
 */
export function InstallationSettingLink({
    children,
    hash,
    onNavigate,
    to,
}: {
    readonly children: ReactNode
    readonly hash: string
    /** Closes the surface the link sits in, such as a popover. */
    readonly onNavigate?: () => void
    readonly to: '/dashboard/settings/assistant' | '/dashboard/settings/email'
}) {
    const params: { readonly projectId?: string } = useParams({ strict: false })
    const search: { readonly projectId?: string; readonly workspaceId?: string } = useSearch({
        strict: false,
    })
    return (
        <Link
            className="font-medium text-foreground underline underline-offset-4 hover:no-underline"
            hash={hash}
            onClick={onNavigate}
            search={{
                projectId: params.projectId ?? search.projectId,
                workspaceId: search.workspaceId,
            }}
            to={to}>
            {children}
        </Link>
    )
}

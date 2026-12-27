import { buttonVariants } from '@postdot/ui/components/button'
import { LinkIcon } from '@solar-icons/react/linear/link'
import { Link } from '@tanstack/react-router'
import type { ComponentProps } from 'react'

import type { PublicationSummary } from '@/lib/api'
import { useProjectDashboard } from '@/lib/dashboard-context'
import { connectionNeedsRepair } from '@/lib/publication-lifecycle'
import * as m from '@/paraglide/messages.js'

/**
 * Whether a failed post waits for its channel to be reconnected. Trying again before that can
 * only fail again, so every place that offers a retry asks this first.
 */
export function useFailedForConnection(
    publication: Pick<PublicationSummary, 'channelId' | 'deliveryMode' | 'state'>
): boolean {
    const { connections } = useProjectDashboard()
    return connectionNeedsRepair(publication, connections)
}

/** The channel's own row in Channels, where its account is connected again. */
export function ReconnectChannelLink({
    publication,
    size = 'sm',
    variant = 'secondary',
    ...props
}: {
    readonly publication: Pick<PublicationSummary, 'channelId' | 'projectId'>
    readonly size?: 'xs' | 'sm'
    readonly variant?: 'default' | 'secondary'
} & Pick<ComponentProps<'a'>, 'aria-label'>) {
    return (
        <Link
            {...props}
            data-publication-connection-repair
            className={buttonVariants({ variant, size })}
            to="/dashboard/projects/$projectId/channels"
            params={{ projectId: publication.projectId }}
            hash={`publisher-connection-${publication.channelId}`}>
            <LinkIcon aria-hidden="true" />
            {m.publication_reconnect_channel()}
        </Link>
    )
}

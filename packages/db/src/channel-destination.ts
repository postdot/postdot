import { createHash } from 'node:crypto'

import type { DatabaseHandle } from './client'

export interface ChannelDestinationIdentity {
    readonly providerId: string
    readonly externalAccountId: string
    readonly externalAccountName: string | null
    readonly destinationType: string | null
    readonly destinationId: string | null
    readonly destinationName: string | null
    readonly endpointOrigin: string | null
    readonly endpointHash: string | null
}

function publicEndpointOrigin(value: string | null): string | null {
    if (value === null) return null
    try {
        const url = new URL(value)
        return url.protocol === 'https:' || url.protocol === 'http:' ? url.origin : null
    } catch {
        return null
    }
}

/** Non-secret identity only. Keep the public origin, never URL credentials, paths or queries. */
export function destinationIdentity(input: {
    providerId: string
    externalAccountId: string
    externalAccountName: string | null
    destinationType: string | null
    destinationId: string | null
    destinationName: string | null
    endpointUrl: string | null
}): ChannelDestinationIdentity {
    return {
        providerId: input.providerId,
        externalAccountId: input.externalAccountId,
        externalAccountName: input.externalAccountName,
        destinationType: input.destinationType,
        destinationId: input.destinationId,
        destinationName: input.destinationName,
        endpointOrigin: publicEndpointOrigin(input.endpointUrl),
        endpointHash:
            input.endpointUrl === null
                ? null
                : createHash('sha256').update(input.endpointUrl).digest('hex'),
    }
}

export function sameDestination(
    left: ChannelDestinationIdentity,
    right: ChannelDestinationIdentity
) {
    return (
        left.providerId === right.providerId &&
        left.externalAccountId === right.externalAccountId &&
        left.destinationType === right.destinationType &&
        left.destinationId === right.destinationId &&
        left.endpointHash === right.endpointHash
    )
}

export async function readChannelDestination(
    database: DatabaseHandle,
    projectId: string,
    channelId: string
) {
    const row = await database.sql
        .statement<
            {
                providerId: string
                externalAccountId: string
                externalAccountName: string | null
                destinationType: string | null
                destinationId: string | null
                destinationName: string | null
                endpointUrl: string | null
            },
            [string, string]
        >(`
        select cr.provider_id as providerId, cr.external_account_id as externalAccountId,
               cr.external_account_name as externalAccountName, c.destination_type as destinationType,
               c.destination_id as destinationId, c.destination_name as destinationName, c.endpoint_url as endpointUrl
        from project_channel_publishers b
        join publishers p on p.channel_id = b.channel_id and p.id = b.publisher_id
        join publisher_connections c on c.workspace_id = p.workspace_id and c.publisher_id = p.id
        join publisher_credentials cr on cr.workspace_id = c.workspace_id and cr.id = c.credential_id
        where b.project_id = ? and b.channel_id = ?
    `)
        .get(projectId, channelId)
    return row === null ? null : destinationIdentity(row)
}

/** This predicate is shared by claim, effect admission, retry and public state reads. */
export async function publicationDestinationConfirmed(
    database: DatabaseHandle,
    projectId: string,
    publicationId: string
) {
    return (
        (
            await database.sql
                .statement<{ confirmed: number }, [string, string]>(`
        select p.confirmed_destination_revision = c.destination_revision as confirmed
        from publications p join project_channel_contexts c on c.project_id = p.project_id and c.id = p.channel_id
        where p.project_id = ? and p.id = ?
    `)
                .get(projectId, publicationId)
        )?.confirmed === 1
    )
}

export async function verifyPublishedDestination(
    database: DatabaseHandle,
    projectId: string,
    publicationId: string,
    channelId: string
): Promise<{ readonly ok: boolean; readonly destination: ChannelDestinationIdentity | null }> {
    const current = await readChannelDestination(database, projectId, channelId)
    if (current === null) return { ok: true, destination: null }
    if (await publicationDestinationConfirmed(database, projectId, publicationId)) {
        return { ok: true, destination: current }
    }

    // A channel can be switched away and later reconnected to the original destination.
    const snapshot = await database.sql
        .statement<{ json: string | null }, [string, string]>(`
        select destination_snapshot_json as json
        from publication_execution_revisions
        where project_id = ?1 and publication_id = ?2
        order by created_at desc, id desc
        limit 1
    `)
        .get(projectId, publicationId)
    if (!snapshot?.json) return { ok: false, destination: null }

    const published = JSON.parse(snapshot.json) as ChannelDestinationIdentity
    return sameDestination(published, current)
        ? { ok: true, destination: current }
        : { ok: false, destination: null }
}

import {
    ChannelProfileCompiler,
    DomainInvariantError,
    createPublisher,
    requireNonBlank,
    requireTimestamp,
    isCustomHttpAuthentication,
    validateCustomHttpAuthenticationBinding,
    type Actor,
    type Channel,
    type CustomHttpAuthentication,
    type ChannelProfileDefinition,
    type Project,
    type Timestamp,
    type UtmParams,
} from '@postdot/core'

import {
    destinationIdentity,
    readChannelDestination,
    sameDestination,
    type ChannelDestinationIdentity,
} from './channel-destination'
import { defineTransaction, recordDatabaseCommitProject, type DatabaseHandle } from './client'
import { jsonExtractIntSql } from './sql/dialect'
import { createWorkspaceActorStore } from './workspace-actor-store'

export interface PublisherConnectionDestination {
    readonly type: 'account' | 'member' | 'organization' | 'channel'
    readonly id: string
    readonly name: string | null
}

export interface CreatePublisherConnectionInput {
    readonly projectId: string
    readonly channelId: string
    readonly subjectId: string
    readonly kind: string
    readonly credentialId: string
    readonly endpointUrl?: string | null
    readonly authentication?: CustomHttpAuthentication | null
    readonly destination?: PublisherConnectionDestination
    /** Replace the exact connection observed in a reconnectable state before reauth. */
    readonly replaceNonActiveConnection?: {
        readonly id: string
        readonly state: 'reconnect_required' | 'revoked'
    }
}

export interface PublisherConnectionPolicy {
    readonly defaultDestination?: (credential: {
        readonly externalAccountId: string
        readonly externalAccountName: string | null
    }) => PublisherConnectionDestination | null
    readonly validateDestination?: (destination: PublisherConnectionDestination) => boolean
    readonly endpointUrlRequired?: boolean
    readonly normalizeEndpointUrl?: (endpointUrl: string) => string | null
}

export interface DisconnectPublisherConnectionInput {
    readonly projectId: string
    readonly channelId: string
    readonly subjectId: string
}

export interface PublisherConnection {
    readonly id: string
    readonly projectId: string
    readonly publisherId: string
    readonly channelId: string
    readonly kind: string
    readonly credentialId: string
    readonly endpointUrl: string | null
    readonly authentication: CustomHttpAuthentication | null
    readonly destination: PublisherConnectionDestination | null
    readonly providerId: string
    readonly externalAccountId: string
    readonly externalAccountName: string | null
    readonly scopes: string[]
    readonly state: 'active' | 'reconnect_required' | 'revoked'
    readonly connectedByActorId: string
    readonly createdAt: Timestamp
    readonly updatedAt: Timestamp
}

export interface PublisherExecutionMedia {
    readonly id: string
    readonly projectId: string
    readonly executionRevisionId: string
    readonly targetRevisionMediaId: string
    readonly assetId: string
    readonly representationId: string
    readonly position: number
    readonly contentPath: string
    readonly role: string | null
    readonly accessibilityText: string | null
    /** The continuation message it belongs to; null is the channel's first message. */
    readonly threadPosition: number | null
    readonly originalFilename: string
    readonly contentType: string
    readonly family: 'image' | 'video' | 'audio' | 'document'
    readonly byteSize: number
    readonly sha256: string
    readonly width: number | null
    readonly height: number | null
    readonly durationMs: number | null
    readonly storeId: string
    readonly objectKey: string
}

export interface PublisherExecutionTarget {
    readonly jobId: string
    readonly projectId: string
    readonly publicationId: string
    readonly scheduledAt: number | null
    /**
     * When this execution's pinned revision was created: the first attempt's
     * time, stable across a retry of the same job. A provider that has to
     * reproduce the same remote identity after a retry derives its timestamp
     * from here instead of reading the clock again.
     */
    readonly executionStartedAt: number
    readonly executionRevisionId: string
    readonly profileVersionId: string
    readonly mediaReferenceCount: number
    readonly profile: ChannelProfileDefinition
    readonly content: Readonly<Record<string, unknown>>
    /**
     * Tracking params frozen with the pinned target revision, or null when
     * no tracking was in effect for it. Dispatch recomposes the tracked
     * form from these on every attempt; absent means no tracking.
     */
    readonly utmParams?: UtmParams | null
    readonly publisherId: string
    readonly channelId: string
    readonly channelName: string
    readonly kind: string
    readonly credentialId: string
    readonly externalAccountId: string
    readonly destination: PublisherConnectionDestination | null
    readonly providerId: string
    readonly providerApplicationId?: string | null
    readonly credentialState: 'active' | 'reconnect_required' | 'revoked'
    readonly credentialExpiresAt: number | null
    readonly endpointUrl: string | null
    readonly authentication: CustomHttpAuthentication | null
    readonly attempt: number
    readonly media: readonly PublisherExecutionMedia[]
}

export type CreatePublisherConnectionResult =
    | { readonly kind: 'created'; readonly connection: PublisherConnection }
    | { readonly kind: 'not_found' }
    | { readonly kind: 'invalid_credential' }
    | { readonly kind: 'credential_unavailable' }
    | { readonly kind: 'publisher_exists' }
    | { readonly kind: 'incompatible_profile' }
    | { readonly kind: 'invalid_connection' }

export type DisconnectPublisherConnectionResult =
    | { readonly kind: 'disconnected'; readonly connection: PublisherConnection }
    | { readonly kind: 'not_found' }
    | { readonly kind: 'active_work' }

interface ProjectRow {
    readonly id: string
    readonly name: string
    readonly timeZone: string
    readonly workspaceId: string | null
    readonly primaryCategoryId: string | null
    readonly clientId?: string | null
    readonly marketingEnabled?: number
    readonly createdAt: number
    readonly updatedAt: number
}

interface ActorRow {
    readonly id: string
    readonly projectId: string
    readonly kind: Actor['kind']
    readonly subjectId: string
    readonly displayName: string
    readonly createdAt: number
    readonly updatedAt: number
}

interface ChannelRow {
    readonly id: string
    readonly projectId: string
    readonly name: string
    readonly profileId: string
    readonly profileVersionId: string
    readonly state: 'active' | 'archived'
    readonly archivedAt: number | null
    readonly revision: number
    readonly executionMode?: 'automatic' | 'manual'
    readonly createdAt: number
    readonly updatedAt: number
}

interface CredentialRow {
    readonly id: string
    readonly providerId: string
    readonly externalAccountId: string
    readonly externalAccountName: string | null
    readonly scopesJson: string
    readonly state: 'active' | 'reconnect_required' | 'revoked'
}

interface PublisherConnectionRow extends Omit<
    PublisherConnection,
    'externalAccountName' | 'scopes' | 'state' | 'authentication' | 'destination'
> {
    readonly externalAccountName: string | null
    readonly scopesJson: string
    readonly state: 'active' | 'reconnect_required' | 'revoked'
    readonly authenticationJson: string | null
    readonly destinationType: string | null
    readonly destinationId: string | null
    readonly destinationName: string | null
}

interface PublisherRow {
    readonly id: string
}

interface ChannelProfileRow {
    readonly profileJson: string
}

interface ExecutionJobRow {
    readonly jobId: string
    readonly projectId: string
    readonly workspaceId: string
    readonly publicationId: string
    readonly channelId: string
    readonly channelName: string
    readonly scheduledAt: number | null
    readonly attempt: number
    readonly executionStartedAt: number
    readonly executionRevisionId: string
    readonly profileVersionId: string
    readonly mediaReferenceCount: number
    readonly contentJson: string
    readonly utmParamsJson: string | null
}

interface ExecutionPublisherRow {
    readonly profileJson: string
    readonly publisherId: string
    readonly kind: string
    readonly credentialId: string
    readonly endpointUrl: string | null
    readonly authenticationJson: string | null
    readonly destinationType: string | null
    readonly destinationId: string | null
    readonly destinationName: string | null
    readonly externalAccountId: string
    readonly providerId: string
    readonly providerApplicationId: string | null
    readonly credentialState: PublisherExecutionTarget['credentialState']
    readonly credentialExpiresAt: number | null
}

interface ScheduledPublicationRow {
    readonly id: string
    readonly projectId: string
    readonly scheduledAt: number
}

export interface PublisherStoreOptions {
    readonly credentialRevoker: {
        readonly revokePublisherCredentialIfUnreferenced: (
            projectId: string,
            credentialId: string
        ) => void
    }
    readonly connectionPolicies?: Readonly<Record<string, PublisherConnectionPolicy>>
    readonly now?: () => number
    readonly createId?: () => string
}

function parseScopes(scopesJson: string): string[] {
    const parsed: unknown = JSON.parse(scopesJson)
    if (!Array.isArray(parsed) || !parsed.every(scope => typeof scope === 'string')) {
        throw new Error('Stored publisher credential scopes are invalid')
    }
    return parsed.map(scope => requireNonBlank(scope, 'scope'))
}

function credentialFields(row: CredentialRow) {
    return {
        credentialId: row.id,
        providerId: row.providerId,
        externalAccountId: row.externalAccountId,
        externalAccountName: row.externalAccountName,
        scopes: parseScopes(row.scopesJson),
        state: row.state,
    } as const
}

export function createPublisherStore(database: DatabaseHandle, options: PublisherStoreOptions) {
    const sql = database.sql
    const now = options.now ?? Date.now
    const createId = options.createId ?? (() => crypto.randomUUID())

    const loadProjectStatement = sql.statement<ProjectRow, [projectId: string]>(`
        select id,
               name,
               time_zone as timeZone,
               workspace_id as workspaceId,
               primary_category_id as primaryCategoryId,
               client_id as clientId,
               marketing_enabled as marketingEnabled,
               created_at as createdAt,
               updated_at as updatedAt
        from projects
        where id = ?1
    `)
    const loadActorStatement = sql.statement<ActorRow, [projectId: string, subjectId: string]>(`
        select id,
               project_id as projectId,
               kind,
               subject_id as subjectId,
               display_name as displayName,
               created_at as createdAt,
               updated_at as updatedAt
        from actors
        where project_id = ?1
          and subject_id = ?2
          and kind in ('human', 'agent', 'api_token')
        order by created_at, id
        limit 1
    `)
    const loadChannelStatement = sql.statement<ChannelRow, [projectId: string, channelId: string]>(`
        select channels.id,
               channels.project_id as projectId,
               channels.name,
               channel_profiles.profile_id as profileId,
               channels.profile_version_id as profileVersionId,
               channels.state,
               channels.archived_at as archivedAt,
               channels.revision,
               channels.execution_mode as executionMode,
               channels.created_at as createdAt,
               channels.updated_at as updatedAt
        from project_channel_contexts as channels
        inner join project_channel_profile_contexts as channel_profiles
            on channel_profiles.project_id = channels.project_id
           and channel_profiles.channel_id = channels.id
           and channel_profiles.id = channels.profile_version_id
        where channels.project_id = ?1
          and channels.id = ?2
    `)
    const loadChannelProfileStatement = sql.statement<
        ChannelProfileRow,
        [projectId: string, profileVersionId: string]
    >(`
        select profile_json as profileJson
        from project_channel_profile_contexts as channel_profile_versions
        where project_id = ?1
          and id = ?2
          and state <> 'disabled'
    `)
    const loadCredentialStatement = sql.statement<
        CredentialRow,
        [projectId: string, credentialId: string]
    >(`
        select id,
               provider_id as providerId,
               external_account_id as externalAccountId,
               external_account_name as externalAccountName,
               scopes as scopesJson,
               state
        from project_publisher_credential_contexts as publisher_credentials
        where project_id = ?1
          and id = ?2
    `)
    const loadPublisherForChannelStatement = sql.statement<
        PublisherRow,
        [projectId: string, channelId: string]
    >(`
        select id
        from project_publisher_contexts as publishers
        where project_id = ?1
          and channel_id = ?2
        limit 1
    `)
    const publisherConnectionColumns = `
        publisher_connections.id,
        publisher_connections.project_id as projectId,
        publisher_connections.publisher_id as publisherId,
        publishers.channel_id as channelId,
        publishers.kind,
        publisher_connections.credential_id as credentialId,
        publisher_connections.endpoint_url as endpointUrl,
        publisher_connections.authentication_json as authenticationJson,
        publisher_connections.destination_type as destinationType,
        publisher_connections.destination_id as destinationId,
        publisher_connections.destination_name as destinationName,
        publisher_credentials.provider_id as providerId,
        publisher_credentials.external_account_id as externalAccountId,
        publisher_credentials.external_account_name as externalAccountName,
        publisher_credentials.scopes as scopesJson,
        publisher_credentials.state,
        publisher_connections.connected_by_actor_id as connectedByActorId,
        publisher_connections.created_at as createdAt,
        publisher_connections.updated_at as updatedAt
    `
    const listPublisherConnectionsStatement = sql.statement<
        PublisherConnectionRow,
        [projectId: string]
    >(`
        select ${publisherConnectionColumns}
        from project_publisher_connection_contexts as publisher_connections
        inner join project_publisher_contexts as publishers
            on publishers.project_id = publisher_connections.project_id
           and publishers.id = publisher_connections.publisher_id
        inner join project_publisher_credential_contexts as publisher_credentials
            on publisher_credentials.project_id = publisher_connections.project_id
           and publisher_credentials.id = publisher_connections.credential_id
        where publisher_connections.project_id = ?1
        order by publisher_connections.created_at, publisher_connections.id
    `)
    /**
     * Active channels per provider for the whole installation. A platform whose
     * connection is a pasted token has no stored application to read, so the
     * connected channel is the proof its setup works.
     */
    const countPublisherConnectionsByProviderStatement = sql.statement<{
        readonly providerId: string
        readonly count: number | string
    }>(`
        select publisher_credentials.provider_id as providerId,
               count(distinct channels.id) as count
        from publisher_credentials
        join publisher_connections
          on publisher_connections.workspace_id = publisher_credentials.workspace_id
         and publisher_connections.credential_id = publisher_credentials.id
        join publishers
          on publishers.workspace_id = publisher_connections.workspace_id
         and publishers.id = publisher_connections.publisher_id
        join channels
          on channels.workspace_id = publishers.workspace_id
         and channels.id = publishers.channel_id
        where publisher_credentials.state != 'revoked'
          and channels.state = 'active'
        group by publisher_credentials.provider_id
        order by publisher_credentials.provider_id
    `)
    const loadPublisherConnectionStatement = sql.statement<
        PublisherConnectionRow,
        [projectId: string, channelId: string]
    >(`
        select ${publisherConnectionColumns}
        from project_publisher_connection_contexts as publisher_connections
        inner join project_publisher_contexts as publishers
            on publishers.project_id = publisher_connections.project_id
           and publishers.id = publisher_connections.publisher_id
        inner join project_publisher_credential_contexts as publisher_credentials
            on publisher_credentials.project_id = publisher_connections.project_id
           and publisher_credentials.id = publisher_connections.credential_id
        where publisher_connections.project_id = ?1
          and publishers.channel_id = ?2
        limit 1
    `)
    // Split across two small base-table queries so PostgreSQL avoids multi-view
    // join planning (>100 ms per call) while holding a serializable snapshot.
    const loadExecutionJobStatement = sql.statement<
        ExecutionJobRow,
        [jobId: string, claimToken: string]
    >(`
        select jobs.id as jobId,
               jobs.project_id as projectId,
               attachments.workspace_id as workspaceId,
               jobs.publication_id as publicationId,
               publications.channel_id as channelId,
               channels.name as channelName,
               publications.scheduled_at as scheduledAt,
               jobs.attempts as attempt,
               execution.created_at as executionStartedAt,
               execution.id as executionRevisionId,
               execution.profile_version_id as profileVersionId,
               execution.media_reference_count as mediaReferenceCount,
               execution.content_json as contentJson,
               targets.utm_params_json as utmParamsJson
        from jobs
        inner join publications
            on publications.project_id = jobs.project_id
           and publications.id = jobs.publication_id
        inner join publication_execution_revisions as execution
            on execution.project_id = jobs.project_id
           and execution.job_id = jobs.id
           and execution.publication_id = jobs.publication_id
        inner join publication_target_revisions as targets
            on targets.project_id = execution.project_id
           and targets.id = execution.target_revision_id
           and targets.publication_id = jobs.publication_id
        inner join project_channel_attachments as attachments
            on attachments.project_id = publications.project_id
           and attachments.channel_id = publications.channel_id
        inner join channels
            on channels.workspace_id = attachments.workspace_id
           and channels.id = attachments.channel_id
        where jobs.id = ?1
          and jobs.claim_token = ?2
          and jobs.state = 'running'
          and jobs.effect_started_at is not null
          and publications.state = 'publishing'
          and (execution.destination_snapshot_json is null or ${jsonExtractIntSql(sql.dialect, 'execution.destination_snapshot_json', ['revision'])} = channels.destination_revision)
        limit 1
    `)
    const loadExecutionPublisherStatement = sql.statement<
        ExecutionPublisherRow,
        [projectId: string, workspaceId: string, channelId: string, profileVersionId: string]
    >(`
        select channel_profiles.profile_json as profileJson,
               publishers.id as publisherId,
               publishers.kind,
               publisher_connections.credential_id as credentialId,
               publisher_connections.endpoint_url as endpointUrl,
               publisher_connections.authentication_json as authenticationJson,
               publisher_connections.destination_type as destinationType,
               publisher_connections.destination_id as destinationId,
               publisher_connections.destination_name as destinationName,
               publisher_credentials.external_account_id as externalAccountId,
               publisher_credentials.provider_id as providerId,
               publisher_credentials.provider_application_id as providerApplicationId,
               publisher_credentials.state as credentialState,
               publisher_credentials.expires_at as credentialExpiresAt
        from project_channel_publishers as channel_publishers
        inner join publishers
            on publishers.workspace_id = ?2
           and publishers.channel_id = channel_publishers.channel_id
           and publishers.id = channel_publishers.publisher_id
        inner join publisher_connections
            on publisher_connections.workspace_id = publishers.workspace_id
           and publisher_connections.publisher_id = publishers.id
        inner join publisher_credentials
            on publisher_credentials.workspace_id = publisher_connections.workspace_id
           and publisher_credentials.id = publisher_connections.credential_id
        inner join channel_profile_versions as channel_profiles
            on channel_profiles.workspace_id = publishers.workspace_id
           and channel_profiles.channel_id = publishers.channel_id
           and channel_profiles.id = ?4
        where channel_publishers.project_id = ?1
          and channel_publishers.channel_id = ?3
        limit 1
    `)
    const listPublisherExecutionMediaStatement = sql.statement<
        PublisherExecutionMedia,
        [projectId: string, executionRevisionId: string]
    >(`
        select execution_media.id,
               execution_media.project_id as projectId,
               execution_media.execution_revision_id as executionRevisionId,
               execution_media.target_revision_media_id as targetRevisionMediaId,
               execution_media.asset_id as assetId,
               execution_media.representation_id as representationId,
               execution_media.position,
               execution_media.content_path as contentPath,
               execution_media.role,
               execution_media.accessibility_text as accessibilityText,
               execution_media.thread_position as threadPosition,
               assets.original_filename as originalFilename,
               representations.detected_content_type as contentType,
               representations.family,
               representations.byte_size as byteSize,
               representations.sha256,
               representations.width,
               representations.height,
               representations.duration_ms as durationMs,
               representations.store_id as storeId,
               representations.object_key as objectKey
        from publication_execution_revision_media as execution_media
        inner join media_assets as assets
            on assets.project_id = execution_media.project_id
           and assets.id = execution_media.asset_id
        inner join media_representations as representations
            on representations.project_id = execution_media.project_id
           and representations.asset_id = execution_media.asset_id
           and representations.id = execution_media.representation_id
           and representations.state = 'ready'
        where execution_media.project_id = ?1
          and execution_media.execution_revision_id = ?2
        order by execution_media.position, execution_media.id
    `)
    const listUnqueuedScheduledPublicationsStatement = sql.statement<
        ScheduledPublicationRow,
        [channelId: string]
    >(`
        select publications.id,
               publications.project_id as projectId,
               publications.scheduled_at as scheduledAt
        from publications
        where publications.channel_id = ?1
          and publications.state = 'scheduled'
          and publications.delivery_mode = 'automatic'
          and publications.review_state = 'compatible'
          and publications.target_revision_id is not null
          and publications.scheduled_at is not null
          and not exists (
              select 1
              from jobs
              where jobs.project_id = publications.project_id
                and jobs.publication_id = publications.id
          )
        order by publications.scheduled_at, publications.id
    `)
    const loadActiveWorkStatement = sql.statement<{ id: string }, [channelId: string]>(`
        select publications.id
        from publications
        where publications.channel_id = ?1
          and publications.state in ('scheduled', 'ready', 'publishing')

        union all

        select jobs.id
        from jobs
        inner join publications
            on publications.project_id = jobs.project_id
           and publications.id = jobs.publication_id
        where publications.channel_id = ?1
          and jobs.state in ('pending', 'running')
        limit 1
    `)
    const insertPublisherStatement = sql.statement<
        void,
        [id: string, projectId: string, channelId: string, kind: string, timestamp: number]
    >(`
        insert into publishers (
            id, workspace_id, channel_id, kind, created_at, updated_at
        ) values (?1, (select workspace_id from projects where id = ?2), ?3, ?4, ?5, ?5)
    `)
    const insertConnectionStatement = sql.statement<
        void,
        [
            id: string,
            projectId: string,
            publisherId: string,
            credentialId: string,
            endpointUrl: string | null,
            authenticationJson: string | null,
            destinationType: string | null,
            destinationId: string | null,
            destinationName: string | null,
            connectedByActorId: string,
            timestamp: number,
        ]
    >(`
        insert into publisher_connections (
            id,
            workspace_id,
            publisher_id,
            credential_id,
            endpoint_url,
            authentication_json,
            destination_type,
            destination_id,
            destination_name,
            connected_by_actor_id,
            created_at,
            updated_at
        ) values (?1, (select workspace_id from projects where id = ?2), ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?11)
    `)
    const insertJobStatement = sql.statement<
        void,
        [id: string, projectId: string, publicationId: string, runAt: number, timestamp: number]
    >(`
        insert into jobs (
            id,
            project_id,
            publication_id,
            state,
            run_at,
            created_at,
            updated_at
        ) values (?1, ?2, ?3, 'pending', ?4, ?5, ?5)
    `)
    const insertAuditEventStatement = sql.statement<
        void,
        [
            id: string,
            projectId: string,
            actorId: string,
            action: string,
            entityType: string,
            entityId: string,
            metadataJson: string,
            timestamp: number,
        ]
    >(`
        insert into audit_events (
            id,
            project_id,
            actor_id,
            action,
            entity_type,
            entity_id,
            metadata_json,
            created_at
        ) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
    `)
    const activeAttachmentStatement = sql.statement<
        { found: number },
        [projectId: string, channelId: string]
    >(`
        select 1 as found
        from project_channel_attachments
        where project_id = ?1
          and channel_id = ?2
          and state = 'active'
    `)
    const workspaceActors = createWorkspaceActorStore(database, { now, createId })
    const deletePublisherStatement = sql.statement<
        { changes: number },
        [projectId: string, publisherId: string]
    >(`
        delete from publishers
        where id = ?2
          and exists (
              select 1
              from project_publisher_contexts as visible
              where visible.project_id = ?1
                and visible.id = publishers.id
          )
    `)

    const createPublisherConnectionTransaction = defineTransaction(
        database,
        async (input: CreatePublisherConnectionInput): Promise<CreatePublisherConnectionResult> => {
            const projectRow = await loadProjectStatement.get(input.projectId)
            const actorRow = await loadActorStatement.get(input.projectId, input.subjectId)
            const channelRow = await loadChannelStatement.get(input.projectId, input.channelId)
            if (projectRow === null || actorRow === null || channelRow === null) {
                return { kind: 'not_found' }
            }
            if (channelRow.state !== 'active') {
                throw new DomainInvariantError(
                    'invalid_transition',
                    `Cannot connect a publisher to an ${channelRow.state} channel`
                )
            }
            // A detached project keeps historical reads but cannot change the connection.
            if (
                (await activeAttachmentStatement.get(input.projectId, input.channelId)) === null ||
                projectRow.workspaceId === null
            ) {
                return { kind: 'not_found' }
            }
            const workspaceActor = await workspaceActors.ensureFromProjectActor({
                workspaceId: projectRow.workspaceId,
                projectActorId: actorRow.id,
            })
            if (workspaceActor === null) return { kind: 'not_found' }

            const credentialRow = await loadCredentialStatement.get(
                input.projectId,
                input.credentialId
            )
            if (credentialRow === null || credentialRow.providerId !== input.kind) {
                return { kind: 'invalid_credential' }
            }
            if (credentialRow.state !== 'active') {
                return { kind: 'credential_unavailable' }
            }

            const connectionSettings = normalizeConnectionSettings(
                input,
                credentialRow,
                options.connectionPolicies?.[input.kind]
            )
            if (!connectionSettings.valid) return { kind: 'invalid_connection' }

            const profileRow = await loadChannelProfileStatement.get(
                input.projectId,
                channelRow.profileVersionId
            )
            // A channel published by hand keeps its platform rules but never gets a publisher.
            if (
                profileRow === null ||
                channelRow.executionMode === 'manual' ||
                !isCompatiblePublisherProfile(
                    profileRow.profileJson,
                    input.kind,
                    connectionSettings.authentication
                )
            ) {
                return { kind: 'incompatible_profile' }
            }

            const storedIdentity = (
                await sql
                    .statement<{ json: string | null }, [string, string]>(
                        'select destination_identity_json as json from project_channel_contexts as channels where project_id = ? and id = ?'
                    )
                    .get(input.projectId, input.channelId)
            )?.json
            const previousIdentity: ChannelDestinationIdentity | null = storedIdentity
                ? JSON.parse(storedIdentity)
                : await readChannelDestination(database, input.projectId, input.channelId)
            const nextIdentity = destinationIdentity({
                providerId: credentialRow.providerId,
                externalAccountId: credentialRow.externalAccountId,
                externalAccountName: credentialRow.externalAccountName,
                destinationType: connectionSettings.destination?.type ?? null,
                destinationId: connectionSettings.destination?.id ?? null,
                destinationName: connectionSettings.destination?.name ?? null,
                endpointUrl: connectionSettings.endpointUrl,
            })
            const existingConnection = await loadPublisherConnectionStatement.get(
                input.projectId,
                input.channelId
            )
            if (existingConnection !== null) {
                const replacement = input.replaceNonActiveConnection
                if (
                    replacement === undefined ||
                    replacement.id !== existingConnection.id ||
                    (replacement.state !== 'reconnect_required' &&
                        replacement.state !== 'revoked') ||
                    (existingConnection.state === 'active' &&
                        existingConnection.credentialId !== credentialRow.id)
                ) {
                    return { kind: 'publisher_exists' }
                }

                const deleted = await deletePublisherStatement.run(
                    input.projectId,
                    existingConnection.publisherId
                )
                if (deleted.changes < 1) return { kind: 'publisher_exists' }

                if (existingConnection.credentialId !== credentialRow.id) {
                    options.credentialRevoker.revokePublisherCredentialIfUnreferenced(
                        input.projectId,
                        existingConnection.credentialId
                    )
                }
            }

            await sql
                .statement(
                    `update channels set destination_identity_json = ?, destination_revision = destination_revision + ? where id = ? and exists (select 1 from project_channel_contexts as visible where visible.project_id = ? and visible.id = channels.id)`
                )
                .run(
                    JSON.stringify(nextIdentity),
                    previousIdentity !== null && !sameDestination(previousIdentity, nextIdentity)
                        ? 1
                        : 0,
                    input.channelId,
                    input.projectId
                )

            const timestamp = requireTimestamp(now(), 'now')
            const project = toProject(projectRow)
            const actor = toActor(actorRow)
            const channel = toChannel(channelRow)
            const publisher = createPublisher({
                id: createId(),
                project,
                channel,
                kind: input.kind,
                now: timestamp,
            })
            const connectionId = createId()

            await insertPublisherStatement.run(
                publisher.id,
                publisher.projectId,
                publisher.channelId,
                publisher.kind,
                timestamp
            )
            await insertConnectionStatement.run(
                connectionId,
                publisher.projectId,
                publisher.id,
                credentialRow.id,
                connectionSettings.endpointUrl,
                connectionSettings.authentication === null
                    ? null
                    : JSON.stringify(connectionSettings.authentication),
                connectionSettings.destination?.type ?? null,
                connectionSettings.destination?.id ?? null,
                connectionSettings.destination?.name ?? null,
                workspaceActor.id,
                timestamp
            )
            // The connection is common: scheduled work in every attached project becomes executable.
            for (const publication of await listUnqueuedScheduledPublicationsStatement.all(
                publisher.channelId
            )) {
                await insertJobStatement.run(
                    createId(),
                    publication.projectId,
                    publication.id,
                    Math.max(publication.scheduledAt, timestamp),
                    timestamp
                )
            }
            recordDatabaseCommitProject(database, project.id)
            await insertAuditEventStatement.run(
                createId(),
                project.id,
                actor.id,
                'publisher.connected',
                'publisher',
                publisher.id,
                JSON.stringify({
                    kind: publisher.kind,
                    providerId: credentialRow.providerId,
                    replaced: existingConnection !== null,
                }),
                timestamp
            )

            return {
                kind: 'created',
                connection: {
                    id: connectionId,
                    projectId: publisher.projectId,
                    publisherId: publisher.id,
                    channelId: publisher.channelId,
                    kind: publisher.kind,
                    ...credentialFields(credentialRow),
                    endpointUrl: connectionSettings.endpointUrl,
                    authentication: connectionSettings.authentication,
                    destination: connectionSettings.destination,
                    connectedByActorId: workspaceActor.id,
                    createdAt: timestamp,
                    updatedAt: timestamp,
                },
            }
        }
    )

    const disconnectPublisherConnectionTransaction = defineTransaction(
        database,
        async (
            input: DisconnectPublisherConnectionInput
        ): Promise<DisconnectPublisherConnectionResult> => {
            const actorRow = await loadActorStatement.get(input.projectId, input.subjectId)
            const connection = await loadPublisherConnectionStatement.get(
                input.projectId,
                input.channelId
            )
            if (actorRow === null || connection === null) return { kind: 'not_found' }

            if ((await loadActiveWorkStatement.get(input.channelId)) !== null) {
                return { kind: 'active_work' }
            }

            const timestamp = requireTimestamp(now(), 'now')
            const identity = await readChannelDestination(
                database,
                input.projectId,
                input.channelId
            )
            if (identity !== null)
                await sql
                    .statement(
                        'update channels set destination_identity_json = coalesce(destination_identity_json, ?) where id = ? and exists (select 1 from project_channel_contexts as visible where visible.project_id = ? and visible.id = channels.id)'
                    )
                    .run(JSON.stringify(identity), input.channelId, input.projectId)
            const deleted = await deletePublisherStatement.run(
                input.projectId,
                connection.publisherId
            )
            if (deleted.changes < 1) return { kind: 'not_found' }

            options.credentialRevoker.revokePublisherCredentialIfUnreferenced(
                input.projectId,
                connection.credentialId
            )

            recordDatabaseCommitProject(database, input.projectId)
            await insertAuditEventStatement.run(
                createId(),
                input.projectId,
                actorRow.id,
                'publisher.disconnected',
                'publisher',
                connection.publisherId,
                JSON.stringify({ kind: connection.kind, providerId: connection.providerId }),
                timestamp
            )

            return { kind: 'disconnected', connection: toPublisherConnection(connection) }
        }
    )

    return {
        async hasChannelAccess(
            projectId: string,
            channelId: string,
            subjectId: string
        ): Promise<boolean> {
            return database.sql.transaction(async () => {
                const normalizedProjectId = requireNonBlank(projectId, 'projectId')
                const normalizedChannelId = requireNonBlank(channelId, 'channelId')
                const normalizedSubjectId = requireNonBlank(subjectId, 'subjectId')

                return (
                    (await loadActorStatement.get(normalizedProjectId, normalizedSubjectId)) !==
                        null &&
                    (await loadChannelStatement.get(normalizedProjectId, normalizedChannelId)) !==
                        null
                )
            }, 'deferred')
        },

        async getProjectActorId(projectId: string, subjectId: string): Promise<string | null> {
            const actor = await loadActorStatement.get(
                requireNonBlank(projectId, 'projectId'),
                requireNonBlank(subjectId, 'subjectId')
            )
            return actor?.id ?? null
        },

        async hasPublisherForChannel(projectId: string, channelId: string): Promise<boolean> {
            return (
                (await loadPublisherForChannelStatement.get(
                    requireNonBlank(projectId, 'projectId'),
                    requireNonBlank(channelId, 'channelId')
                )) !== null
            )
        },

        async getPublisherConnection(
            projectId: string,
            channelId: string,
            subjectId: string
        ): Promise<PublisherConnection | null> {
            return database.sql.transaction(async () => {
                const normalizedProjectId = requireNonBlank(projectId, 'projectId')
                const normalizedChannelId = requireNonBlank(channelId, 'channelId')
                const normalizedSubjectId = requireNonBlank(subjectId, 'subjectId')
                if (
                    (await loadActorStatement.get(normalizedProjectId, normalizedSubjectId)) ===
                    null
                ) {
                    return null
                }

                const connection = await loadPublisherConnectionStatement.get(
                    normalizedProjectId,
                    normalizedChannelId
                )
                return connection === null ? null : toPublisherConnection(connection)
            }, 'deferred')
        },

        async getPublisherExecutionTarget(
            jobId: string,
            claimToken: string
        ): Promise<PublisherExecutionTarget | null> {
            return database.sql.transaction(async () => {
                const job = await loadExecutionJobStatement.get(
                    requireNonBlank(jobId, 'jobId'),
                    requireNonBlank(claimToken, 'claimToken')
                )
                if (job === null) return null
                const publisher = await loadExecutionPublisherStatement.get(
                    job.projectId,
                    job.workspaceId,
                    job.channelId,
                    job.profileVersionId
                )
                if (publisher === null) return null
                const media = await listPublisherExecutionMediaStatement.all(
                    job.projectId,
                    job.executionRevisionId
                )
                if (media.length !== job.mediaReferenceCount) {
                    throw new Error(
                        `Execution revision ${job.executionRevisionId} has incomplete media references`
                    )
                }
                return {
                    jobId: job.jobId,
                    projectId: job.projectId,
                    publicationId: job.publicationId,
                    scheduledAt: job.scheduledAt,
                    executionStartedAt: job.executionStartedAt,
                    executionRevisionId: job.executionRevisionId,
                    profileVersionId: job.profileVersionId,
                    mediaReferenceCount: job.mediaReferenceCount,
                    profile: parseProfile(publisher.profileJson),
                    content: parseJsonObject(job.contentJson),
                    utmParams: parseFrozenUtmParams(job.utmParamsJson),
                    publisherId: publisher.publisherId,
                    channelId: job.channelId,
                    channelName: job.channelName,
                    kind: publisher.kind,
                    credentialId: publisher.credentialId,
                    externalAccountId: publisher.externalAccountId,
                    destination: parseDestination(publisher),
                    providerId: publisher.providerId,
                    providerApplicationId: publisher.providerApplicationId,
                    credentialState: publisher.credentialState,
                    credentialExpiresAt: publisher.credentialExpiresAt,
                    endpointUrl: publisher.endpointUrl,
                    authentication: parseAuthentication(publisher.authenticationJson),
                    attempt: job.attempt,
                    media,
                }
            }, 'deferred')
        },

        async createPublisherConnection(
            input: CreatePublisherConnectionInput
        ): Promise<CreatePublisherConnectionResult> {
            return createPublisherConnectionTransaction.immediate({
                ...input,
                projectId: requireNonBlank(input.projectId, 'projectId'),
                channelId: requireNonBlank(input.channelId, 'channelId'),
                subjectId: requireNonBlank(input.subjectId, 'subjectId'),
                kind: requireNonBlank(input.kind, 'kind'),
                credentialId: requireNonBlank(input.credentialId, 'credentialId'),
            })
        },

        async listPublisherConnections(
            projectId: string,
            subjectId: string
        ): Promise<PublisherConnection[] | null> {
            return database.sql.transaction(async () => {
                const normalizedProjectId = requireNonBlank(projectId, 'projectId')
                const normalizedSubjectId = requireNonBlank(subjectId, 'subjectId')
                if (
                    (await loadActorStatement.get(normalizedProjectId, normalizedSubjectId)) ===
                    null
                ) {
                    return null
                }

                return (await listPublisherConnectionsStatement.all(normalizedProjectId)).map(
                    toPublisherConnection
                )
            }, 'deferred')
        },

        async countPublisherConnectionsByProvider(): Promise<Readonly<Record<string, number>>> {
            const rows = await countPublisherConnectionsByProviderStatement.all()
            return Object.fromEntries(rows.map(row => [row.providerId, Number(row.count)] as const))
        },

        async disconnectPublisherConnection(
            input: DisconnectPublisherConnectionInput
        ): Promise<DisconnectPublisherConnectionResult> {
            return disconnectPublisherConnectionTransaction.immediate({
                ...input,
                projectId: requireNonBlank(input.projectId, 'projectId'),
                channelId: requireNonBlank(input.channelId, 'channelId'),
                subjectId: requireNonBlank(input.subjectId, 'subjectId'),
            })
        },
    }
}

function toProject(row: ProjectRow): Project {
    return {
        id: row.id,
        name: row.name,
        timeZone: row.timeZone,
        workspaceId: row.workspaceId,
        primaryCategoryId: row.primaryCategoryId,
        clientId: row.clientId ?? null,
        marketingEnabled: row.marketingEnabled === 1,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

function toActor(row: ActorRow): Actor {
    return {
        id: row.id,
        projectId: row.projectId,
        kind: row.kind,
        subjectId: row.subjectId,
        displayName: row.displayName,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

function toChannel(row: ChannelRow): Channel {
    return {
        id: row.id,
        projectId: row.projectId,
        name: row.name,
        profileId: row.profileId,
        profileVersionId: row.profileVersionId,
        state: row.state,
        archivedAt: row.archivedAt,
        revision: row.revision,
        executionMode: row.executionMode ?? 'automatic',
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

function isCompatiblePublisherProfile(
    profileJson: string,
    kind: string,
    authentication?: CustomHttpAuthentication | null
): boolean {
    let parsed: unknown
    try {
        parsed = JSON.parse(profileJson)
    } catch {
        return false
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return false
    const profile = parsed as ChannelProfileDefinition
    const compiled = new ChannelProfileCompiler().compile(profile)
    if (!compiled.ok) return false
    const execution = compiled.value.profile.execution
    if (kind === 'custom_http') {
        return (
            execution.kind === 'declarative_http' &&
            (authentication === undefined ||
                authentication === null ||
                validateCustomHttpAuthenticationBinding(execution, authentication).length === 0)
        )
    }
    return execution.kind === 'built_in' && execution.contractId === kind
}

function normalizeConnectionSettings(
    input: CreatePublisherConnectionInput,
    credential: CredentialRow,
    policy: PublisherConnectionPolicy | undefined
):
    | {
          readonly valid: true
          readonly endpointUrl: string | null
          readonly authentication: CustomHttpAuthentication | null
          readonly destination: PublisherConnectionDestination | null
      }
    | { readonly valid: false } {
    const endpointUrl = input.endpointUrl ?? null
    if (
        endpointUrl !== null &&
        (typeof endpointUrl !== 'string' || endpointUrl.trim().length === 0)
    ) {
        return { valid: false }
    }

    const authentication = input.authentication ?? null
    if (authentication !== null && !isCustomHttpAuthentication(authentication)) {
        return { valid: false }
    }

    if (input.kind === 'custom_http') {
        return endpointUrl !== null && authentication !== null && input.destination === undefined
            ? { valid: true, endpointUrl, authentication, destination: null }
            : { valid: false }
    }

    if (policy === undefined) return { valid: false }

    if (authentication !== null) return { valid: false }
    const normalizedEndpointUrl =
        endpointUrl === null
            ? null
            : policy.normalizeEndpointUrl === undefined
              ? null
              : policy.normalizeEndpointUrl(endpointUrl)
    if (endpointUrl !== null && normalizedEndpointUrl === null) return { valid: false }
    if (policy.endpointUrlRequired === true && normalizedEndpointUrl === null) {
        return { valid: false }
    }

    const destination =
        input.destination ??
        (policy.defaultDestination === undefined
            ? null
            : policy.defaultDestination({
                  externalAccountId: credential.externalAccountId,
                  externalAccountName: credential.externalAccountName,
              }))
    if (
        destination !== null &&
        (policy.validateDestination === undefined || !policy.validateDestination(destination))
    ) {
        return { valid: false }
    }
    return {
        valid: true,
        endpointUrl: normalizedEndpointUrl,
        authentication,
        destination,
    }
}

function parseProfile(value: string): ChannelProfileDefinition {
    let parsed: unknown
    try {
        parsed = JSON.parse(value)
    } catch {
        throw new Error('Stored channel profile is not valid JSON')
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Stored channel profile must be a JSON object')
    }
    const compiled = new ChannelProfileCompiler().compile(parsed as ChannelProfileDefinition)
    if (!compiled.ok) throw new Error('Stored channel profile is invalid')
    return compiled.value.profile
}

function parseAuthentication(value: string | null): CustomHttpAuthentication | null {
    if (value === null) return null
    let parsed: unknown
    try {
        parsed = JSON.parse(value)
    } catch {
        throw new Error('Stored publisher authentication is not valid JSON')
    }
    if (!isCustomHttpAuthentication(parsed)) {
        throw new Error('Stored publisher authentication is invalid')
    }
    return parsed
}

/**
 * The frozen tracking params of a target revision. A malformed snapshot
 * fails closed to no tracking instead of breaking dispatch: the approved
 * clean content is sent as written.
 */
function parseFrozenUtmParams(json: string | null): UtmParams | null {
    if (json === null) return null
    let parsed: unknown
    try {
        parsed = JSON.parse(json)
    } catch {
        return null
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    const source = (parsed as { source?: unknown }).source
    const medium = (parsed as { medium?: unknown }).medium
    if (typeof source !== 'string' || source.trim() === '') return null
    if (typeof medium !== 'string' || medium.trim() === '') return null
    const campaign = (parsed as { campaign?: unknown }).campaign
    return {
        source,
        medium,
        campaign: typeof campaign === 'string' && campaign.trim() !== '' ? campaign : null,
    }
}

function parseJsonObject(value: string): Readonly<Record<string, unknown>> {
    let parsed: unknown
    try {
        parsed = JSON.parse(value)
    } catch {
        throw new Error('Stored execution content is not valid JSON')
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Stored execution content must be a JSON object')
    }
    return parsed as Readonly<Record<string, unknown>>
}

function toPublisherConnection(row: PublisherConnectionRow): PublisherConnection {
    return {
        id: row.id,
        projectId: row.projectId,
        publisherId: row.publisherId,
        channelId: row.channelId,
        kind: row.kind,
        ...credentialFields({
            id: row.credentialId,
            providerId: row.providerId,
            externalAccountId: row.externalAccountId,
            externalAccountName: row.externalAccountName,
            scopesJson: row.scopesJson,
            state: row.state,
        }),
        endpointUrl: row.endpointUrl,
        authentication: parseAuthentication(row.authenticationJson),
        destination: parseDestination(row),
        connectedByActorId: row.connectedByActorId,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

function parseDestination(
    row: Pick<PublisherConnectionRow, 'destinationType' | 'destinationId' | 'destinationName'>
): PublisherConnectionDestination | null {
    if (
        row.destinationType === null &&
        row.destinationId === null &&
        row.destinationName === null
    ) {
        return null
    }
    if (row.destinationType === null || row.destinationId === null) {
        throw new Error('Stored publisher connection destination is incomplete')
    }
    if (
        row.destinationType !== 'account' &&
        row.destinationType !== 'member' &&
        row.destinationType !== 'organization' &&
        row.destinationType !== 'channel'
    ) {
        throw new Error('Stored publisher connection destination type is invalid')
    }
    return {
        type: row.destinationType,
        id: requireNonBlank(row.destinationId, 'destination id'),
        name:
            row.destinationName === null
                ? null
                : requireNonBlank(row.destinationName, 'destination name'),
    }
}

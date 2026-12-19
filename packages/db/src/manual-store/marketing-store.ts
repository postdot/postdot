import {
    requireCampaignColor,
    requireCampaignName,
    requireCampaignRange,
    requireNonBlank,
    requireTimestamp,
    type Campaign,
    type Project,
    type UtmParams,
} from '@postdot/core'

import { defineTransaction, recordDatabaseCommitProject, type DatabaseHandle } from '../client'
import { toProject } from './project-channel-mappers'
import type { ActorRow, ProjectRow } from './rows'

/**
 * Marketing tools: an opt-in mode per project that adds link tracking (UTM
 * parameters frozen with the target revision when it is pinned for
 * review/scheduling, then recomposed deterministically at dispatch from
 * the pinned clean content) and campaigns (a lightweight label on posts
 * whose name feeds utm_campaign).
 *
 * Everything here is off by default and invisible while it is off: the
 * campaign routes answer not found and the dispatch read reports the mode as
 * disabled, so no link is tracked. A project editor or a workspace manager
 * turns the mode on in the project settings; the routes check that role
 * before reaching this store.
 *
 * Every write records an audit event (`project.marketing_updated`,
 * `campaign.*`, `post.marketing_updated`) in the same transaction.
 */

export interface AuditEventInsert {
    readonly id: string
    readonly projectId: string
    readonly actorId: string
    readonly action: string
    readonly entityType: string
    readonly entityId: string
    readonly metadataJson: string | null
    readonly createdAt: number
}

export interface MarketingStoreOptions {
    readonly now: () => number
    readonly createId: () => string
    readonly loadActor: (projectId: string, subjectId: string) => Promise<ActorRow | null>
    readonly insertAuditEvent: (input: AuditEventInsert) => Promise<unknown>
}

export interface ProjectMarketing {
    readonly enabled: boolean
    /** The workspace that owns the project, when one does; managers of it may flip the mode. */
    readonly workspaceId: string | null
}

export interface SetProjectMarketingInput {
    readonly projectId: string
    readonly subjectId: string
    readonly enabled: boolean
}

export interface CreateCampaignInput {
    readonly projectId: string
    readonly subjectId: string
    readonly name: string
    readonly color?: string | null
    readonly startsAt?: number | null
    readonly endsAt?: number | null
}

export interface UpdateCampaignInput {
    readonly projectId: string
    readonly subjectId: string
    readonly campaignId: string
    /** Omit to keep the current value; null clears the optional fields. */
    readonly name?: string
    readonly color?: string | null
    readonly startsAt?: number | null
    readonly endsAt?: number | null
}

export interface DeleteCampaignInput {
    readonly projectId: string
    readonly subjectId: string
    readonly campaignId: string
}

export type CampaignWriteResult =
    | { readonly kind: 'written'; readonly campaign: Campaign }
    | { readonly kind: 'deleted'; readonly campaign: Campaign }
    | { readonly kind: 'not_found' }
    | { readonly kind: 'duplicate_name' }

export type CampaignDeleteResult =
    | { readonly kind: 'deleted'; readonly campaign: Campaign }
    | { readonly kind: 'not_found' }

export interface SetPostMarketingInput {
    readonly projectId: string
    readonly subjectId: string
    readonly postId: string
    /** Null unassigns the post from its campaign. */
    readonly campaignId: string | null
    readonly utmOptOut: boolean
}

export type PostMarketingWriteResult =
    | { readonly kind: 'written' }
    | { readonly kind: 'not_found' }
    | { readonly kind: 'invalid_campaign' }

export interface PostMarketing {
    readonly campaignId: string | null
    readonly campaignName: string | null
    readonly utmOptOut: boolean
}

/**
 * The live marketing inputs of one publication, for previews and admin
 * reads. Dispatch never reads this: it uses the params frozen with the
 * publication's target revision (see `readFrozenUtmParams`).
 */
export interface DispatchMarketing {
    readonly enabled: boolean
    readonly optOut: boolean
    readonly campaignName: string | null
}

interface CampaignRow {
    readonly id: string
    readonly projectId: string
    readonly name: string
    readonly color: string | null
    readonly startsAt: number | null
    readonly endsAt: number | null
    readonly createdAt: number
    readonly updatedAt: number
}

interface PostMarketingRow {
    readonly campaignId: string | null
    readonly utmOptOut: number
    readonly campaignName: string | null
}

interface DispatchMarketingRow {
    readonly enabled: number
    readonly optOut: number
    readonly campaignName: string | null
}

const dispatchMarketingSql = `
    select projects.marketing_enabled as enabled,
            posts.utm_opt_out as optOut,
            campaigns.name as campaignName
     from publications
     inner join projects on projects.id = publications.project_id
     inner join posts
         on posts.project_id = publications.project_id
        and posts.id = publications.post_id
     left join campaigns on campaigns.id = posts.campaign_id
     where publications.id = ?1`

/**
 * The provider a channel's connection would dispatch through, read through
 * the same views the publisher store uses, so the utm-preview endpoint
 * composes the same utm_source the worker will apply at publish time.
 */
const channelProviderIdSql = `
    select publisher_credentials.provider_id as providerId
     from project_publisher_connection_contexts as publisher_connections
     inner join project_publisher_contexts as publishers
         on publishers.project_id = publisher_connections.project_id
        and publishers.id = publisher_connections.publisher_id
     inner join project_publisher_credential_contexts as publisher_credentials
         on publisher_credentials.project_id = publisher_connections.project_id
        and publisher_credentials.id = publisher_connections.credential_id
     where publisher_connections.project_id = ?1
       and publishers.channel_id = ?2
     limit 1`

/**
 * The read half of the marketing store, standalone so the workflow worker can
 * open it on its own database handle without the write-side options. The
 * claimed job is the capability: no subject is checked here.
 */
export function createMarketingReader(database: DatabaseHandle) {
    const sql = database.sql
    const readDispatchMarketingStatement = sql.statement<
        DispatchMarketingRow,
        [publicationId: string]
    >(dispatchMarketingSql)
    const readChannelProviderIdStatement = sql.statement<
        { readonly providerId: string },
        [projectId: string, channelId: string]
    >(channelProviderIdSql)
    const readProjectMarketingEnabledStatement = sql.statement<
        { readonly enabled: number },
        [projectId: string]
    >(`select marketing_enabled as enabled from projects where id = ?1`)
    const readPostTrackingStatement = sql.statement<
        { readonly optOut: number; readonly campaignName: string | null },
        [projectId: string, postId: string]
    >(
        `select posts.utm_opt_out as optOut, campaigns.name as campaignName
         from posts
         left join campaigns on campaigns.id = posts.campaign_id
         where posts.project_id = ?1 and posts.id = ?2`
    )

    return {
        async readDispatchMarketing(publicationId: string): Promise<DispatchMarketing | null> {
            const row = await readDispatchMarketingStatement.get(
                requireNonBlank(publicationId, 'publicationId')
            )
            if (row === null) return null
            return {
                enabled: row.enabled === 1,
                optOut: row.optOut === 1,
                campaignName: row.campaignName,
            }
        },

        async readChannelProviderId(projectId: string, channelId: string): Promise<string | null> {
            const row = await readChannelProviderIdStatement.get(
                requireNonBlank(projectId, 'projectId'),
                requireNonBlank(channelId, 'channelId')
            )
            return row?.providerId ?? null
        },

        /**
         * The effective tracking params for a target revision being pinned
         * right now, or null when no link may be tracked (mode off, the
         * post opted out, or the channel has no publisher connection to
         * track through). A post row that does not exist yet (a scheduled
         * creation pinning before its post insert) reads as its defaults:
         * no opt-out, no campaign. Callers freeze the result with the
         * revision; later renames, toggles and opt-out changes must not
         * rewrite it.
         */
        async readFrozenUtmParams(
            projectId: string,
            postId: string,
            channelId: string
        ): Promise<UtmParams | null> {
            const normalizedProjectId = requireNonBlank(projectId, 'projectId')
            const row = await readProjectMarketingEnabledStatement.get(normalizedProjectId)
            if (row === null || row.enabled !== 1) return null
            const post = await readPostTrackingStatement.get(
                normalizedProjectId,
                requireNonBlank(postId, 'postId')
            )
            if (post?.optOut === 1) return null
            const providerId = await readChannelProviderIdStatement.get(
                normalizedProjectId,
                requireNonBlank(channelId, 'channelId')
            )
            if (providerId === null) return null
            return {
                source: providerId.providerId,
                medium: 'social',
                campaign: post?.campaignName ?? null,
            }
        },
    }
}

const campaignColumns = `
    id,
    project_id as projectId,
    name,
    color,
    starts_at as startsAt,
    ends_at as endsAt,
    created_at as createdAt,
    updated_at as updatedAt`

function toCampaign(row: CampaignRow): Campaign {
    return {
        id: row.id,
        projectId: row.projectId,
        name: row.name,
        color: row.color,
        startsAt: row.startsAt,
        endsAt: row.endsAt,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

export function createMarketingStore(database: DatabaseHandle, options: MarketingStoreOptions) {
    const sql = database.sql
    const now = options.now
    const createId = options.createId

    const loadProjectStatement = sql.statement<ProjectRow, [projectId: string]>(
        `select id,
                name,
                time_zone as timeZone,
                workspace_id as workspaceId,
                primary_category_id as primaryCategoryId,
                client_id as clientId,
                marketing_enabled as marketingEnabled,
                created_at as createdAt,
                updated_at as updatedAt
         from projects
         where id = ?1`
    )
    const loadCampaignStatement = sql.statement<
        CampaignRow,
        [projectId: string, campaignId: string]
    >(`select ${campaignColumns} from campaigns where project_id = ?1 and id = ?2`)
    const loadCampaignByNameStatement = sql.statement<
        { readonly id: string },
        [projectId: string, name: string]
    >(`select id from campaigns where project_id = ?1 and name = ?2`)
    const loadPostMarketingStatement = sql.statement<
        PostMarketingRow,
        [projectId: string, postId: string]
    >(
        `select posts.campaign_id as campaignId,
                posts.utm_opt_out as utmOptOut,
                campaigns.name as campaignName
         from posts
         left join campaigns on campaigns.id = posts.campaign_id
         where posts.project_id = ?1 and posts.id = ?2`
    )
    const listCampaignsStatement = sql.statement<CampaignRow, [projectId: string]>(
        `select ${campaignColumns} from campaigns where project_id = ?1 order by name, id`
    )
    const setProjectMarketingStatement = sql.statement<
        { readonly changes: number },
        [enabled: number, updatedAt: number, projectId: string]
    >(`update projects set marketing_enabled = ?1, updated_at = ?2 where id = ?3`)
    const insertCampaignStatement = sql.statement<
        void,
        [
            id: string,
            projectId: string,
            name: string,
            color: string | null,
            startsAt: number | null,
            endsAt: number | null,
            timestamp: number,
        ]
    >(
        `insert into campaigns (id, project_id, name, color, starts_at, ends_at, created_at, updated_at)
         values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)`
    )
    const updateCampaignStatement = sql.statement<
        { readonly changes: number },
        [
            name: string,
            color: string | null,
            startsAt: number | null,
            endsAt: number | null,
            updatedAt: number,
            projectId: string,
            campaignId: string,
        ]
    >(
        `update campaigns
         set name = ?1, color = ?2, starts_at = ?3, ends_at = ?4, updated_at = ?5
         where project_id = ?6 and id = ?7`
    )
    const deleteCampaignStatement = sql.statement<
        { readonly changes: number },
        [projectId: string, campaignId: string]
    >(`delete from campaigns where project_id = ?1 and id = ?2`)
    const setPostMarketingStatement = sql.statement<
        { readonly changes: number },
        [
            campaignId: string | null,
            utmOptOut: number,
            updatedAt: number,
            projectId: string,
            postId: string,
        ]
    >(
        `update posts set campaign_id = ?1, utm_opt_out = ?2, updated_at = ?3
         where project_id = ?4 and id = ?5`
    )
    const reader = createMarketingReader(database)

    const audit = async (
        action: string,
        projectId: string,
        actorId: string,
        entityType: string,
        entityId: string,
        metadata: Readonly<Record<string, unknown>>,
        createdAt: number
    ): Promise<void> => {
        recordDatabaseCommitProject(database, projectId)
        await options.insertAuditEvent({
            id: createId(),
            projectId,
            actorId,
            action,
            entityType,
            entityId,
            metadataJson: JSON.stringify(metadata),
            createdAt,
        })
    }

    const setProjectMarketingTransaction = defineTransaction(
        database,
        async (input: SetProjectMarketingInput): Promise<Project | null> => {
            const projectId = requireNonBlank(input.projectId, 'projectId')
            const actor = await options.loadActor(
                projectId,
                requireNonBlank(input.subjectId, 'subjectId')
            )
            const projectRow = await loadProjectStatement.get(projectId)
            if (actor === null || projectRow === null) return null

            const project = toProject(projectRow)
            const enabled = input.enabled === true
            if (project.marketingEnabled === enabled) return project

            const timestamp = requireTimestamp(now(), 'now')
            await setProjectMarketingStatement.run(enabled ? 1 : 0, timestamp, projectId)
            await audit(
                'project.marketing_updated',
                projectId,
                actor.id,
                'project',
                projectId,
                { enabled },
                timestamp
            )
            return { ...project, marketingEnabled: enabled, updatedAt: timestamp }
        }
    )

    const createCampaignTransaction = defineTransaction(
        database,
        async (input: CreateCampaignInput): Promise<CampaignWriteResult> => {
            const projectId = requireNonBlank(input.projectId, 'projectId')
            const actor = await options.loadActor(
                projectId,
                requireNonBlank(input.subjectId, 'subjectId')
            )
            if (actor === null) return { kind: 'not_found' }
            const projectRow = await loadProjectStatement.get(projectId)
            if (projectRow === null) return { kind: 'not_found' }

            const name = requireCampaignName(input.name)
            const color = requireCampaignColor(input.color)
            const { startsAt, endsAt } = requireCampaignRange(
                input.startsAt ?? null,
                input.endsAt ?? null
            )
            const duplicate = await loadCampaignByNameStatement.get(projectId, name)
            if (duplicate !== null) return { kind: 'duplicate_name' }

            const timestamp = requireTimestamp(now(), 'now')
            const id = createId()
            await insertCampaignStatement.run(
                id,
                projectId,
                name,
                color,
                startsAt,
                endsAt,
                timestamp
            )
            const campaign: Campaign = {
                id,
                projectId,
                name,
                color,
                startsAt,
                endsAt,
                createdAt: timestamp,
                updatedAt: timestamp,
            }
            await audit(
                'campaign.created',
                projectId,
                actor.id,
                'campaign',
                id,
                { name },
                timestamp
            )
            return { kind: 'written', campaign }
        }
    )

    const updateCampaignTransaction = defineTransaction(
        database,
        async (input: UpdateCampaignInput): Promise<CampaignWriteResult> => {
            const projectId = requireNonBlank(input.projectId, 'projectId')
            const actor = await options.loadActor(
                projectId,
                requireNonBlank(input.subjectId, 'subjectId')
            )
            if (actor === null) return { kind: 'not_found' }
            const existingRow = await loadCampaignStatement.get(
                projectId,
                requireNonBlank(input.campaignId, 'campaignId')
            )
            if (existingRow === null) return { kind: 'not_found' }
            const existing = toCampaign(existingRow)

            const name = input.name === undefined ? existing.name : requireCampaignName(input.name)
            const color =
                input.color === undefined ? existing.color : requireCampaignColor(input.color)
            const { startsAt, endsAt } = requireCampaignRange(
                input.startsAt === undefined ? existing.startsAt : input.startsAt,
                input.endsAt === undefined ? existing.endsAt : input.endsAt
            )
            if (name !== existing.name) {
                const duplicate = await loadCampaignByNameStatement.get(projectId, name)
                if (duplicate !== null && duplicate.id !== existing.id) {
                    return { kind: 'duplicate_name' }
                }
            }
            if (
                name === existing.name &&
                color === existing.color &&
                startsAt === existing.startsAt &&
                endsAt === existing.endsAt
            ) {
                return { kind: 'written', campaign: existing }
            }

            const timestamp = requireTimestamp(now(), 'now')
            await updateCampaignStatement.run(
                name,
                color,
                startsAt,
                endsAt,
                timestamp,
                projectId,
                existing.id
            )
            const campaign: Campaign = {
                ...existing,
                name,
                color,
                startsAt,
                endsAt,
                updatedAt: timestamp,
            }
            await audit(
                'campaign.updated',
                projectId,
                actor.id,
                'campaign',
                existing.id,
                { name },
                timestamp
            )
            return { kind: 'written', campaign }
        }
    )

    const deleteCampaignTransaction = defineTransaction(
        database,
        async (input: DeleteCampaignInput): Promise<CampaignDeleteResult> => {
            const projectId = requireNonBlank(input.projectId, 'projectId')
            const actor = await options.loadActor(
                projectId,
                requireNonBlank(input.subjectId, 'subjectId')
            )
            if (actor === null) return { kind: 'not_found' }
            const existingRow = await loadCampaignStatement.get(
                projectId,
                requireNonBlank(input.campaignId, 'campaignId')
            )
            if (existingRow === null) return { kind: 'not_found' }
            const existing = toCampaign(existingRow)

            const timestamp = requireTimestamp(now(), 'now')
            // Posts referencing the campaign are unassigned by the foreign key.
            await deleteCampaignStatement.run(projectId, existing.id)
            await audit(
                'campaign.deleted',
                projectId,
                actor.id,
                'campaign',
                existing.id,
                { name: existing.name },
                timestamp
            )
            return { kind: 'deleted', campaign: existing }
        }
    )

    const setPostMarketingTransaction = defineTransaction(
        database,
        async (input: SetPostMarketingInput): Promise<PostMarketingWriteResult> => {
            const projectId = requireNonBlank(input.projectId, 'projectId')
            const actor = await options.loadActor(
                projectId,
                requireNonBlank(input.subjectId, 'subjectId')
            )
            if (actor === null) return { kind: 'not_found' }
            const postId = requireNonBlank(input.postId, 'postId')
            const existing = await loadPostMarketingStatement.get(projectId, postId)
            if (existing === null) return { kind: 'not_found' }

            const campaignId =
                input.campaignId === null ? null : requireNonBlank(input.campaignId, 'campaignId')
            if (campaignId !== null) {
                const campaign = await loadCampaignStatement.get(projectId, campaignId)
                if (campaign === null) return { kind: 'invalid_campaign' }
            }
            const utmOptOut = input.utmOptOut === true

            const timestamp = requireTimestamp(now(), 'now')
            await setPostMarketingStatement.run(
                campaignId,
                utmOptOut ? 1 : 0,
                timestamp,
                projectId,
                postId
            )
            await audit(
                'post.marketing_updated',
                projectId,
                actor.id,
                'post',
                postId,
                { campaignId, utmOptOut },
                timestamp
            )
            return { kind: 'written' }
        }
    )

    return {
        async getProjectMarketing(projectId: string): Promise<ProjectMarketing | null> {
            const row = await loadProjectStatement.get(requireNonBlank(projectId, 'projectId'))
            if (row === null) return null
            return { enabled: row.marketingEnabled === 1, workspaceId: row.workspaceId }
        },

        async setProjectMarketing(input: SetProjectMarketingInput): Promise<Project | null> {
            return await setProjectMarketingTransaction.immediate(input)
        },

        async listCampaigns(projectId: string): Promise<readonly Campaign[]> {
            const rows = await listCampaignsStatement.all(requireNonBlank(projectId, 'projectId'))
            return rows.map(toCampaign)
        },

        async createCampaign(input: CreateCampaignInput): Promise<CampaignWriteResult> {
            return await createCampaignTransaction.immediate(input)
        },

        async updateCampaign(input: UpdateCampaignInput): Promise<CampaignWriteResult> {
            return await updateCampaignTransaction.immediate(input)
        },

        async deleteCampaign(input: DeleteCampaignInput): Promise<CampaignDeleteResult> {
            return await deleteCampaignTransaction.immediate(input)
        },

        async setPostMarketing(input: SetPostMarketingInput): Promise<PostMarketingWriteResult> {
            return await setPostMarketingTransaction.immediate(input)
        },

        async readPostMarketing(projectId: string, postId: string): Promise<PostMarketing | null> {
            const row = await loadPostMarketingStatement.get(
                requireNonBlank(projectId, 'projectId'),
                requireNonBlank(postId, 'postId')
            )
            if (row === null) return null
            return {
                campaignId: row.campaignId,
                campaignName: row.campaignName,
                utmOptOut: row.utmOptOut === 1,
            }
        },

        async readDispatchMarketing(publicationId: string): Promise<DispatchMarketing | null> {
            return await reader.readDispatchMarketing(publicationId)
        },

        async readChannelProviderId(projectId: string, channelId: string): Promise<string | null> {
            return await reader.readChannelProviderId(projectId, channelId)
        },
    }
}

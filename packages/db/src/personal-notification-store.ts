import {
    DomainInvariantError,
    isPersonalNotificationEventKind,
    personalNotificationEventKinds,
    postAssignedUserId,
    postCommentMentionUserIds,
    projectNotificationTemplate,
    requireNonBlank,
    requireTimestamp,
    type ExternalEffectOutcome,
    type ConnectionAttentionKind,
    type ExternalEffectWork,
    type ExpiredClaimRecovery,
    type NotificationSeverity,
    type PersonalNotificationChannel,
    type PersonalNotificationEventKind,
    type PersistedEffectOutcome,
    type PublicationReviewLinkDecision,
    type WeeklyDigestPayload,
} from '@postdot/core'

import { createAccessStore } from './access-store'
import type { DatabaseHandle } from './client'
import { defineTransaction } from './client'
import { createEventJournalStore, parseEventJournalCursor } from './event-journal-store'
import { parseSourceContent } from './manual-store/content-codec'
import { summarizeSourceExcerpt } from './manual-store/mappers'
import {
    createProjectMemberApprovalPolicyReader,
    decidesOwnAgents,
} from './manual-store/project-approval-policy'
import type { NotificationDestinationSecretCipher } from './notification-destination-secret-crypto'

const projectionName = 'personal-notification-delivery-v1'
const defaultProjectionLimit = 100
const maximumProjectionLimit = 500
const inListChunkSize = 500

export type PersonalDeliveryState = 'pending' | 'running' | 'delivered' | 'failed' | 'ambiguous'

export interface PersonalNotificationPreference {
    readonly eventKind: PersonalNotificationEventKind
    readonly channel: PersonalNotificationChannel
    readonly enabled: boolean
}

export interface PersonalChannelSettings {
    readonly channel: PersonalNotificationChannel
    readonly configured: boolean
    readonly configuration: Readonly<Record<string, string>>
    readonly secretSet: boolean
    readonly lastDeliveryState: PersonalDeliveryState | null
}

export interface PersonalNotificationSettings {
    readonly preferences: readonly PersonalNotificationPreference[]
    readonly channels: readonly PersonalChannelSettings[]
    readonly email: { readonly address: string | null; readonly verified: boolean }
    readonly language: string | null
}

export interface PersonalChannelConfigInput {
    readonly configuration: Readonly<Record<string, string>>
    /** New secret value; omit to keep the stored secret, null to clear it. */
    readonly secret?: string | null
}

export interface PersonalChannelTarget {
    readonly channel: PersonalNotificationChannel
    readonly configuration: Readonly<Record<string, string>>
    readonly secret: string | null
}

export interface PersonalNotificationContext {
    readonly postTitle: string | null
    readonly channelName: string | null
    /**
     * The weekly digest a delivery carries, when it is one. Stored language-neutral, so the
     * sender renders it in whatever language the recipient reads today.
     */
    readonly digest?: WeeklyDigestPayload | null
    /**
     * A client review decision names the reviewer and the verdict, so the sender writes the line
     * in the recipient's language instead of storing one language's sentence.
     */
    readonly reviewer?: string | null
    readonly decision?: PublicationReviewLinkDecision | null
    /** Which repair a connection alert asks for: a new grant, or a channel that keeps failing. */
    readonly attention?: ConnectionAttentionKind | null
    /** The post did not fail: its time had passed by too much (SPEC-033). */
    readonly late?: boolean
}

export interface PersonalNotificationDelivery extends ExternalEffectWork {
    readonly userId: string
    readonly channel: PersonalNotificationChannel
    readonly eventKind: PersonalNotificationEventKind
    readonly sourceEventId: string
    readonly projectId: string
    readonly secretId: string | null
    readonly configuration: Readonly<Record<string, unknown>>
    readonly context: PersonalNotificationContext
    readonly severity: NotificationSeverity
    readonly subject: { readonly type: string; readonly id: string }
    readonly title: string
    readonly body: string
    readonly urlPath: string
    readonly state: PersonalDeliveryState
    readonly nextAttemptAt: number
    readonly leaseToken: string | null
    readonly leaseExpiresAt: number | null
    readonly effectStartedAt: number | null
    readonly deliveredAt: number | null
    readonly failedAt: number | null
    readonly ambiguousAt: number | null
    readonly externalId: string | null
    readonly lastError: string | null
    readonly createdAt: number
    readonly updatedAt: number
}

export interface PersonalNotificationProjectionResult {
    readonly scanned: number
    readonly created: number
    readonly hasMore: boolean
}

export interface PersonalNotificationStoreOptions {
    readonly cipher?: NotificationDestinationSecretCipher
    /** Channel ids registered by the API composition; this store treats them as opaque. */
    readonly channelIds: readonly string[]
    /** The channel id whose recipient is the verified account email. */
    readonly emailChannelId: string
    readonly createId?: () => string
    readonly now?: () => number
}

interface AccountRow {
    readonly email: string
    readonly verified: number
    readonly language: string | null
}

interface PreferenceRow {
    readonly userId: string
    readonly eventKind: PersonalNotificationEventKind
    readonly channel: PersonalNotificationChannel
    readonly enabled: number
}

interface ConfigRow {
    readonly userId: string
    readonly id: string
    readonly channel: PersonalNotificationChannel
    readonly configurationJson: string
    readonly secretId: string | null
    readonly createdAt: number
    readonly updatedAt: number
}

interface SecretRow {
    readonly id: string
    readonly userId: string
    readonly channel: PersonalNotificationChannel
    readonly version: number
    readonly state: 'active' | 'retired'
    readonly encryptionVersion: number
    readonly encryptionKeyId: string
    readonly ciphertext: Uint8Array
    readonly nonce: Uint8Array
    readonly createdAt: number
    readonly updatedAt: number
}

interface DeliveryRow {
    readonly id: string
    readonly userId: string
    readonly channel: PersonalNotificationChannel
    readonly eventKind: PersonalNotificationEventKind
    readonly sourceEventId: string
    readonly projectId: string
    readonly secretId: string | null
    readonly configurationJson: string
    readonly contextJson: string | null
    readonly severity: NotificationSeverity
    readonly subjectType: string
    readonly subjectId: string
    readonly title: string
    readonly body: string
    readonly urlPath: string
    readonly state: PersonalDeliveryState
    readonly attemptCount: number
    readonly nextAttemptAt: number
    readonly leaseToken: string | null
    readonly leaseExpiresAt: number | null
    readonly effectStartedAt: number | null
    readonly deliveredAt: number | null
    readonly failedAt: number | null
    readonly ambiguousAt: number | null
    readonly externalId: string | null
    readonly lastError: string | null
    readonly createdAt: number
    readonly updatedAt: number
}

interface PublicationContextRow {
    readonly postTitle: string | null
    readonly sourceContent: string
    readonly channelName: string | null
}

function requireChannelId(value: string): string {
    const channel = requireNonBlank(value, 'channel')
    if (channel.length > 64 || /\s/.test(channel)) {
        throw new DomainInvariantError('invalid_input', 'notification channel is invalid')
    }
    return channel
}

function chunked<T>(values: readonly T[], size: number): readonly (readonly T[])[] {
    const chunks: T[][] = []
    for (let index = 0; index < values.length; index += size)
        chunks.push(values.slice(index, index + size))
    return chunks
}

export function createPersonalNotificationStore(
    database: DatabaseHandle,
    options: PersonalNotificationStoreOptions
) {
    const sql = database.sql
    const cipher = options.cipher
    const createId = options.createId ?? (() => crypto.randomUUID())
    const now = options.now ?? Date.now
    const access = createAccessStore(database)
    const journal = createEventJournalStore(database)
    const channelIds = options.channelIds.map(requireChannelId)
    const emailChannelId = requireChannelId(options.emailChannelId)
    /** A channel this installation has: the tables refuse any other. */
    const requireKnownChannel = (value: string): string => {
        const channel = requireChannelId(value)
        if (!channelIds.includes(channel))
            throw new DomainInvariantError('invalid_input', 'notification channel is unknown')
        return channel
    }

    const accountStatement = sql.statement<AccountRow, [string]>(
        'select email, email_verified as verified, language from "user" where id = ?1 and coalesce(banned, 0) = 0'
    )
    const setLanguageStatement = sql.statement<
        { readonly changes: number },
        [string | null, string]
    >('update "user" set language = ?1 where id = ?2')
    const listPreferencesStatement = sql.statement<Omit<PreferenceRow, 'userId'>, [string]>(
        'select event_kind as eventKind, channel, enabled from user_notification_preferences where user_id = ?1'
    )
    const upsertPreferenceStatement = sql.statement<
        void,
        [
            id: string,
            userId: string,
            eventKind: string,
            channel: string,
            enabled: number,
            ts: number,
        ]
    >(`
        insert into user_notification_preferences (
            id, user_id, event_kind, channel, enabled, created_at, updated_at
        ) values (?1, ?2, ?3, ?4, ?5, ?6, ?6)
        on conflict(user_id, event_kind, channel) do update set
            enabled = excluded.enabled, updated_at = excluded.updated_at
    `)
    const loadConfigStatement = sql.statement<Omit<ConfigRow, 'userId'>, [string, string]>(
        'select id, channel, configuration_json as configurationJson, secret_id as secretId, created_at as createdAt, updated_at as updatedAt from user_notification_channel_configs where user_id = ?1 and channel = ?2'
    )
    const insertConfigStatement = sql.statement<
        void,
        [id: string, userId: string, channel: string, configJson: string, ts: number]
    >(`
        insert into user_notification_channel_configs (
            id, user_id, channel, configuration_json, created_at, updated_at
        ) values (?1, ?2, ?3, ?4, ?5, ?5)
    `)
    const updateConfigStatement = sql.statement<
        { readonly changes: number },
        [
            configJson: string,
            secretId: string | null,
            updatedAt: number,
            userId: string,
            channel: string,
        ]
    >(`
        update user_notification_channel_configs
        set configuration_json = ?1, secret_id = ?2, updated_at = ?3
        where user_id = ?4 and channel = ?5
    `)
    const deleteConfigStatement = sql.statement<{ readonly changes: number }, [string, string]>(
        'delete from user_notification_channel_configs where user_id = ?1 and channel = ?2'
    )
    const loadActiveSecretStatement = sql.statement<SecretRow, [string, string]>(
        secretSelect("where s.user_id = ?1 and s.channel = ?2 and s.state = 'active'")
    )
    const loadSecretStatement = sql.statement<SecretRow, [string]>(secretSelect('where s.id = ?1'))
    const retireActiveSecretStatement = sql.statement<
        { readonly changes: number },
        [updatedAt: number, userId: string, channel: string]
    >(`
        update user_notification_channel_secrets
        set state = 'retired', updated_at = ?1
        where user_id = ?2 and channel = ?3 and state = 'active'
    `)
    const insertSecretStatement = sql.statement<
        void,
        [
            id: string,
            userId: string,
            channel: string,
            version: number,
            encVersion: number,
            keyId: string,
            ciphertext: Uint8Array,
            nonce: Uint8Array,
            ts: number,
        ]
    >(`
        insert into user_notification_channel_secrets (
            id, user_id, channel, version, state, encryption_version, encryption_key_id,
            ciphertext, nonce, created_at, updated_at
        ) values (?1, ?2, ?3, ?4, 'active', ?5, ?6, ?7, ?8, ?9, ?9)
    `)
    const deleteSecretsStatement = sql.statement<{ readonly changes: number }, [string, string]>(
        'delete from user_notification_channel_secrets where user_id = ?1 and channel = ?2'
    )
    const latestDeliveryStateStatement = sql.statement<
        { readonly state: PersonalDeliveryState },
        [string, string]
    >(`
        select state from user_notification_deliveries
        where user_id = ?1 and channel = ?2
        order by created_at desc, id desc limit 1
    `)
    const listProjectIdsStatement = sql.statement<{ readonly id: string }, []>(
        'select id from projects order by created_at, id'
    )
    const listProjectUserIdsStatement = sql.statement<{ readonly userId: string }, [string]>(
        "select distinct subject_id as userId from actors where project_id = ?1 and kind = 'human' and subject_id is not null order by subject_id"
    )
    const loadActorUserStatement = sql.statement<
        { readonly userId: string | null },
        [string, string]
    >('select subject_id as userId from actors where project_id = ?1 and id = ?2')
    const loadPublicationContextStatement = sql.statement<PublicationContextRow, [string, string]>(`
        select posts.title as postTitle, posts.source_content as sourceContent, channels.name as channelName
        from publications
        inner join posts on posts.id = publications.post_id and posts.project_id = publications.project_id
        inner join project_channel_contexts as channels
            on channels.id = publications.channel_id and channels.project_id = publications.project_id
        where publications.project_id = ?1 and publications.id = ?2
    `)
    const loadPostContextStatement = sql.statement<PublicationContextRow, [string, string]>(`
        select "title" as postTitle, "source_content" as sourceContent, null as channelName
        from "posts"
        where "project_id" = ?1 and "id" = ?2
    `)
    const loadPublicationAuthorStatement = sql.statement<
        { readonly actorId: string },
        [string, string]
    >(`
        select posts.created_by_actor_id as actorId
        from publications
        inner join posts on posts.id = publications.post_id and posts.project_id = publications.project_id
        where publications.project_id = ?1 and publications.id = ?2
    `)
    const loadCursorStatement = sql.statement<{ readonly cursor: string | null }, [string, string]>(
        'select cursor from notification_delivery_projection_cursors where project_id = ?1 and projection = ?2'
    )
    const upsertCursorStatement = sql.statement<
        void,
        [id: string, projectId: string, projection: string, cursor: string, ts: number]
    >(`
        insert into notification_delivery_projection_cursors (
            id, project_id, projection, cursor, created_at, updated_at
        ) values (?1, ?2, ?3, ?4, ?5, ?5)
        on conflict(project_id, projection) do update set
            cursor = excluded.cursor, updated_at = excluded.updated_at
    `)
    const insertDeliveryStatement = sql.statement<
        { readonly changes: number },
        [
            id: string,
            userId: string,
            channel: string,
            eventKind: string,
            sourceEventId: string,
            projectId: string,
            secretId: string | null,
            configJson: string,
            contextJson: string,
            severity: NotificationSeverity,
            subjectType: string,
            subjectId: string,
            title: string,
            body: string,
            urlPath: string,
            ts: number,
        ]
    >(`
        insert into user_notification_deliveries (
            id, user_id, channel, event_kind, source_event_id, project_id, secret_id,
            configuration_json, context_json, severity, subject_type, subject_id, title, body,
            url_path, next_attempt_at, created_at, updated_at
        ) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?16, ?16)
        on conflict(user_id, channel, source_event_id) do nothing
    `)
    const deliveryColumns = `
        d.id, d.user_id as userId, d.channel, d.event_kind as eventKind,
        d.source_event_id as sourceEventId, d.project_id as projectId, d.secret_id as secretId,
        d.configuration_json as configurationJson, d.context_json as contextJson,
        d.severity, d.subject_type as subjectType,
        d.subject_id as subjectId, d.title, d.body, d.url_path as urlPath, d.state,
        d.attempt_count as attemptCount, d.next_attempt_at as nextAttemptAt,
        d.lease_token as leaseToken, d.lease_expires_at as leaseExpiresAt,
        d.effect_started_at as effectStartedAt, d.delivered_at as deliveredAt,
        d.failed_at as failedAt, d.ambiguous_at as ambiguousAt, d.external_id as externalId,
        d.last_error as lastError, d.created_at as createdAt, d.updated_at as updatedAt
    `
    const lifecycleActivePredicate = `
        not exists (select 1 from resource_lifecycles where kind = 'project' and resource_id = project_id and state <> 'active')
    `
    const failRetiredProjectDeliveriesStatement = sql.statement<
        { readonly changes: number },
        [number, string]
    >(`
        update user_notification_deliveries
        set state = 'failed', failed_at = ?1, lease_token = null, lease_expires_at = null,
            last_error = ?2, updated_at = ?1
        where state in ('pending', 'running')
          and exists (select 1 from resource_lifecycles where kind = 'project' and resource_id = project_id and state <> 'active')
    `)
    const expiredDeliveryStatement = sql.statement<
        {
            readonly id: string
            readonly effectStartedAt: number | null
            readonly createdAt: number
        },
        [number]
    >(`
        select id, effect_started_at as effectStartedAt, created_at as createdAt
        from user_notification_deliveries
        where state = 'running' and lease_expires_at <= ?1
          and ${lifecycleActivePredicate}
        order by lease_expires_at, id
    `)
    const requeueExpiredStatement = sql.statement<
        { readonly changes: number },
        [number, number, string]
    >(`
        update user_notification_deliveries
        set state = 'pending', lease_token = null, lease_expires_at = null,
            next_attempt_at = ?1, updated_at = ?2
        where id = ?3 and state = 'running'
    `)
    const markExpiredAmbiguousStatement = sql.statement<
        { readonly changes: number },
        [number, number, string, string]
    >(`
        update user_notification_deliveries
        set state = 'ambiguous', lease_token = null, lease_expires_at = null,
            ambiguous_at = ?1, last_error = ?3, updated_at = ?2
        where id = ?4 and state = 'running'
    `)
    const claimDeliveryStatement = sql.statement<
        { readonly changes: number },
        [claimToken: string, leaseExpiresAt: number, now: number]
    >(`
        update user_notification_deliveries
        set state = 'running', lease_token = ?1, lease_expires_at = ?2,
            attempt_count = attempt_count + 1, updated_at = ?3
        where id = (
            select d.id
            from user_notification_deliveries d
            where d.state = 'pending'
              and not exists (select 1 from resource_lifecycles where kind = 'project' and resource_id = d.project_id and state <> 'active')
              and d.next_attempt_at <= ?3
            order by d.next_attempt_at, d.created_at, d.id
            limit 1
        )
          and state = 'pending'
    `)
    const loadClaimedDeliveryStatement = sql.statement<DeliveryRow, [string]>(
        `select ${deliveryColumns} from user_notification_deliveries d where d.lease_token = ?1 and d.state = 'running'`
    )
    const startDeliveryEffectStatement = sql.statement<
        { readonly changes: number },
        [number, string, string]
    >(`
        update user_notification_deliveries
        set effect_started_at = coalesce(effect_started_at, ?1), updated_at = ?1
        where id = ?2 and state = 'running' and lease_token = ?3
    `)
    const loadCompletionDeliveryStatement = sql.statement<DeliveryRow, [string, string]>(
        `select ${deliveryColumns} from user_notification_deliveries d where d.id = ?1 and d.state = 'running' and d.lease_token = ?2`
    )
    const completePublishedStatement = sql.statement<
        { readonly changes: number },
        [number, string | null, string, string]
    >(`
        update user_notification_deliveries
        set state = 'delivered', delivered_at = ?1, external_id = ?2,
            lease_token = null, lease_expires_at = null, last_error = null, updated_at = ?1
        where id = ?3 and state = 'running' and lease_token = ?4
    `)
    const completeRetryableStatement = sql.statement<
        { readonly changes: number },
        [number, number, string, string, string]
    >(`
        update user_notification_deliveries
        set state = 'pending', next_attempt_at = ?1, lease_token = null,
            lease_expires_at = null, effect_started_at = null, last_error = ?3, updated_at = ?2
        where id = ?4 and state = 'running' and lease_token = ?5
    `)
    const completeFailedStatement = sql.statement<
        { readonly changes: number },
        [number, string, string, string]
    >(`
        update user_notification_deliveries
        set state = 'failed', failed_at = ?1, lease_token = null,
            lease_expires_at = null, last_error = ?2, updated_at = ?1
        where id = ?3 and state = 'running' and lease_token = ?4
    `)
    const completeAmbiguousStatement = sql.statement<
        { readonly changes: number },
        [number, string, string, string]
    >(`
        update user_notification_deliveries
        set state = 'ambiguous', ambiguous_at = ?1, lease_token = null,
            lease_expires_at = null, last_error = ?2, updated_at = ?1
        where id = ?3 and state = 'running' and lease_token = ?4
    `)
    const getNextDeliveryAtStatement = sql.statement<
        { readonly nextAttemptAt: number | null },
        []
    >(`
        select min(case when state = 'running' then lease_expires_at else next_attempt_at end) as nextAttemptAt
        from user_notification_deliveries
        where state in ('pending', 'running')
          and ${lifecycleActivePredicate}
    `)

    function requireCipher(): NotificationDestinationSecretCipher {
        if (cipher === undefined) {
            throw new DomainInvariantError(
                'invalid_input',
                'Personal notification secrets are not configured on this installation'
            )
        }
        return cipher
    }

    async function encryptSecret(
        userId: string,
        channel: string,
        secret: string,
        timestamp: number
    ): Promise<{ readonly id: string; readonly version: number }> {
        const active = await loadActiveSecretStatement.get(userId, channel)
        const version = (active?.version ?? 0) + 1
        const secretId = createId()
        const envelope = await requireCipher().encrypt(
            { recordId: secretId, purpose: [channel, String(version)] },
            JSON.stringify({ token: secret })
        )
        await retireActiveSecretStatement.run(timestamp, userId, channel)
        await insertSecretStatement.run(
            secretId,
            userId,
            channel,
            version,
            envelope.version,
            envelope.keyId,
            envelope.ciphertext,
            envelope.nonce,
            timestamp
        )
        return { id: secretId, version }
    }

    async function decryptSecret(row: SecretRow): Promise<string> {
        const plaintext = await requireCipher().decrypt(
            { recordId: row.id, purpose: [row.channel, String(row.version)] },
            {
                version: row.encryptionVersion as 1,
                keyId: row.encryptionKeyId,
                ciphertext: row.ciphertext,
                nonce: row.nonce,
            }
        )
        const parsed = JSON.parse(plaintext) as { readonly token?: unknown }
        if (typeof parsed.token !== 'string' || parsed.token.length === 0) {
            throw new DomainInvariantError('invalid_input', 'Stored notification secret is invalid')
        }
        return parsed.token
    }

    async function getSettings(userId: string): Promise<PersonalNotificationSettings> {
        const id = requireNonBlank(userId, 'userId')
        const account = await accountStatement.get(id)
        const preferences = new Map<string, PersonalNotificationPreference>()
        for (const eventKind of personalNotificationEventKinds)
            for (const channel of channelIds)
                preferences.set(`${eventKind}:${channel}`, { eventKind, channel, enabled: false })
        for (const row of await listPreferencesStatement.all(id)) {
            preferences.set(`${row.eventKind}:${row.channel}`, {
                eventKind: row.eventKind,
                channel: row.channel,
                enabled: row.enabled === 1,
            })
        }
        const channels: PersonalChannelSettings[] = []
        for (const channel of channelIds) {
            if (channel === emailChannelId) {
                channels.push({
                    channel,
                    configured: account?.verified === 1,
                    configuration: {},
                    secretSet: false,
                    lastDeliveryState:
                        (await latestDeliveryStateStatement.get(id, channel))?.state ?? null,
                })
                continue
            }
            const config = await loadConfigStatement.get(id, channel)
            channels.push({
                channel,
                configured: config !== null,
                configuration: config === null ? {} : parseStringRecord(config.configurationJson),
                secretSet: config?.secretId != null,
                lastDeliveryState:
                    (await latestDeliveryStateStatement.get(id, channel))?.state ?? null,
            })
        }
        return {
            preferences: [...preferences.values()],
            channels,
            email: {
                address: account?.email ?? null,
                verified: account?.verified === 1,
            },
            language: account?.language ?? null,
        }
    }

    async function loadPreferencesByUser(
        userIds: readonly string[]
    ): Promise<Map<string, Map<string, boolean>>> {
        const byUser = new Map<string, Map<string, boolean>>()
        for (const chunk of chunked(userIds, inListChunkSize)) {
            if (chunk.length === 0) continue
            const placeholders = chunk.map(() => '?').join(', ')
            const rows = await sql
                .statement<PreferenceRow, string[]>(
                    `select user_id as userId, event_kind as eventKind, channel, enabled from user_notification_preferences where user_id in (${placeholders})`
                )
                .all(...chunk)
            for (const row of rows) {
                let prefs = byUser.get(row.userId)
                if (prefs === undefined) {
                    prefs = new Map()
                    byUser.set(row.userId, prefs)
                }
                prefs.set(`${row.eventKind}:${row.channel}`, row.enabled === 1)
            }
        }
        return byUser
    }

    async function loadConfigsByUser(
        userIds: readonly string[]
    ): Promise<Map<string, Map<string, Omit<ConfigRow, 'userId'>>>> {
        const byUser = new Map<string, Map<string, Omit<ConfigRow, 'userId'>>>()
        for (const chunk of chunked(userIds, inListChunkSize)) {
            if (chunk.length === 0) continue
            const placeholders = chunk.map(() => '?').join(', ')
            const rows = await sql
                .statement<ConfigRow, string[]>(
                    `select user_id as userId, id, channel, configuration_json as configurationJson, secret_id as secretId, created_at as createdAt, updated_at as updatedAt from user_notification_channel_configs where user_id in (${placeholders})`
                )
                .all(...chunk)
            for (const row of rows) {
                let configs = byUser.get(row.userId)
                if (configs === undefined) {
                    configs = new Map()
                    byUser.set(row.userId, configs)
                }
                configs.set(row.channel, row)
            }
        }
        return byUser
    }

    async function loadAccountsByUser(
        userIds: readonly string[]
    ): Promise<Map<string, AccountRow>> {
        const byUser = new Map<string, AccountRow>()
        for (const chunk of chunked(userIds, inListChunkSize)) {
            if (chunk.length === 0) continue
            const placeholders = chunk.map(() => '?').join(', ')
            const rows = await sql
                .statement<AccountRow & { readonly userId: string }, string[]>(
                    `select id as userId, email, email_verified as verified, language from "user" where coalesce(banned, 0) = 0 and id in (${placeholders})`
                )
                .all(...chunk)
            for (const row of rows) byUser.set(row.userId, row)
        }
        return byUser
    }

    const loadApprovalPolicy = createProjectMemberApprovalPolicyReader(database)
    const projectTransaction = defineTransaction(
        database,
        async (projectId: string, limit: number): Promise<PersonalNotificationProjectionResult> => {
            const storedCursor =
                (await loadCursorStatement.get(projectId, projectionName))?.cursor ?? null
            const after = storedCursor === null ? null : parseEventJournalCursor(storedCursor)
            const events = await journal.readAfter({ projectId, after, limit })
            if (events.length === 0) return { scanned: 0, created: 0, hasMore: false }

            // Live editors only, for every kind. Memberships are read once.
            const memberships = await access.listProjectMemberships(projectId, { joined: true })
            const editorIds = memberships
                .filter(membership => membership.role === 'owner' || membership.role === 'editor')
                .map(membership => membership.userId)
            const candidateIds = (await listProjectUserIdsStatement.all(projectId)).map(
                row => row.userId
            )
            const editorSet = new Set(editorIds.filter(userId => candidateIds.includes(userId)))
            const recipientIds = [...editorSet]
            const prefByUser = await loadPreferencesByUser(recipientIds)
            const configByUser = await loadConfigsByUser(recipientIds)
            const accountByUser = await loadAccountsByUser(recipientIds)

            let created = 0
            for (const event of events) {
                const template = projectNotificationTemplate(event)
                if (template === null || !isPersonalNotificationEventKind(template.kind)) continue
                const eventKind = template.kind

                let recipients = recipientIds
                if (eventKind === 'approval_waiting') {
                    const requester =
                        (await loadActorUserStatement.get(projectId, event.actorId))?.userId ?? null
                    const theirAgentAsked =
                        requester !== null &&
                        event.via !== null &&
                        decidesOwnAgents(await loadApprovalPolicy(projectId, requester))
                    recipients = theirAgentAsked
                        ? recipientIds
                        : recipientIds.filter(userId => userId !== requester)
                }
                if (eventKind === 'client_review_decided') {
                    // The member who shared the link and the post's author, once when they are the
                    // same person. Both are actors of this project; the deciding reviewer is not.
                    const actorIds = new Set<string>()
                    const sharedBy = payloadText(event.payload.sharedByActorId)
                    if (sharedBy !== null) actorIds.add(sharedBy)
                    const author = await loadPublicationAuthorStatement.get(
                        projectId,
                        event.subject.id
                    )
                    if (author !== null) actorIds.add(author.actorId)
                    const userIds = new Set<string>()
                    for (const actorId of actorIds) {
                        const userId =
                            (await loadActorUserStatement.get(projectId, actorId))?.userId ?? null
                        if (userId !== null) userIds.add(userId)
                    }
                    recipients = recipientIds.filter(userId => userIds.has(userId))
                }

                if (eventKind === 'post_comment_mention') {
                    // A mention reaches only the members it names, never the author.
                    const mentioned = new Set(postCommentMentionUserIds(event.payload))
                    const authorUserId =
                        (await loadActorUserStatement.get(projectId, event.actorId))?.userId ?? null
                    recipients = recipientIds.filter(
                        userId => userId !== authorUserId && mentioned.has(userId)
                    )
                }
                if (eventKind === 'post_assigned') {
                    // An assignment reaches only the member it names, never the author.
                    const assigned = postAssignedUserId(event.payload)
                    const authorUserId =
                        (await loadActorUserStatement.get(projectId, event.actorId))?.userId ?? null
                    recipients = recipientIds.filter(
                        userId => userId !== authorUserId && userId === assigned
                    )
                }
                const mentionPostId =
                    eventKind === 'post_comment_mention' || eventKind === 'post_assigned'
                        ? payloadText(event.payload.postId)
                        : null
                let context =
                    event.subject.type === 'publication'
                        ? await loadPublicationContextStatement.get(projectId, event.subject.id)
                        : null
                if (
                    context === null &&
                    (eventKind === 'post_comment_mention' || eventKind === 'post_assigned')
                ) {
                    const contextPublicationId = payloadText(event.payload.publicationId)
                    context =
                        contextPublicationId !== null
                            ? await loadPublicationContextStatement.get(
                                  projectId,
                                  contextPublicationId
                              )
                            : mentionPostId !== null
                              ? await loadPostContextStatement.get(projectId, mentionPostId)
                              : null
                }
                const channelName =
                    eventKind === 'connection_needs_attention'
                        ? payloadText(event.payload.channelName)
                        : context?.channelName?.trim() || null
                const deliveryContext: PersonalNotificationContext = {
                    postTitle:
                        eventKind === 'connection_needs_attention'
                            ? null
                            : displayPostTitle(context),
                    channelName,
                    ...(event.name === 'publication.late' ? { late: true } : {}),
                    ...(eventKind === 'client_review_decided'
                        ? {
                              reviewer: payloadText(event.payload.reviewerName),
                              decision: payloadDecision(event.payload.decision),
                          }
                        : eventKind === 'post_comment_mention'
                          ? { reviewer: payloadText(event.payload.authorName) }
                          : eventKind === 'connection_needs_attention'
                            ? { attention: payloadAttention(event.payload.attention) }
                            : {}),
                }
                const contextJson = JSON.stringify(deliveryContext)
                const urlPath =
                    eventKind === 'connection_needs_attention'
                        ? `/dashboard/channels?project=${encodeURIComponent(projectId)}#${encodeURIComponent(event.subject.id)}`
                        : mentionPostId !== null
                          ? `/dashboard/projects/${encodeURIComponent(projectId)}/posts/${encodeURIComponent(mentionPostId)}`
                          : `/dashboard/projects/${encodeURIComponent(projectId)}/publications/${encodeURIComponent(event.subject.id)}`

                for (const userId of recipients) {
                    const prefs = prefByUser.get(userId)
                    for (const channel of channelIds) {
                        if (prefs?.get(`${eventKind}:${channel}`) !== true) continue
                        let configurationJson = '{}'
                        let secretId: string | null = null
                        if (channel === emailChannelId) {
                            if (accountByUser.get(userId)?.verified !== 1) continue
                        } else {
                            const config = configByUser.get(userId)?.get(channel)
                            if (config === undefined) continue
                            configurationJson = config.configurationJson
                            secretId = config.secretId
                        }
                        created += (
                            await insertDeliveryStatement.run(
                                createId(),
                                userId,
                                channel,
                                eventKind,
                                event.id,
                                projectId,
                                secretId,
                                configurationJson,
                                contextJson,
                                template.severity,
                                event.subject.type,
                                event.subject.id,
                                template.title,
                                template.body,
                                urlPath,
                                event.occurredAt
                            )
                        ).changes
                    }
                }
            }

            const cursor = events.at(-1)?.cursor
            if (cursor === undefined) {
                throw new DomainInvariantError('invalid_input', 'notification cursor is missing')
            }
            await upsertCursorStatement.run(
                createId(),
                projectId,
                projectionName,
                cursor,
                Math.max(requireTimestamp(now(), 'now'), events.at(-1)?.occurredAt ?? 0)
            )
            return { scanned: events.length, created, hasMore: events.length === limit }
        }
    )

    const recoverExpiredTransaction = defineTransaction(
        database,
        async (at: number): Promise<ExpiredClaimRecovery> => {
            const requeuedJobIds: string[] = []
            const ambiguousJobIds: string[] = []
            await failRetiredProjectDeliveriesStatement.run(at, 'The project is no longer active')
            for (const delivery of await expiredDeliveryStatement.all(at)) {
                const recoveredAt = Math.max(at, delivery.createdAt)
                if (delivery.effectStartedAt === null) {
                    if (
                        (await requeueExpiredStatement.run(recoveredAt, recoveredAt, delivery.id))
                            .changes === 1
                    )
                        requeuedJobIds.push(delivery.id)
                    continue
                }
                if (
                    (
                        await markExpiredAmbiguousStatement.run(
                            Math.max(recoveredAt, delivery.effectStartedAt),
                            Math.max(recoveredAt, delivery.effectStartedAt),
                            'The notification delivery lease expired after the external-effect boundary',
                            delivery.id
                        )
                    ).changes === 1
                )
                    ambiguousJobIds.push(delivery.id)
            }
            return { requeuedJobIds, ambiguousJobIds }
        }
    )

    const setChannelConfigTransaction = defineTransaction(
        database,
        async (
            userId: string,
            channel: string,
            configurationJson: string,
            secret: string | null,
            keepSecret: boolean
        ) => {
            const timestamp = requireTimestamp(now(), 'now')
            const existing = await loadConfigStatement.get(userId, channel)
            const existingCreatedAt = existing?.createdAt ?? timestamp
            const at = Math.max(timestamp, existingCreatedAt)
            let secretId = keepSecret ? (existing?.secretId ?? null) : null
            if (secret !== null) {
                secretId = (await encryptSecret(userId, channel, secret, at)).id
            } else if (!keepSecret) {
                await retireActiveSecretStatement.run(at, userId, channel)
            }
            if (existing === null) {
                await insertConfigStatement.run(createId(), userId, channel, configurationJson, at)
                if (secretId !== null)
                    await updateConfigStatement.run(
                        configurationJson,
                        secretId,
                        at,
                        userId,
                        channel
                    )
            } else {
                await updateConfigStatement.run(configurationJson, secretId, at, userId, channel)
            }
        }
    )

    return {
        getSettings,
        async setPreference(
            userId: string,
            eventKind: PersonalNotificationEventKind,
            channel: PersonalNotificationChannel,
            enabled: boolean
        ): Promise<PersonalNotificationPreference> {
            const id = requireNonBlank(userId, 'userId')
            if (!isPersonalNotificationEventKind(eventKind)) {
                throw new DomainInvariantError(
                    'invalid_input',
                    'notification event kind is invalid'
                )
            }
            const validChannel = requireKnownChannel(channel)
            await upsertPreferenceStatement.run(
                createId(),
                id,
                eventKind,
                validChannel,
                enabled ? 1 : 0,
                requireTimestamp(now(), 'now')
            )
            return { eventKind, channel: validChannel, enabled }
        },
        async setChannelConfig(
            userId: string,
            channel: PersonalNotificationChannel,
            input: PersonalChannelConfigInput
        ): Promise<PersonalChannelSettings> {
            const id = requireNonBlank(userId, 'userId')
            const validChannel = requireKnownChannel(channel)
            const configuration: Record<string, string> = {}
            for (const [key, value] of Object.entries(input.configuration)) {
                if (typeof value !== 'string')
                    throw new DomainInvariantError(
                        'invalid_input',
                        'channel configuration is invalid'
                    )
                configuration[key] = value
            }
            const secret =
                input.secret === undefined || input.secret === null
                    ? null
                    : requireNonBlank(input.secret, 'secret')
            const keepSecret = input.secret === undefined
            await setChannelConfigTransaction.immediate(
                id,
                validChannel,
                JSON.stringify(configuration),
                secret,
                keepSecret
            )
            const settings = await getSettings(id)
            return settings.channels.find(item => item.channel === validChannel)!
        },
        async clearChannelConfig(
            userId: string,
            channel: PersonalNotificationChannel
        ): Promise<void> {
            const id = requireNonBlank(userId, 'userId')
            const validChannel = requireChannelId(channel)
            await database.sql.transaction(async () => {
                await deleteConfigStatement.run(id, validChannel)
                await deleteSecretsStatement.run(id, validChannel)
            }, 'immediate')
        },
        async getStoredConfiguration(
            userId: string,
            channel: PersonalNotificationChannel
        ): Promise<Readonly<Record<string, string>> | null> {
            const id = requireNonBlank(userId, 'userId')
            const config = await loadConfigStatement.get(id, requireChannelId(channel))
            return config === null ? null : parseStringRecord(config.configurationJson)
        },
        async resolveChannelTarget(
            userId: string,
            channel: PersonalNotificationChannel,
            override?: {
                readonly configuration?: Readonly<Record<string, string>>
                readonly secret?: string | null
            }
        ): Promise<PersonalChannelTarget | null> {
            const id = requireNonBlank(userId, 'userId')
            const validChannel = requireChannelId(channel)
            if (validChannel === emailChannelId) {
                const account = await accountStatement.get(id)
                if (account?.verified !== 1) return null
                return { channel: validChannel, configuration: {}, secret: null }
            }
            const config = await loadConfigStatement.get(id, validChannel)
            const configuration =
                override?.configuration !== undefined
                    ? { ...override.configuration }
                    : config === null
                      ? null
                      : parseStringRecord(config.configurationJson)
            if (configuration === null) return null
            let secret: string | null = null
            if (override?.secret !== undefined) {
                secret =
                    override.secret === null ? null : requireNonBlank(override.secret, 'secret')
            } else if (config?.secretId != null) {
                const row = await loadSecretStatement.get(config.secretId)
                if (row !== null && row.userId === id && row.channel === validChannel)
                    secret = await decryptSecret(row)
            }
            return { channel: validChannel, configuration, secret }
        },
        async resolveSecretForClaim(
            delivery: PersonalNotificationDelivery
        ): Promise<string | null> {
            if (delivery.secretId === null) return null
            const row = await loadSecretStatement.get(delivery.secretId)
            if (row === null || row.userId !== delivery.userId || row.channel !== delivery.channel)
                return null
            return decryptSecret(row)
        },
        async resolveRecipientEmail(userId: string, projectId: string): Promise<string | null> {
            if (!(await access.canAccessProject(projectId, userId, 'editor'))) return null
            const account = await accountStatement.get(userId)
            return account?.verified === 1 ? account.email : null
        },
        async resolveAccountEmail(userId: string): Promise<string | null> {
            const account = await accountStatement.get(requireNonBlank(userId, 'userId'))
            return account?.verified === 1 ? account.email : null
        },
        async userHasEditorAccess(userId: string, projectId: string): Promise<boolean> {
            return access.canAccessProject(projectId, userId, 'editor')
        },
        /** A digest is read-only, so any project membership that can read it is enough. */
        async userCanReadProject(userId: string, projectId: string): Promise<boolean> {
            return access.canAccessProject(projectId, userId, 'viewer')
        },
        async resolveUserLanguage(userId: string): Promise<string | null> {
            const account = await accountStatement.get(requireNonBlank(userId, 'userId'))
            return account?.language ?? null
        },
        async setUserLanguage(userId: string, language: string | null): Promise<void> {
            const id = requireNonBlank(userId, 'userId')
            const normalized =
                language === null ? null : /^[a-z]{2}(-[a-z]{2})?$/.test(language) ? language : null
            if (language !== null && normalized === null) {
                throw new DomainInvariantError('invalid_input', 'language is invalid')
            }
            await setLanguageStatement.run(normalized, id)
        },
        async listProjectIds(): Promise<readonly string[]> {
            return (await listProjectIdsStatement.all()).map(row => row.id)
        },
        async project(
            projectId: string,
            limit = defaultProjectionLimit
        ): Promise<PersonalNotificationProjectionResult> {
            const normalizedProjectId = requireNonBlank(projectId, 'projectId')
            if (!Number.isSafeInteger(limit) || limit < 1 || limit > maximumProjectionLimit) {
                throw new DomainInvariantError(
                    'invalid_input',
                    `notification delivery projection limit must be between 1 and ${maximumProjectionLimit}`
                )
            }
            return projectTransaction.immediate(normalizedProjectId, limit)
        },
        async recoverExpiredClaims(at: number): Promise<ExpiredClaimRecovery> {
            const timestamp = requireTimestamp(at, 'now')
            return recoverExpiredTransaction.immediate(timestamp)
        },
        async claimNextDueJob(input: {
            readonly actorId: string
            readonly claimToken: string
            readonly now: number
            readonly leaseExpiresAt: number
        }): Promise<PersonalNotificationDelivery | null> {
            requireNonBlank(input.actorId, 'actorId')
            const claimToken = requireNonBlank(input.claimToken, 'claimToken')
            const timestamp = requireTimestamp(input.now, 'now')
            const leaseExpiresAt = requireTimestamp(input.leaseExpiresAt, 'leaseExpiresAt')
            if (leaseExpiresAt <= timestamp) {
                throw new DomainInvariantError('invalid_time', 'leaseExpiresAt must be after now')
            }
            await claimDeliveryStatement.run(claimToken, leaseExpiresAt, timestamp)
            const row = await loadClaimedDeliveryStatement.get(claimToken)
            return row === null ? null : toDelivery(row)
        },
        async startExternalEffect(
            deliveryId: string,
            claimToken: string,
            at: number
        ): Promise<boolean> {
            return (
                (
                    await startDeliveryEffectStatement.run(
                        requireTimestamp(at, 'effectStartedAt'),
                        requireNonBlank(deliveryId, 'deliveryId'),
                        requireNonBlank(claimToken, 'claimToken')
                    )
                ).changes === 1
            )
        },
        async completeExternalEffect(input: {
            readonly jobId: string
            readonly claimToken: string
            readonly completedAt: number
            readonly outcome: ExternalEffectOutcome
            readonly retryAt?: number | null
        }): Promise<PersistedEffectOutcome | null> {
            const id = requireNonBlank(input.jobId, 'jobId')
            const claimToken = requireNonBlank(input.claimToken, 'claimToken')
            const existing = await loadCompletionDeliveryStatement.get(id, claimToken)
            if (existing === null) return null
            const completedAt = Math.max(
                requireTimestamp(input.completedAt, 'completedAt'),
                existing.createdAt
            )
            if (existing.effectStartedAt === null || completedAt < existing.effectStartedAt) {
                throw new DomainInvariantError(
                    'invalid_time',
                    'Completion cannot predate the external-effect boundary'
                )
            }
            if (input.outcome.type === 'published') {
                return (
                    await completePublishedStatement.run(
                        completedAt,
                        input.outcome.externalId ?? null,
                        id,
                        claimToken
                    )
                ).changes === 1
                    ? 'published'
                    : null
            }
            if (
                input.outcome.type === 'retryable_failure' &&
                input.retryAt !== null &&
                input.retryAt !== undefined
            ) {
                const errorMessage = requireNonBlank(input.outcome.errorMessage, 'errorMessage')
                const retryAt = Math.max(requireTimestamp(input.retryAt, 'retryAt'), completedAt)
                return (
                    await completeRetryableStatement.run(
                        retryAt,
                        completedAt,
                        errorMessage,
                        id,
                        claimToken
                    )
                ).changes === 1
                    ? 'retry_scheduled'
                    : null
            }
            if (input.outcome.type === 'ambiguous') {
                const errorMessage = requireNonBlank(input.outcome.errorMessage, 'errorMessage')
                return (
                    await completeAmbiguousStatement.run(completedAt, errorMessage, id, claimToken)
                ).changes === 1
                    ? 'ambiguous'
                    : null
            }
            const errorMessage = requireNonBlank(input.outcome.errorMessage, 'errorMessage')
            return (await completeFailedStatement.run(completedAt, errorMessage, id, claimToken))
                .changes === 1
                ? 'failed'
                : null
        },
        async getNextAttemptAt(): Promise<number | null> {
            return (await getNextDeliveryAtStatement.get())?.nextAttemptAt ?? null
        },
        async listDeliveries(userId: string): Promise<readonly PersonalNotificationDelivery[]> {
            const id = requireNonBlank(userId, 'userId')
            const rows = await sql
                .statement<DeliveryRow, [string]>(
                    `select ${deliveryColumns} from user_notification_deliveries d where d.user_id = ?1 order by d.created_at desc, d.id desc limit 100`
                )
                .all(id)
            return rows.map(toDelivery)
        },
    }
}

export type PersonalNotificationStore = ReturnType<typeof createPersonalNotificationStore>

function secretSelect(predicate: string): string {
    return `
        select
            s.id, s.user_id as userId, s.channel, s.version, s.state,
            s.encryption_version as encryptionVersion, s.encryption_key_id as encryptionKeyId,
            s.ciphertext, s.nonce, s.created_at as createdAt, s.updated_at as updatedAt
        from user_notification_channel_secrets s
        ${predicate}
    `
}

function toDelivery(row: DeliveryRow): PersonalNotificationDelivery {
    return {
        id: row.id,
        attempts: row.attemptCount,
        userId: row.userId,
        channel: row.channel,
        eventKind: row.eventKind,
        sourceEventId: row.sourceEventId,
        projectId: row.projectId,
        secretId: row.secretId,
        configuration: parseConfiguration(row.configurationJson),
        context: parseContext(row.contextJson),
        severity: row.severity,
        subject: { type: row.subjectType, id: row.subjectId },
        title: row.title,
        body: row.body,
        urlPath: row.urlPath,
        state: row.state,
        nextAttemptAt: row.nextAttemptAt,
        leaseToken: row.leaseToken,
        leaseExpiresAt: row.leaseExpiresAt,
        effectStartedAt: row.effectStartedAt,
        deliveredAt: row.deliveredAt,
        failedAt: row.failedAt,
        ambiguousAt: row.ambiguousAt,
        externalId: row.externalId,
        lastError: row.lastError,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

function parseConfiguration(value: string): Readonly<Record<string, unknown>> {
    const parsed = JSON.parse(value) as unknown
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new DomainInvariantError('invalid_input', 'notification configuration is invalid')
    }
    return parsed as Readonly<Record<string, unknown>>
}

function parseStringRecord(value: string): Record<string, string> {
    const parsed = parseConfiguration(value)
    const result: Record<string, string> = {}
    for (const [key, entry] of Object.entries(parsed)) {
        if (typeof entry === 'string') result[key] = entry
    }
    return result
}

function parseContext(value: string | null): PersonalNotificationContext {
    if (value === null) return { postTitle: null, channelName: null }
    try {
        const parsed = JSON.parse(value) as {
            postTitle?: unknown
            channelName?: unknown
            reviewer?: unknown
            decision?: unknown
            attention?: unknown
        }
        return {
            postTitle: typeof parsed.postTitle === 'string' ? parsed.postTitle : null,
            channelName: typeof parsed.channelName === 'string' ? parsed.channelName : null,
            ...(parsed.reviewer === undefined && parsed.decision === undefined
                ? {}
                : {
                      reviewer: payloadText(parsed.reviewer),
                      decision: payloadDecision(parsed.decision),
                  }),
            ...(parsed.attention === 'reconnect' || parsed.attention === 'failing'
                ? { attention: parsed.attention }
                : {}),
        }
    } catch {
        return { postTitle: null, channelName: null }
    }
}

/** A non-blank string from an event payload, or null for anything else. */
function payloadText(value: unknown): string | null {
    return typeof value === 'string' && value.trim().length > 0 ? value : null
}

function payloadAttention(value: unknown): ConnectionAttentionKind | null {
    return value === 'reconnect' || value === 'failing' ? value : null
}

function payloadDecision(value: unknown): PublicationReviewLinkDecision | null {
    return value === 'approved' || value === 'changes_requested' ? value : null
}

function displayPostTitle(context: PublicationContextRow | null): string | null {
    if (context === null) return null
    return (
        context.postTitle?.trim() ||
        summarizeSourceExcerpt(parseSourceContent(context.sourceContent)) ||
        null
    )
}

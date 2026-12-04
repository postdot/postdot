import {
    requireNonBlank,
    requireTimestamp,
    type ProviderApplicationPolicy,
    type ProviderApplicationFields,
} from '@postdot/core'

import type { DatabaseHandle } from './client'
import { defineTransaction } from './client'
import type { EncryptedSecretEnvelope, SecretCipher } from './encrypted-secret-crypto'

export type ProviderApplicationProvider = string

export const providerApplicationStates = ['active', 'disabled'] as const
export type ProviderApplicationState = (typeof providerApplicationStates)[number]

export const providerApplicationOAuthModes = ['loopback', 'web'] as const
export type ProviderApplicationOAuthMode = (typeof providerApplicationOAuthModes)[number]

export interface ProviderApplicationConfiguration<Id extends string = string> {
    readonly id: string
    readonly providerId: Id
    readonly name: string
    readonly clientId: string | null
    readonly clientMetadataUrl: string | null
    readonly handleResolver: string | null
    /** Whether native quote posts are on; only applications whose platform gates quotes by plan. */
    readonly quotePostsEnabled: boolean
    readonly meteredReadsEnabled: boolean
    readonly communityManagementEnabled: boolean
    readonly memberFeedReadEnabled: boolean
    /** Derived from the provider-specific configuration shape; not persisted separately. */
    readonly oauthMode: ProviderApplicationOAuthMode | null
    readonly state: ProviderApplicationState
    readonly isDefault: boolean
    readonly createdByUserId: string
    readonly hasClientSecret: boolean
    readonly createdAt: number
    readonly updatedAt: number
}

export interface ResolvedProviderApplication<
    Id extends string = string,
> extends ProviderApplicationConfiguration<Id> {
    readonly clientSecret: string | null
}

export interface ProviderApplicationUsage {
    readonly connectedChannelCount: number
    readonly projectCount: number
    readonly projectNames: readonly string[]
}

export interface CreateProviderApplicationInput<Id extends string = string> {
    readonly providerId: Id
    readonly name: string
    readonly clientId?: string | null
    readonly clientMetadataUrl?: string | null
    readonly handleResolver?: string | null
    readonly clientSecret?: string | null
    readonly quotePostsEnabled?: boolean
    readonly meteredReadsEnabled?: boolean
    readonly communityManagementEnabled?: boolean
    readonly memberFeedReadEnabled?: boolean
    readonly state?: ProviderApplicationState
    readonly isDefault?: boolean
    readonly createdByUserId: string
}

export interface UpdateProviderApplicationInput {
    readonly id: string
    readonly name?: string
    readonly clientId?: string | null
    readonly clientMetadataUrl?: string | null
    readonly handleResolver?: string | null
    /** Undefined preserves the current secret; null removes it for secretless providers. */
    readonly clientSecret?: string | null
    readonly quotePostsEnabled?: boolean
    readonly meteredReadsEnabled?: boolean
    readonly communityManagementEnabled?: boolean
    readonly memberFeedReadEnabled?: boolean
    readonly state?: ProviderApplicationState
    readonly isDefault?: boolean
}

export type CreateProviderApplicationResult<Id extends string = string> =
    | { readonly kind: 'created'; readonly configuration: ProviderApplicationConfiguration<Id> }
    | { readonly kind: 'conflict' }

export type UpdateProviderApplicationResult<Id extends string = string> =
    | { readonly kind: 'updated'; readonly configuration: ProviderApplicationConfiguration<Id> }
    | { readonly kind: 'not_found' }
    | { readonly kind: 'conflict' }

export interface ProviderApplicationStoreOptions<Id extends string = string> {
    readonly policies: readonly ProviderApplicationPolicy<Id>[]
    readonly cipher: SecretCipher
    readonly now?: () => number
    readonly createId?: () => string
}

interface ProviderApplicationRow {
    readonly id: string
    readonly providerId: string
    readonly name: string
    readonly clientId: string | null
    readonly clientMetadataUrl: string | null
    readonly handleResolver: string | null
    readonly quotePostsEnabled: number
    readonly meteredReadsEnabled: number
    readonly communityManagementEnabled: number
    readonly memberFeedReadEnabled: number
    readonly state: ProviderApplicationState
    readonly isDefault: number
    readonly createdByUserId: string
    readonly encryptionVersion: number | null
    readonly encryptionKeyId: string | null
    readonly clientSecretCiphertext: Uint8Array | null
    readonly clientSecretNonce: Uint8Array | null
    readonly createdAt: number
    readonly updatedAt: number
}

const applicationColumns = `
    id,
    provider_id as providerId,
    name,
    client_id as clientId,
    client_metadata_url as clientMetadataUrl,
    handle_resolver as handleResolver,
    quote_posts_enabled as quotePostsEnabled,
    metered_reads_enabled as meteredReadsEnabled,
    community_management_enabled as communityManagementEnabled,
    member_feed_read_enabled as memberFeedReadEnabled,
    state,
    is_default as isDefault,
    created_by_user_id as createdByUserId,
    encryption_version as encryptionVersion,
    encryption_key_id as encryptionKeyId,
    client_secret_ciphertext as clientSecretCiphertext,
    client_secret_nonce as clientSecretNonce,
    created_at as createdAt,
    updated_at as updatedAt
`

function state(value: string): ProviderApplicationState {
    if (!(providerApplicationStates as readonly string[]).includes(value)) {
        throw new Error(`Unsupported provider application state: ${value}`)
    }
    return value as ProviderApplicationState
}

function envelope(row: ProviderApplicationRow): EncryptedSecretEnvelope | null {
    if (
        row.encryptionVersion === null &&
        row.encryptionKeyId === null &&
        row.clientSecretCiphertext === null &&
        row.clientSecretNonce === null
    ) {
        return null
    }
    if (
        row.encryptionVersion === null ||
        row.encryptionKeyId === null ||
        row.clientSecretCiphertext === null ||
        row.clientSecretNonce === null
    ) {
        throw new Error('Provider application client secret envelope is incomplete')
    }
    return {
        version: row.encryptionVersion as EncryptedSecretEnvelope['version'],
        keyId: row.encryptionKeyId,
        ciphertext: row.clientSecretCiphertext,
        nonce: row.clientSecretNonce,
    }
}

export function createProviderApplicationStore<const Id extends string>(
    database: DatabaseHandle,
    options: ProviderApplicationStoreOptions<Id>
) {
    function policy(id: string): ProviderApplicationPolicy<Id> {
        const found = options.policies.find(candidate => candidate.id === id)
        if (!found) throw new Error(`Unsupported provider application provider: ${id}`)
        return found
    }
    function provider(id: string): Id {
        return policy(id).id
    }
    function normalizeApplication(
        input: ProviderApplicationFields & { readonly providerId: string; readonly name: string },
        normalizationOptions: { readonly preserveMissingSecret?: boolean } = {}
    ) {
        const selected = policy(input.providerId)
        return {
            providerId: selected.id,
            name: requireNonBlank(input.name, 'name'),
            ...selected.normalize(input, normalizationOptions),
        }
    }
    function quotePosts(providerId: string, value: boolean | undefined): number {
        if (value === true && policy(providerId).quotePostsSetting !== true)
            throw new Error(
                `${providerId} application configuration does not accept quotePostsEnabled`
            )
        return value === true ? 1 : 0
    }
    function toConfiguration(row: ProviderApplicationRow): ProviderApplicationConfiguration<Id> {
        const clientSecret = envelope(row)
        return {
            id: row.id,
            providerId: provider(row.providerId),
            name: row.name,
            clientId: row.clientId,
            clientMetadataUrl: row.clientMetadataUrl,
            handleResolver: row.handleResolver,
            quotePostsEnabled: Number(row.quotePostsEnabled) === 1,
            meteredReadsEnabled: Number(row.meteredReadsEnabled) === 1,
            communityManagementEnabled: Number(row.communityManagementEnabled) === 1,
            memberFeedReadEnabled: Number(row.memberFeedReadEnabled) === 1,
            oauthMode: policy(row.providerId).oauthMode(row),
            state: state(row.state),
            isDefault: row.isDefault === 1,
            createdByUserId: row.createdByUserId,
            hasClientSecret: clientSecret !== null,
            createdAt: row.createdAt,
            updatedAt: row.updatedAt,
        }
    }

    const sql = database.sql
    const cipher = options.cipher
    const now = options.now ?? Date.now
    const createId = options.createId ?? (() => crypto.randomUUID())

    const loadByIdStatement = sql.statement<ProviderApplicationRow, [id: string]>(`
        select ${applicationColumns}
        from provider_application_configurations
        where id = ?1
    `)
    const listStatement = sql.statement<ProviderApplicationRow, []>(`
        select ${applicationColumns}
        from provider_application_configurations
        order by provider_id, is_default desc, created_at, id
    `)
    const listProviderStatement = sql.statement<ProviderApplicationRow, [providerId: string]>(`
        select ${applicationColumns}
        from provider_application_configurations
        where provider_id = ?1
        order by is_default desc, created_at, id
    `)
    const loadDefaultStatement = sql.statement<ProviderApplicationRow, [providerId: string]>(`
        select ${applicationColumns}
        from provider_application_configurations
        where provider_id = ?1
          and state = 'active'
          and is_default = 1
    `)
    const insertStatement = sql.statement<
        { readonly changes: number },
        [
            id: string,
            providerId: Id,
            name: string,
            clientId: string | null,
            clientMetadataUrl: string | null,
            handleResolver: string | null,
            state: ProviderApplicationState,
            isDefault: number,
            createdByUserId: string,
            encryptionVersion: number | null,
            encryptionKeyId: string | null,
            clientSecretCiphertext: Uint8Array | null,
            clientSecretNonce: Uint8Array | null,
            timestamp: number,
            quotePostsEnabled: number,
            meteredReadsEnabled: number,
            communityManagementEnabled: number,
            memberFeedReadEnabled: number,
        ]
    >(`
        insert into provider_application_configurations (
            id, provider_id, name, client_id, client_metadata_url, handle_resolver,
            state, is_default, created_by_user_id, encryption_version, encryption_key_id,
            client_secret_ciphertext, client_secret_nonce, created_at, updated_at,
            quote_posts_enabled, metered_reads_enabled, community_management_enabled, member_feed_read_enabled
        ) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?14, ?15, ?16, ?17, ?18)
    `)
    const updateStatement = sql.statement<
        { readonly changes: number },
        [
            name: string,
            clientId: string | null,
            clientMetadataUrl: string | null,
            handleResolver: string | null,
            state: ProviderApplicationState,
            isDefault: number,
            encryptionVersion: number | null,
            encryptionKeyId: string | null,
            clientSecretCiphertext: Uint8Array | null,
            clientSecretNonce: Uint8Array | null,
            timestamp: number,
            id: string,
            quotePostsEnabled: number,
            meteredReadsEnabled: number,
            communityManagementEnabled: number,
            memberFeedReadEnabled: number,
        ]
    >(`
        update provider_application_configurations
        set name = ?1,
            client_id = ?2,
            client_metadata_url = ?3,
            handle_resolver = ?4,
            state = ?5,
            is_default = ?6,
            encryption_version = ?7,
            encryption_key_id = ?8,
            client_secret_ciphertext = ?9,
            client_secret_nonce = ?10,
            updated_at = ?11,
            quote_posts_enabled = ?13,
            metered_reads_enabled = ?14,
            community_management_enabled = ?15,
            member_feed_read_enabled = ?16
        where id = ?12
    `)
    const clearDefaultsStatement = sql.statement<
        { readonly changes: number },
        [providerId: string]
    >(`
        update provider_application_configurations
        set is_default = 0
        where provider_id = ?1
    `)
    const enableCommunityManagementStatement = sql.statement<
        { readonly changes: number },
        [providerId: string, clientId: string, timestamp: number]
    >(`
        update provider_application_configurations
        set community_management_enabled = 1, updated_at = ?3
        where provider_id = ?1
          and client_id = ?2
          and community_management_enabled = 0
    `)
    const promoteFallbackStatement = sql.statement<
        { readonly changes: number },
        [providerId: string, timestamp: number]
    >(`
        update provider_application_configurations
        set is_default = 1, updated_at = ?2
        where id = (
            select id
            from provider_application_configurations
            where provider_id = ?1 and state = 'active'
            order by created_at, id
            limit 1
        )
    `)
    const countUsageChannelsStatement = sql.statement<
        { readonly count: number | string },
        [applicationId: string]
    >(`
        select count(distinct channels.id) as count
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
        where publisher_credentials.provider_application_id = ?1
          and publisher_credentials.state != 'revoked'
          and channels.state = 'active'
    `)
    const listUsageProjectsStatement = sql.statement<
        { readonly projectId: string; readonly projectName: string },
        [applicationId: string]
    >(`
        select distinct projects.id as projectId, projects.name as projectName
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
        join project_channel_attachments
          on project_channel_attachments.workspace_id = channels.workspace_id
         and project_channel_attachments.channel_id = channels.id
        join projects
          on projects.workspace_id = project_channel_attachments.workspace_id
         and projects.id = project_channel_attachments.project_id
        where publisher_credentials.provider_application_id = ?1
          and publisher_credentials.state != 'revoked'
          and channels.state = 'active'
          and project_channel_attachments.state = 'active'
        order by projects.name, projects.id
    `)

    async function load(id: string): Promise<ProviderApplicationRow | null> {
        return await loadByIdStatement.get(requireNonBlank(id, 'id'))
    }

    async function requireDefaultPolicy(
        providerId: Id,
        requestedDefault: boolean | undefined,
        requestedState: ProviderApplicationState
    ): Promise<boolean> {
        if (requestedState !== 'active') return false
        if (requestedDefault === true) return true
        return (await loadDefaultStatement.get(providerId)) === null
    }

    async function encryptSecret(
        id: string,
        providerId: Id,
        clientSecret: string | null
    ): Promise<EncryptedSecretEnvelope | null> {
        if (clientSecret === null) return null
        return cipher.encrypt(
            { recordId: id, purpose: [providerId, 'client_secret'] },
            clientSecret
        )
    }

    return {
        async listProviderApplicationConfigurations(providerId?: Id) {
            return database.sql.transaction(async () => {
                return (
                    providerId === undefined
                        ? await listStatement.all()
                        : await listProviderStatement.all(providerId)
                ).map(toConfiguration)
            }, 'deferred')
        },

        async getProviderApplicationConfiguration(
            id: string
        ): Promise<ProviderApplicationConfiguration<Id> | null> {
            const row = await load(id)
            return row === null ? null : toConfiguration(row)
        },

        async getProviderApplicationUsage(id: string): Promise<ProviderApplicationUsage | null> {
            const applicationId = requireNonBlank(id, 'id')
            return database.sql.transaction(async () => {
                const existing = await load(applicationId)
                if (existing === null) return null
                const channelCountRow = await countUsageChannelsStatement.get(applicationId)
                const projectRows = await listUsageProjectsStatement.all(applicationId)
                return {
                    connectedChannelCount: Number(channelCountRow?.count ?? 0),
                    projectCount: projectRows.length,
                    projectNames: projectRows.slice(0, 20).map(row => row.projectName),
                }
            }, 'deferred')
        },

        /**
         * Turns Community Management on for the stored applications of a provider
         * that use this client ID. Returns how many applications changed.
         */
        async enableCommunityManagementForClient(providerId: Id, clientId: string) {
            if (!policy(providerId).communityManagementEnabledSetting)
                throw new Error(
                    `${providerId} application configuration does not accept communityManagementEnabled`
                )
            const timestamp = requireTimestamp(now(), 'now')
            const result = await enableCommunityManagementStatement.run(
                providerId,
                clientId,
                timestamp
            )
            return result.changes
        },

        async hasProviderApplication(providerId: Id): Promise<boolean> {
            return (await listProviderStatement.all(providerId)).length > 0
        },

        async resolveProviderApplication(
            providerId: Id,
            id?: string | null
        ): Promise<ResolvedProviderApplication<Id> | null> {
            return database.sql.transaction(async () => {
                const row =
                    id === undefined || id === null
                        ? await loadDefaultStatement.get(providerId)
                        : await load(id)
                if (row === null || row.providerId !== providerId || row.state !== 'active')
                    return null
                const configuration = toConfiguration(row)
                const clientSecretEnvelope = envelope(row)
                return {
                    ...configuration,
                    clientSecret:
                        clientSecretEnvelope === null
                            ? null
                            : await cipher.decrypt(
                                  {
                                      recordId: row.id,
                                      purpose: [row.providerId, 'client_secret'],
                                  },
                                  clientSecretEnvelope
                              ),
                }
            }, 'deferred')
        },

        async createProviderApplication(
            input: CreateProviderApplicationInput<Id>
        ): Promise<CreateProviderApplicationResult<Id>> {
            return database.sql.transaction(async () => {
                const normalized = normalizeApplication(input)
                const createdByUserId = requireNonBlank(input.createdByUserId, 'createdByUserId')
                const quotePostsEnabled = quotePosts(normalized.providerId, input.quotePostsEnabled)
                const meteredReadsEnabled = input.meteredReadsEnabled ?? false
                if (
                    meteredReadsEnabled &&
                    !policy(normalized.providerId).meteredReadsEnabledSetting
                )
                    throw new Error(
                        `${normalized.providerId} application configuration does not accept meteredReadsEnabled`
                    )
                const communityManagementEnabled = input.communityManagementEnabled ?? false
                if (
                    communityManagementEnabled &&
                    !policy(normalized.providerId).communityManagementEnabledSetting
                )
                    throw new Error(
                        `${normalized.providerId} application configuration does not accept communityManagementEnabled`
                    )
                const memberFeedReadEnabled = input.memberFeedReadEnabled ?? false
                if (
                    memberFeedReadEnabled &&
                    !policy(normalized.providerId).memberFeedReadEnabledSetting
                )
                    throw new Error(
                        `${normalized.providerId} application configuration does not accept memberFeedReadEnabled`
                    )
                const applicationId = createId()
                const applicationState = input.state ?? 'active'
                const isDefault = await requireDefaultPolicy(
                    normalized.providerId,
                    input.isDefault,
                    applicationState
                )
                const secret = await encryptSecret(
                    applicationId,
                    normalized.providerId,
                    normalized.clientSecret
                )
                const timestamp = requireTimestamp(now(), 'now')
                const transaction = defineTransaction(database, async () => {
                    if (isDefault) await clearDefaultsStatement.run(normalized.providerId)
                    const inserted = await insertStatement.run(
                        applicationId,
                        normalized.providerId,
                        normalized.name,
                        normalized.clientId,
                        normalized.clientMetadataUrl,
                        normalized.handleResolver,
                        applicationState,
                        isDefault ? 1 : 0,
                        createdByUserId,
                        secret?.version ?? null,
                        secret?.keyId ?? null,
                        secret?.ciphertext ?? null,
                        secret?.nonce ?? null,
                        timestamp,
                        quotePostsEnabled,
                        meteredReadsEnabled ? 1 : 0,
                        communityManagementEnabled ? 1 : 0,
                        memberFeedReadEnabled ? 1 : 0
                    )
                    if (inserted.changes !== 1)
                        throw new Error('Provider application was not created')
                })
                await transaction()
                const created = await load(applicationId)
                if (created === null) throw new Error('Provider application was not persisted')
                return { kind: 'created', configuration: toConfiguration(created) }
            }, 'immediate')
        },

        async updateProviderApplication(
            input: UpdateProviderApplicationInput
        ): Promise<UpdateProviderApplicationResult<Id>> {
            return database.sql.transaction(async () => {
                const existing = await load(input.id)
                if (existing === null) return { kind: 'not_found' }
                const hasOwn = (key: keyof UpdateProviderApplicationInput) =>
                    Object.prototype.hasOwnProperty.call(input, key)
                const normalized = normalizeApplication(
                    {
                        providerId: existing.providerId,
                        name: input.name ?? existing.name,
                        clientId: hasOwn('clientId') ? input.clientId : existing.clientId,
                        clientMetadataUrl: hasOwn('clientMetadataUrl')
                            ? input.clientMetadataUrl
                            : existing.clientMetadataUrl,
                        handleResolver: hasOwn('handleResolver')
                            ? input.handleResolver
                            : existing.handleResolver,
                        clientSecret: input.clientSecret,
                    },
                    { preserveMissingSecret: input.clientSecret === undefined }
                )
                const quotePostsEnabled = quotePosts(
                    existing.providerId,
                    input.quotePostsEnabled ?? Number(existing.quotePostsEnabled) === 1
                )
                const meteredReadsEnabled =
                    input.meteredReadsEnabled ?? Number(existing.meteredReadsEnabled) === 1
                if (meteredReadsEnabled && !policy(existing.providerId).meteredReadsEnabledSetting)
                    throw new Error(
                        `${existing.providerId} application configuration does not accept meteredReadsEnabled`
                    )
                const communityManagementEnabled =
                    input.communityManagementEnabled ??
                    Number(existing.communityManagementEnabled) === 1
                if (
                    communityManagementEnabled &&
                    !policy(existing.providerId).communityManagementEnabledSetting
                )
                    throw new Error(
                        `${existing.providerId} application configuration does not accept communityManagementEnabled`
                    )
                const memberFeedReadEnabled =
                    input.memberFeedReadEnabled ?? Number(existing.memberFeedReadEnabled) === 1
                if (
                    memberFeedReadEnabled &&
                    !policy(existing.providerId).memberFeedReadEnabledSetting
                )
                    throw new Error(
                        `${existing.providerId} application configuration does not accept memberFeedReadEnabled`
                    )
                const applicationState = input.state ?? existing.state
                const isDefault = await requireDefaultPolicy(
                    provider(existing.providerId),
                    input.isDefault ?? existing.isDefault === 1,
                    applicationState
                )
                const secret =
                    input.clientSecret === undefined
                        ? envelope(existing)
                        : await encryptSecret(
                              existing.id,
                              provider(existing.providerId),
                              normalized.clientSecret
                          )
                const timestamp = requireTimestamp(now(), 'now')
                const transaction = defineTransaction(database, async () => {
                    if (isDefault) await clearDefaultsStatement.run(existing.providerId)
                    await updateStatement.run(
                        normalized.name,
                        normalized.clientId,
                        normalized.clientMetadataUrl,
                        normalized.handleResolver,
                        applicationState,
                        isDefault ? 1 : 0,
                        secret?.version ?? null,
                        secret?.keyId ?? null,
                        secret?.ciphertext ?? null,
                        secret?.nonce ?? null,
                        timestamp,
                        existing.id,
                        quotePostsEnabled,
                        meteredReadsEnabled ? 1 : 0,
                        communityManagementEnabled ? 1 : 0,
                        memberFeedReadEnabled ? 1 : 0
                    )
                    if (!isDefault && existing.isDefault === 1 && applicationState !== 'active') {
                        await promoteFallbackStatement.run(existing.providerId, timestamp)
                    }
                })
                await transaction()
                const updated = await load(existing.id)
                if (updated === null) return { kind: 'conflict' }
                return { kind: 'updated', configuration: toConfiguration(updated) }
            }, 'immediate')
        },
    }
}

export type ProviderApplicationStore = ReturnType<typeof createProviderApplicationStore>

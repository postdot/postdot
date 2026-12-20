import {
    createPublisherCredential,
    identityImageSources,
    publisherCredentialStates,
    requireNonBlank,
    requireTimestamp,
    type Actor,
    type IdentityImageSource,
    type Project,
    type PublisherCredential,
    type PublisherCredentialState,
} from '@postdot/core'

import { defineTransaction, type DatabaseHandle } from './client'
import {
    type EncryptedPublisherSecret,
    type PublisherCredentialCipher,
    type PublisherSecretField,
} from './publisher-credential-crypto'
import { coordinatePublisherCredentialRefresh } from './publisher-credential-refresh'
import { createWorkspaceActorStore } from './workspace-actor-store'

export interface CreatePublisherCredentialInput {
    readonly projectId: string
    readonly connectedByActorId: string
    readonly providerId: string
    readonly providerApplicationId?: string | null
    readonly externalAccountId: string
    readonly externalAccountName?: string | null
    readonly scopes?: readonly string[]
    readonly accessToken: string
    readonly refreshToken?: string | null
    /** Serialized provider-owned session state, encrypted at rest when present. */
    readonly providerSession?: string | null
    readonly expiresAt?: number | null
}

export type CreatePublisherCredentialResult =
    | { readonly kind: 'created'; readonly credential: PublisherCredential }
    | { readonly kind: 'not_found' }
    | { readonly kind: 'already_exists'; readonly credential: PublisherCredential }

export interface PublisherCredentialRefreshContext {
    readonly credential: PublisherCredential
    now(): number
    readonly secrets: PublisherCredentialSecrets
    replaceTokens(
        input: Omit<
            ReplacePublisherCredentialTokensInput,
            'projectId' | 'credentialId' | 'expectedRevision'
        >
    ): Promise<ReplacePublisherCredentialTokensResult>
    /**
     * Marks the grant this context read as needing a reconnect, guarded by that read's
     * revision. Resolves the revision the mark committed, or null when the guard lost (a
     * concurrent reconnect or revoke already replaced the grant), so callers can record
     * health against exactly the version they changed and never against a newer one.
     */
    markReconnectRequired(): Promise<number | null>
}

/** The publication-health observation of a credential: its state at one committed revision. */
export interface PublisherCredentialSnapshot {
    readonly state: PublisherCredentialState
    readonly updatedAt: number
    readonly revision: number
}

export interface ReplacePublisherCredentialTokensInput {
    /**
     * Bind network renewal to the version read before contacting the provider. Omitting it
     * means a fresh grant (a person reconnected the account): the remembered connection
     * health is reset and the grant deadline re-anchored at the replacement, in the same
     * transaction. A renewal that passes its revision never re-anchors the deadline, so a
     * provider whose refresh token lifetime is fixed from authorization keeps it.
     */
    readonly expectedRevision?: number
    readonly projectId: string
    readonly credentialId: string
    /** Undefined preserves the scopes granted to the credential. */
    readonly scopes?: readonly string[]
    /** Undefined preserves the application that issued the credential. */
    readonly providerApplicationId?: string | null
    readonly accessToken: string
    /** Undefined preserves the current refresh token; null removes it. */
    readonly refreshToken?: string | null
    /** Undefined preserves the current provider session; null removes it. */
    readonly providerSession?: string | null
    readonly expiresAt: number | null
}

export type ReplacePublisherCredentialTokensResult =
    | {
          readonly kind: 'updated'
          readonly credential: PublisherCredential
          /** The credential revision this replacement committed (the previous revision plus one). */
          readonly revision: number
      }
    | { readonly kind: 'not_found' }
    | { readonly kind: 'conflict' }

export interface PublisherCredentialSecrets {
    readonly accessToken: string
    readonly refreshToken: string | null
    readonly providerSession: string | null
}

export interface PublisherCredentialStoreOptions {
    readonly cipher: PublisherCredentialCipher
    readonly now?: () => number
    readonly createId?: () => string
}

interface ProjectRow {
    readonly id: string
    readonly name: string
    readonly timeZone: string
    readonly workspaceId: string | null
    readonly primaryCategoryId: string | null
    readonly clientId?: string | null
    readonly websiteUrl: string | null
    readonly imageUrl: string | null
    readonly imageSource: string | null
    readonly marketingEnabled?: number
    readonly createdAt: number
    readonly updatedAt: number
}

interface ActorRow {
    readonly id: string
    readonly projectId: string
    readonly kind: Actor['kind']
    readonly subjectId: string | null
    readonly displayName: string
    readonly createdAt: number
    readonly updatedAt: number
}

interface CredentialMetadataRow {
    readonly id: string
    readonly projectId: string
    readonly providerId: string
    readonly providerApplicationId: string | null
    readonly externalAccountId: string
    readonly externalAccountName: string | null
    readonly scopesJson: string
    readonly state: PublisherCredentialState
    readonly expiresAt: number | null
    readonly connectedByActorId: string
    readonly createdAt: number
    readonly updatedAt: number
}

interface CredentialSecretRow extends CredentialMetadataRow {
    readonly encryptionVersion: number | null
    readonly encryptionKeyId: string | null
    readonly accessTokenCiphertext: Uint8Array | null
    readonly accessTokenNonce: Uint8Array | null
    readonly refreshTokenCiphertext: Uint8Array | null
    readonly refreshTokenNonce: Uint8Array | null
    readonly providerSessionCiphertext: Uint8Array | null
    readonly providerSessionNonce: Uint8Array | null
    readonly revision: number
}

const metadataColumns = `
    id,
    project_id as projectId,
    provider_id as providerId,
    provider_application_id as providerApplicationId,
    external_account_id as externalAccountId,
    external_account_name as externalAccountName,
    scopes as scopesJson,
    state,
    expires_at as expiresAt,
    connected_by_actor_id as connectedByActorId,
    created_at as createdAt,
    updated_at as updatedAt
`

const secretColumns = `
    ${metadataColumns},
    encryption_version as encryptionVersion,
    encryption_key_id as encryptionKeyId,
    access_token_ciphertext as accessTokenCiphertext,
    access_token_nonce as accessTokenNonce,
    refresh_token_ciphertext as refreshTokenCiphertext,
    refresh_token_nonce as refreshTokenNonce,
    provider_session_ciphertext as providerSessionCiphertext,
    provider_session_nonce as providerSessionNonce,
    revision
`

function parseScopes(scopesJson: string): readonly string[] {
    const value: unknown = JSON.parse(scopesJson)
    if (!Array.isArray(value) || !value.every(scope => typeof scope === 'string')) {
        throw new Error('Stored publisher credential scopes are invalid')
    }
    return value.map(scope => requireNonBlank(scope, 'scope'))
}

function toCredential(row: CredentialMetadataRow): PublisherCredential {
    if (!(publisherCredentialStates as readonly string[]).includes(row.state)) {
        throw new Error('Stored publisher credential state is invalid')
    }

    return {
        id: row.id,
        projectId: row.projectId,
        providerId: row.providerId,
        ...(row.providerApplicationId === null
            ? {}
            : { providerApplicationId: row.providerApplicationId }),
        externalAccountId: row.externalAccountId,
        externalAccountName: row.externalAccountName,
        scopes: parseScopes(row.scopesJson),
        state: row.state,
        expiresAt: row.expiresAt,
        connectedByActorId: row.connectedByActorId,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

function toProject(row: ProjectRow): Project {
    const imageSource =
        row.imageSource === null
            ? null
            : (identityImageSources as readonly string[]).includes(row.imageSource)
              ? (row.imageSource as IdentityImageSource)
              : null
    return {
        id: row.id,
        name: row.name,
        timeZone: row.timeZone,
        workspaceId: row.workspaceId,
        primaryCategoryId: row.primaryCategoryId,
        clientId: row.clientId ?? null,
        marketingEnabled: row.marketingEnabled === 1,
        websiteUrl: row.websiteUrl,
        imageUrl: row.imageUrl,
        imageSource,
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

function envelopeFromRow(
    row: CredentialSecretRow,
    field: Extract<PublisherSecretField, 'access_token' | 'refresh_token' | 'provider_session'>
): EncryptedPublisherSecret | null {
    const ciphertext =
        field === 'access_token'
            ? row.accessTokenCiphertext
            : field === 'refresh_token'
              ? row.refreshTokenCiphertext
              : row.providerSessionCiphertext
    const nonce =
        field === 'access_token'
            ? row.accessTokenNonce
            : field === 'refresh_token'
              ? row.refreshTokenNonce
              : row.providerSessionNonce

    if (ciphertext === null && nonce === null) return null
    if (
        ciphertext === null ||
        nonce === null ||
        row.encryptionVersion === null ||
        row.encryptionKeyId === null
    ) {
        throw new Error('Stored publisher credential envelope is incomplete')
    }

    return {
        version: row.encryptionVersion as EncryptedPublisherSecret['version'],
        keyId: row.encryptionKeyId,
        ciphertext,
        nonce,
    }
}

export function createPublisherCredentialStore(
    database: DatabaseHandle,
    options: PublisherCredentialStoreOptions
) {
    const sql = database.sql
    const cipher = options.cipher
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
               website_url as websiteUrl,
               image_url as imageUrl,
               image_source as imageSource,
               created_at as createdAt,
               updated_at as updatedAt
        from projects
        where id = ?1
    `)
    const loadActorStatement = sql.statement<
        ActorRow,
        [projectId: string, connectedByActorId: string]
    >(`
        select id,
               project_id as projectId,
               kind,
               subject_id as subjectId,
               display_name as displayName,
               created_at as createdAt,
               updated_at as updatedAt
        from actors
        where project_id = ?1
          and id = ?2
    `)
    const loadCredentialMetadataStatement = sql.statement<
        CredentialMetadataRow,
        [projectId: string, credentialId: string]
    >(`
        select ${metadataColumns}
        from project_publisher_credential_contexts as publisher_credentials
        where project_id = ?1
          and id = ?2
    `)
    const loadCredentialByExternalAccountStatement = sql.statement<
        CredentialMetadataRow,
        [projectId: string, providerId: string, externalAccountId: string]
    >(`
        select ${metadataColumns}
        from project_publisher_credential_contexts as publisher_credentials
        where project_id = ?1
          and provider_id = ?2
          and external_account_id = ?3
    `)
    const listCredentialMetadataStatement = sql.statement<
        CredentialMetadataRow,
        [projectId: string]
    >(`
        select ${metadataColumns}
        from project_publisher_credential_contexts as publisher_credentials
        where project_id = ?1
        order by created_at, id
    `)
    const loadCredentialSecretsStatement = sql.statement<
        CredentialSecretRow,
        [projectId: string, credentialId: string]
    >(`
        select ${secretColumns}
        from project_publisher_credential_contexts as publisher_credentials
        where project_id = ?1
          and id = ?2
    `)
    const loadCredentialSnapshotStatement = sql.statement<
        PublisherCredentialSnapshot,
        [projectId: string, credentialId: string]
    >(`
        select state,
               updated_at as updatedAt,
               revision
        from project_publisher_credential_contexts as publisher_credentials
        where project_id = ?1
          and id = ?2
    `)
    const insertCredentialStatement = sql.statement<
        { changes: number },
        [
            id: string,
            projectId: string,
            providerId: string,
            externalAccountId: string,
            externalAccountName: string | null,
            scopesJson: string,
            state: PublisherCredentialState,
            expiresAt: number | null,
            connectedByActorId: string,
            providerApplicationId: string | null,
            encryptionVersion: number,
            encryptionKeyId: string,
            accessTokenCiphertext: Uint8Array,
            accessTokenNonce: Uint8Array,
            refreshTokenCiphertext: Uint8Array | null,
            refreshTokenNonce: Uint8Array | null,
            providerSessionCiphertext: Uint8Array | null,
            providerSessionNonce: Uint8Array | null,
            timestamp: number,
        ]
    >(`
        insert into publisher_credentials (
            id,
            workspace_id,
            provider_id,
            external_account_id,
            external_account_name,
            scopes,
            state,
            expires_at,
            connected_by_actor_id,
            provider_application_id,
            encryption_version,
            encryption_key_id,
            access_token_ciphertext,
            access_token_nonce,
            refresh_token_ciphertext,
            refresh_token_nonce,
            provider_session_ciphertext,
            provider_session_nonce,
            created_at,
            updated_at
        ) values (
            ?1, (select workspace_id from projects where id = ?2), ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?19
        )
    `)
    const replaceTokensStatement = sql.statement<
        { changes: number },
        [
            encryptionVersion: number,
            encryptionKeyId: string,
            accessTokenCiphertext: Uint8Array,
            accessTokenNonce: Uint8Array,
            refreshTokenCiphertext: Uint8Array | null,
            refreshTokenNonce: Uint8Array | null,
            providerSessionCiphertext: Uint8Array | null,
            providerSessionNonce: Uint8Array | null,
            expiresAt: number | null,
            scopesJson: string,
            providerApplicationId: string | null,
            timestamp: number,
            projectId: string,
            credentialId: string,
            revision: number,
        ]
    >(`
        update publisher_credentials
        set encryption_version = ?1,
            encryption_key_id = ?2,
            access_token_ciphertext = ?3,
            access_token_nonce = ?4,
            refresh_token_ciphertext = ?5,
            refresh_token_nonce = ?6,
            provider_session_ciphertext = ?7,
            provider_session_nonce = ?8,
            expires_at = ?9,
            scopes = ?10,
            provider_application_id = ?11,
            state = 'active',
            revision = revision + 1,
            updated_at = ?12
        where id = ?14
          and revision = ?15
          and exists (
              select 1
              from project_publisher_credential_contexts as visible
              where visible.project_id = ?13
                and visible.id = publisher_credentials.id
          )
    `)
    // A fresh grant starts health from nothing: no remembered failure, backoff or alert, and
    // the refresh-token anchor at the reconnect instant. The credential row is reused across
    // reconnects, so without this the deadline would stay anchored at first connection.
    const resetConnectionHealthStatement = sql.statement<
        { changes: number },
        [credentialId: string, at: number]
    >(`
        insert into publisher_credential_health (
            credential_id, workspace_id, provider_id, last_success_at,
            refresh_token_issued_at, maintenance_failures, updated_at
        )
        select cred.id, cred.workspace_id, cred.provider_id, ?2, ?2, 0, ?2
        from publisher_credentials cred
        where cred.id = ?1
        on conflict(credential_id) do update set
            last_success_at = excluded.last_success_at,
            last_failure_at = null,
            last_failure_reason = null,
            last_failure_detail = null,
            quota_remaining = null,
            quota_limit = null,
            quota_resets_at = null,
            refresh_token_issued_at = excluded.refresh_token_issued_at,
            refresh_token_lifetime_ms = null,
            last_maintenance_at = null,
            maintenance_failures = 0,
            retry_after = null,
            notified_at = null,
            notified_reason = null,
            updated_at = excluded.updated_at
    `)
    const markReconnectRequiredStatement = sql.statement<
        { changes: number },
        [
            timestamp: number,
            projectId: string,
            credentialId: string,
            expectedRevision: number | null,
        ]
    >(`
        update publisher_credentials
        set state = 'reconnect_required',
            revision = revision + 1,
            updated_at = ?1
        where id = ?3
          and state != 'revoked'
          and (cast(?4 as bigint) is null or revision = ?4)
          and exists (
              select 1
              from project_publisher_credential_contexts as visible
              where visible.project_id = ?2
                and visible.id = publisher_credentials.id
          )
    `)
    const revokeCredentialStatement = sql.statement<
        { changes: number },
        [timestamp: number, projectId: string, credentialId: string]
    >(`
        update publisher_credentials
        set state = 'revoked',
            expires_at = null,
            encryption_version = null,
            encryption_key_id = null,
            access_token_ciphertext = null,
            access_token_nonce = null,
            refresh_token_ciphertext = null,
            refresh_token_nonce = null,
            provider_session_ciphertext = null,
            provider_session_nonce = null,
            revision = revision + 1,
            updated_at = ?1
        where id = ?3
          and state != 'revoked'
          and exists (
              select 1
              from project_active_publisher_credential_contexts as visible
              where visible.project_id = ?2
                and visible.id = publisher_credentials.id
          )
    `)
    const revokeUnreferencedCredentialStatement = sql.statement<
        { changes: number },
        [timestamp: number, projectId: string, credentialId: string]
    >(`
        update publisher_credentials
        set state = 'revoked',
            expires_at = null,
            encryption_version = null,
            encryption_key_id = null,
            access_token_ciphertext = null,
            access_token_nonce = null,
            refresh_token_ciphertext = null,
            refresh_token_nonce = null,
            provider_session_ciphertext = null,
            provider_session_nonce = null,
            revision = revision + 1,
            updated_at = ?1
        where id = ?3
          and state != 'revoked'
          and exists (
              select 1
              from project_active_publisher_credential_contexts as visible
              where visible.project_id = ?2
                and visible.id = publisher_credentials.id
          )
          and not exists (
              select 1
              from publisher_connections
              where publisher_connections.credential_id = publisher_credentials.id
          )
    `)

    const workspaceActors = createWorkspaceActorStore(database, { now, createId })
    const persistCredential = defineTransaction(
        database,
        async (
            workspaceId: string,
            projectId: string,
            projectActorId: string,
            values: () => Parameters<typeof insertCredentialStatement.run>
        ): Promise<
            | { readonly kind: 'not_found' }
            | { readonly kind: 'already_exists'; readonly row: CredentialMetadataRow }
            | { readonly kind: 'created'; readonly workspaceActorId: string }
        > => {
            const actor = await workspaceActors.ensureFromProjectActor({
                workspaceId,
                projectActorId,
            })
            if (actor === null) return { kind: 'not_found' }
            const args = values()
            const existing = await loadCredentialByExternalAccountStatement.get(
                projectId,
                args[2] as string,
                args[3] as string
            )
            if (existing !== null) return { kind: 'already_exists', row: existing }
            args[8] = actor.id
            const inserted = await insertCredentialStatement.run(...args)
            if (inserted.changes !== 1)
                throw new Error('Publisher credential insertion did not persist a row')
            return { kind: 'created', workspaceActorId: actor.id }
        }
    )

    const persistReplacement = defineTransaction(
        database,
        async (
            credentialId: string,
            timestamp: number,
            freshGrant: boolean,
            values: () => Parameters<typeof replaceTokensStatement.run>
        ): Promise<{ readonly changes: number }> => {
            const result = await replaceTokensStatement.run(...values())
            if (result.changes === 1 && freshGrant)
                await resetConnectionHealthStatement.run(credentialId, timestamp)
            return result
        }
    )

    const store = {
        async withPublisherCredentialRefresh<T>(
            projectId: string,
            credentialId: string,
            operation: (context: PublisherCredentialRefreshContext | null) => Promise<T>,
            signal?: AbortSignal
        ): Promise<T> {
            const project = requireNonBlank(projectId, 'projectId')
            const id = requireNonBlank(credentialId, 'credentialId')
            return coordinatePublisherCredentialRefresh(
                database,
                id,
                async () => {
                    const row = await loadCredentialSecretsStatement.get(project, id)
                    if (!row || row.state !== 'active') return operation(null)
                    const secrets = await store.resolvePublisherCredentialSecrets(project, id)
                    const current = await loadCredentialSecretsStatement.get(project, id)
                    if (
                        !secrets ||
                        !current ||
                        current.state !== 'active' ||
                        current.revision !== row.revision
                    )
                        return operation(null)
                    let revision = row.revision
                    return operation({
                        credential: toCredential(current),
                        now: () => requireTimestamp(now(), 'now'),
                        secrets,
                        async replaceTokens(input) {
                            const result = await store.replacePublisherCredentialTokens({
                                ...input,
                                projectId: project,
                                credentialId: id,
                                expectedRevision: revision,
                            })
                            if (result.kind === 'updated') revision = result.revision
                            return result
                        },
                        async markReconnectRequired() {
                            const result = await markReconnectRequiredStatement.run(
                                requireTimestamp(now(), 'now'),
                                project,
                                id,
                                revision
                            )
                            if (result.changes !== 1) return null
                            revision += 1
                            return revision
                        },
                    })
                },
                signal
            )
        },

        async createPublisherCredential(
            input: CreatePublisherCredentialInput
        ): Promise<CreatePublisherCredentialResult> {
            const projectId = requireNonBlank(input.projectId, 'projectId')
            const connectedByActorId = requireNonBlank(
                input.connectedByActorId,
                'connectedByActorId'
            )
            const providerId = requireNonBlank(input.providerId, 'providerId')
            const externalAccountId = requireNonBlank(input.externalAccountId, 'externalAccountId')
            const projectRow = await loadProjectStatement.get(projectId)
            const actorRow = await loadActorStatement.get(projectId, connectedByActorId)
            if (projectRow === null || actorRow === null) return { kind: 'not_found' }

            const existing = await loadCredentialByExternalAccountStatement.get(
                projectId,
                providerId,
                externalAccountId
            )
            if (existing !== null) {
                return { kind: 'already_exists', credential: toCredential(existing) }
            }

            const timestamp = requireTimestamp(now(), 'now')
            const credential = createPublisherCredential({
                id: createId(),
                project: toProject(projectRow),
                connectedBy: toActor(actorRow),
                providerId,
                providerApplicationId: input.providerApplicationId,
                externalAccountId,
                externalAccountName: input.externalAccountName,
                scopes: input.scopes,
                expiresAt: input.expiresAt,
                now: timestamp,
            })
            const accessToken = await cipher.encrypt(
                {
                    recordId: credential.id,
                    providerId: credential.providerId,
                    field: 'access_token',
                },
                input.accessToken
            )
            const refreshToken =
                input.refreshToken === null || input.refreshToken === undefined
                    ? null
                    : await cipher.encrypt(
                          {
                              recordId: credential.id,
                              providerId: credential.providerId,
                              field: 'refresh_token',
                          },
                          input.refreshToken
                      )
            const providerSession =
                input.providerSession === null || input.providerSession === undefined
                    ? null
                    : await cipher.encrypt(
                          {
                              recordId: credential.id,
                              providerId: credential.providerId,
                              field: 'provider_session',
                          },
                          input.providerSession
                      )

            // Check-and-insert is one synchronous transaction: encryption above awaited,
            // so a concurrent flow may have staged the same account in between.
            const outcome = await persistCredential.immediate(
                projectRow.workspaceId!,
                credential.projectId,
                connectedByActorId,
                () => [
                    credential.id,
                    credential.projectId,
                    credential.providerId,
                    credential.externalAccountId,
                    credential.externalAccountName,
                    JSON.stringify(credential.scopes),
                    credential.state,
                    credential.expiresAt,
                    '',
                    credential.providerApplicationId ?? null,
                    accessToken.version,
                    accessToken.keyId,
                    accessToken.ciphertext,
                    accessToken.nonce,
                    refreshToken?.ciphertext ?? null,
                    refreshToken?.nonce ?? null,
                    providerSession?.ciphertext ?? null,
                    providerSession?.nonce ?? null,
                    timestamp,
                ]
            )
            if (outcome.kind === 'not_found') return outcome
            if (outcome.kind === 'already_exists') {
                return { kind: 'already_exists', credential: toCredential(outcome.row) }
            }
            // Attribution is the workspace actor snapshot, matching every later read.
            return {
                kind: 'created',
                credential: { ...credential, connectedByActorId: outcome.workspaceActorId },
            }
        },

        async getPublisherCredential(
            projectId: string,
            credentialId: string
        ): Promise<PublisherCredential | null> {
            const row = await loadCredentialMetadataStatement.get(
                requireNonBlank(projectId, 'projectId'),
                requireNonBlank(credentialId, 'credentialId')
            )
            return row === null ? null : toCredential(row)
        },

        /**
         * One read of the facts a publication outcome is judged against, revision included,
         * so a health write can be guarded by exactly the version the outcome observed.
         */
        async getPublisherCredentialSnapshot(
            projectId: string,
            credentialId: string
        ): Promise<PublisherCredentialSnapshot | null> {
            return await loadCredentialSnapshotStatement.get(
                requireNonBlank(projectId, 'projectId'),
                requireNonBlank(credentialId, 'credentialId')
            )
        },

        async listPublisherCredentials(projectId: string): Promise<PublisherCredential[]> {
            return (
                await listCredentialMetadataStatement.all(requireNonBlank(projectId, 'projectId'))
            ).map(toCredential)
        },

        async resolvePublisherCredentialSecrets(
            projectId: string,
            credentialId: string
        ): Promise<PublisherCredentialSecrets | null> {
            const row = await loadCredentialSecretsStatement.get(
                requireNonBlank(projectId, 'projectId'),
                requireNonBlank(credentialId, 'credentialId')
            )
            if (row === null || row.state !== 'active') return null

            const accessToken = envelopeFromRow(row, 'access_token')
            if (accessToken === null) {
                throw new Error('Active publisher credential has no access token')
            }
            const refreshToken = envelopeFromRow(row, 'refresh_token')
            const providerSession = envelopeFromRow(row, 'provider_session')
            const context = { recordId: row.id, providerId: row.providerId } as const

            return {
                accessToken: await cipher.decrypt(
                    { ...context, field: 'access_token' },
                    accessToken
                ),
                refreshToken:
                    refreshToken === null
                        ? null
                        : await cipher.decrypt(
                              { ...context, field: 'refresh_token' },
                              refreshToken
                          ),
                providerSession:
                    providerSession === null
                        ? null
                        : await cipher.decrypt(
                              { ...context, field: 'provider_session' },
                              providerSession
                          ),
            }
        },

        async replacePublisherCredentialTokens(
            input: ReplacePublisherCredentialTokensInput
        ): Promise<ReplacePublisherCredentialTokensResult> {
            const projectId = requireNonBlank(input.projectId, 'projectId')
            const credentialId = requireNonBlank(input.credentialId, 'credentialId')
            const expiresAt =
                input.expiresAt === null ? null : requireTimestamp(input.expiresAt, 'expiresAt')
            const row = await loadCredentialSecretsStatement.get(projectId, credentialId)
            if (row === null) return { kind: 'not_found' }
            if (input.expectedRevision !== undefined && row.revision !== input.expectedRevision)
                return { kind: 'conflict' }
            const scopesJson =
                input.scopes === undefined
                    ? row.scopesJson
                    : JSON.stringify(
                          [
                              ...new Set(
                                  input.scopes.map(scope => requireNonBlank(scope, 'scope'))
                              ),
                          ].sort()
                      )

            let refreshTokenValue = input.refreshToken
            if (refreshTokenValue === undefined) {
                const existingRefreshToken = envelopeFromRow(row, 'refresh_token')
                refreshTokenValue =
                    existingRefreshToken === null
                        ? null
                        : await cipher.decrypt(
                              {
                                  recordId: row.id,
                                  providerId: row.providerId,
                                  field: 'refresh_token',
                              },
                              existingRefreshToken
                          )
            }

            let providerSessionValue = input.providerSession
            if (providerSessionValue === undefined) {
                const existingProviderSession = envelopeFromRow(row, 'provider_session')
                providerSessionValue =
                    existingProviderSession === null
                        ? null
                        : await cipher.decrypt(
                              {
                                  recordId: row.id,
                                  providerId: row.providerId,
                                  field: 'provider_session',
                              },
                              existingProviderSession
                          )
            }

            const accessToken = await cipher.encrypt(
                {
                    recordId: row.id,
                    providerId: row.providerId,
                    field: 'access_token',
                },
                input.accessToken
            )
            const refreshToken =
                refreshTokenValue === null
                    ? null
                    : await cipher.encrypt(
                          {
                              recordId: row.id,
                              providerId: row.providerId,
                              field: 'refresh_token',
                          },
                          refreshTokenValue
                      )
            const providerSession =
                providerSessionValue === null
                    ? null
                    : await cipher.encrypt(
                          {
                              recordId: row.id,
                              providerId: row.providerId,
                              field: 'provider_session',
                          },
                          providerSessionValue
                      )
            const timestamp = requireTimestamp(now(), 'now')
            const result = await persistReplacement.immediate(
                credentialId,
                timestamp,
                input.expectedRevision === undefined,
                () => [
                    accessToken.version,
                    accessToken.keyId,
                    accessToken.ciphertext,
                    accessToken.nonce,
                    refreshToken?.ciphertext ?? null,
                    refreshToken?.nonce ?? null,
                    providerSession?.ciphertext ?? null,
                    providerSession?.nonce ?? null,
                    expiresAt,
                    scopesJson,
                    input.providerApplicationId === undefined
                        ? row.providerApplicationId
                        : input.providerApplicationId,
                    timestamp,
                    projectId,
                    credentialId,
                    row.revision,
                ]
            )
            if (result.changes !== 1) return { kind: 'conflict' }

            const updated = await loadCredentialMetadataStatement.get(projectId, credentialId)
            if (updated === null) return { kind: 'not_found' }
            // The committed update matched `row.revision` and incremented it by one, so the
            // revision this mutation committed is known without rereading it: a reread could
            // already carry a concurrent writer's later revision.
            return {
                kind: 'updated',
                credential: toCredential(updated),
                revision: row.revision + 1,
            }
        },

        async markPublisherCredentialReconnectRequired(
            projectId: string,
            credentialId: string,
            expectedRevision?: number
        ): Promise<PublisherCredential | null> {
            const normalizedProjectId = requireNonBlank(projectId, 'projectId')
            const normalizedCredentialId = requireNonBlank(credentialId, 'credentialId')
            await markReconnectRequiredStatement.run(
                requireTimestamp(now(), 'now'),
                normalizedProjectId,
                normalizedCredentialId,
                expectedRevision ?? null
            )
            const row = await loadCredentialMetadataStatement.get(
                normalizedProjectId,
                normalizedCredentialId
            )
            return row === null ? null : toCredential(row)
        },

        async revokePublisherCredential(
            projectId: string,
            credentialId: string
        ): Promise<PublisherCredential | null> {
            const normalizedProjectId = requireNonBlank(projectId, 'projectId')
            const normalizedCredentialId = requireNonBlank(credentialId, 'credentialId')
            await revokeCredentialStatement.run(
                requireTimestamp(now(), 'now'),
                normalizedProjectId,
                normalizedCredentialId
            )
            const row = await loadCredentialMetadataStatement.get(
                normalizedProjectId,
                normalizedCredentialId
            )
            return row === null ? null : toCredential(row)
        },

        async revokePublisherCredentialIfUnreferenced(
            projectId: string,
            credentialId: string
        ): Promise<void> {
            await revokeUnreferencedCredentialStatement.run(
                requireTimestamp(now(), 'now'),
                requireNonBlank(projectId, 'projectId'),
                requireNonBlank(credentialId, 'credentialId')
            )
        },
    }
    return store
}

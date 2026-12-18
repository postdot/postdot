import type { DatabaseHandle } from './client'

/**
 * Prefix for a client an operator registered by hand, so the list can tell those
 * apart from dynamically registered clients (plain UUIDs) without another column.
 */
export const registeredClientIdPrefix = 'pc_'

export interface OAuthClientRecord {
    readonly clientId: string
    readonly clientSecretHash: string | null
    readonly name: string
    readonly redirectUris: readonly string[]
    readonly grantTypes: readonly string[]
    readonly responseTypes: readonly string[]
    readonly tokenEndpointAuthMethod: string
    readonly registrationTokenHash: string | null
    readonly createdAt: number
}

export interface OAuthGrantRecord {
    readonly id: string
    readonly userId: string
    readonly clientId: string
    readonly clientName: string
    readonly projectIds: readonly string[]
    readonly capabilities: readonly string[]
    readonly scope: string
    /** RFC 8707 resource the grant was issued for (the MCP endpoint or the full API). */
    readonly resource: string
    readonly createdAt: number
    readonly revokedAt: number | null
    readonly lastUsedAt: number | null
    readonly lastClient: string | null
}

export interface OAuthAuthorizationRequestRecord {
    readonly id: string
    readonly clientId: string
    readonly userId: string | null
    readonly redirectUri: string
    readonly state: string | null
    readonly codeChallenge: string
    readonly scope: string
    readonly resource: string | null
    readonly status: 'pending' | 'approved' | 'denied'
    readonly grantId: string | null
    readonly expiresAt: number
    readonly createdAt: number
    readonly decidedAt: number | null
}

export interface OAuthCodeRecord {
    readonly codeHash: string
    readonly requestId: string
    readonly grantId: string
    readonly clientId: string
    readonly userId: string
    readonly redirectUri: string
    readonly codeChallenge: string
    readonly scope: string
    readonly expiresAt: number
    readonly consumedAt: number | null
    readonly createdAt: number
}

export interface OAuthTokenRecord {
    readonly id: string
    readonly grantId: string
    readonly familyId: string
    readonly accessExpiresAt: number
    readonly refreshExpiresAt: number | null
    readonly refreshRetiredAt: number | null
    readonly revokedAt: number | null
    readonly createdAt: number
}

export interface OAuthAccessTokenContext {
    readonly token: OAuthTokenRecord
    readonly grant: OAuthGrantRecord
}

export interface OAuthDeviceRequestRecord {
    readonly deviceCodeHash: string
    readonly userCodeHash: string
    readonly clientId: string
    readonly clientName: string
    readonly scope: string
    readonly resource: string | null
    readonly status: 'pending' | 'approved' | 'denied' | 'consumed'
    readonly userId: string | null
    readonly grantId: string | null
    readonly lastPolledAt: number | null
    readonly expiresAt: number
    readonly createdAt: number
    readonly decidedAt: number | null
}

export type OAuthRefreshRotation = 'rotated' | 'reuse' | 'invalid'

export interface OAuthStore {
    registerClient(client: OAuthClientRecord): Promise<void>
    getClient(clientId: string): Promise<OAuthClientRecord | null>
    /** Every client this installation has seen, newest first. */
    listClients(): Promise<readonly OAuthClientRecord[]>
    deleteClient(clientId: string, now: number): Promise<void>
    createAuthorizationRequest(request: OAuthAuthorizationRequestRecord): Promise<void>
    getAuthorizationRequest(id: string): Promise<OAuthAuthorizationRequestRecord | null>
    approveAuthorizationRequest(input: {
        readonly requestId: string
        readonly userId: string
        readonly grant: OAuthGrantRecord
        readonly codeHash: string
        readonly codeExpiresAt: number
        readonly now: number
    }): Promise<boolean>
    denyAuthorizationRequest(requestId: string, userId: string, now: number): Promise<boolean>
    getAuthorizationCode(codeHash: string): Promise<OAuthCodeRecord | null>
    consumeAuthorizationCode(codeHash: string, now: number): Promise<OAuthCodeRecord | null>
    getGrant(id: string): Promise<OAuthGrantRecord | null>
    listGrantsForUser(userId: string): Promise<readonly OAuthGrantRecord[]>
    revokeGrant(grantId: string, now: number): Promise<void>
    touchGrantUse(grantId: string, clientName: string, now: number): Promise<void>
    issueTokenPair(input: {
        readonly id: string
        readonly grantId: string
        readonly familyId: string
        readonly accessHash: string
        readonly refreshHash: string | null
        readonly accessExpiresAt: number
        readonly refreshExpiresAt: number | null
        readonly now: number
    }): Promise<void>
    getAccessTokenContext(accessHash: string, now: number): Promise<OAuthAccessTokenContext | null>
    rotateRefreshToken(input: {
        readonly presentedRefreshHash: string
        readonly expectedClientId: string | null
        readonly newTokenId: string
        readonly newAccessHash: string
        readonly newRefreshHash: string
        readonly accessExpiresAt: number
        readonly refreshExpiresAt: number
        readonly now: number
    }): Promise<OAuthRefreshRotation>
    getTokenGrantByAnyHash(hash: string): Promise<{
        readonly grantId: string
        readonly clientId: string
        readonly familyId: string
    } | null>
    revokeTokenFamily(familyId: string, now: number): Promise<void>
    countActiveGrants(userId: string, clientId: string): Promise<number>
    sweepExpired(now: number): Promise<void>
    createDeviceRequest(request: OAuthDeviceRequestRecord): Promise<void>
    getDeviceRequestByDeviceCodeHash(
        deviceCodeHash: string
    ): Promise<OAuthDeviceRequestRecord | null>
    getDeviceRequestByUserCodeHash(userCodeHash: string): Promise<OAuthDeviceRequestRecord | null>
    approveDeviceRequest(input: {
        readonly userCodeHash: string
        readonly userId: string
        readonly grant: OAuthGrantRecord
        readonly now: number
    }): Promise<boolean>
    denyDeviceRequest(userCodeHash: string, userId: string, now: number): Promise<boolean>
    touchDevicePoll(deviceCodeHash: string, now: number): Promise<void>
    consumeDeviceRequest(
        deviceCodeHash: string,
        now: number
    ): Promise<OAuthDeviceRequestRecord | null>
}

function parseStringList(value: unknown): string[] {
    if (typeof value !== 'string' || value.length === 0) return []
    try {
        const parsed: unknown = JSON.parse(value)
        return Array.isArray(parsed)
            ? parsed.filter((item): item is string => typeof item === 'string')
            : []
    } catch {
        return []
    }
}

function nullableNumber(value: unknown): number | null {
    return value === null || value === undefined ? null : Number(value)
}

interface ClientRow {
    readonly clientId: string
    readonly clientSecretHash: string | null
    readonly name: string
    readonly redirectUris: string
    readonly grantTypes: string
    readonly responseTypes: string
    readonly tokenEndpointAuthMethod: string
    readonly registrationTokenHash: string | null
    readonly createdAt: number
}

const clientColumns =
    'client_id as "clientId", client_secret_hash as "clientSecretHash", name, ' +
    'redirect_uris as "redirectUris", grant_types as "grantTypes", response_types as "responseTypes", ' +
    'token_endpoint_auth_method as "tokenEndpointAuthMethod", ' +
    'registration_token_hash as "registrationTokenHash", created_at as "createdAt"'

function toClient(row: ClientRow): OAuthClientRecord {
    return {
        clientId: row.clientId,
        clientSecretHash: row.clientSecretHash,
        name: row.name,
        redirectUris: parseStringList(row.redirectUris),
        grantTypes: parseStringList(row.grantTypes),
        responseTypes: parseStringList(row.responseTypes),
        tokenEndpointAuthMethod: row.tokenEndpointAuthMethod,
        registrationTokenHash: row.registrationTokenHash,
        createdAt: Number(row.createdAt),
    }
}

interface GrantRow {
    readonly id: string
    readonly userId: string
    readonly clientId: string
    readonly clientName: string
    readonly projectIds: string
    readonly capabilities: string
    readonly scope: string
    readonly resource: string
    readonly createdAt: number
    readonly revokedAt: number | null
    readonly lastUsedAt: number | null
    readonly lastClient: string | null
}

const grantColumns =
    'id, user_id as "userId", client_id as "clientId", client_name as "clientName", ' +
    'project_ids as "projectIds", capabilities, scope, resource, created_at as "createdAt", ' +
    'revoked_at as "revokedAt", last_used_at as "lastUsedAt", last_client as "lastClient"'

function toGrant(row: GrantRow): OAuthGrantRecord {
    return {
        id: row.id,
        userId: row.userId,
        clientId: row.clientId,
        clientName: row.clientName,
        projectIds: parseStringList(row.projectIds),
        capabilities: parseStringList(row.capabilities),
        scope: row.scope,
        resource: row.resource,
        createdAt: Number(row.createdAt),
        revokedAt: nullableNumber(row.revokedAt),
        lastUsedAt: nullableNumber(row.lastUsedAt),
        lastClient: row.lastClient,
    }
}

interface AuthorizationRequestRow {
    readonly id: string
    readonly clientId: string
    readonly userId: string | null
    readonly redirectUri: string
    readonly state: string | null
    readonly codeChallenge: string
    readonly scope: string
    readonly resource: string | null
    readonly status: string
    readonly grantId: string | null
    readonly expiresAt: number
    readonly createdAt: number
    readonly decidedAt: number | null
}

const authorizationRequestColumns =
    'id, client_id as "clientId", user_id as "userId", redirect_uri as "redirectUri", ' +
    'state, code_challenge as "codeChallenge", scope, resource, status, grant_id as "grantId", ' +
    'expires_at as "expiresAt", created_at as "createdAt", decided_at as "decidedAt"'

function toAuthorizationRequest(row: AuthorizationRequestRow): OAuthAuthorizationRequestRecord {
    return {
        id: row.id,
        clientId: row.clientId,
        userId: row.userId,
        redirectUri: row.redirectUri,
        state: row.state,
        codeChallenge: row.codeChallenge,
        scope: row.scope,
        resource: row.resource,
        status: row.status as OAuthAuthorizationRequestRecord['status'],
        grantId: row.grantId,
        expiresAt: Number(row.expiresAt),
        createdAt: Number(row.createdAt),
        decidedAt: nullableNumber(row.decidedAt),
    }
}

interface CodeRow {
    readonly codeHash: string
    readonly requestId: string
    readonly grantId: string
    readonly clientId: string
    readonly userId: string
    readonly redirectUri: string
    readonly codeChallenge: string
    readonly scope: string
    readonly expiresAt: number
    readonly consumedAt: number | null
    readonly createdAt: number
}

const codeColumns =
    'code_hash as "codeHash", request_id as "requestId", grant_id as "grantId", ' +
    'client_id as "clientId", user_id as "userId", redirect_uri as "redirectUri", ' +
    'code_challenge as "codeChallenge", scope, expires_at as "expiresAt", ' +
    'consumed_at as "consumedAt", created_at as "createdAt"'

function toCode(row: CodeRow): OAuthCodeRecord {
    return {
        codeHash: row.codeHash,
        requestId: row.requestId,
        grantId: row.grantId,
        clientId: row.clientId,
        userId: row.userId,
        redirectUri: row.redirectUri,
        codeChallenge: row.codeChallenge,
        scope: row.scope,
        expiresAt: Number(row.expiresAt),
        consumedAt: nullableNumber(row.consumedAt),
        createdAt: Number(row.createdAt),
    }
}

interface TokenRow {
    readonly id: string
    readonly grantId: string
    readonly familyId: string
    readonly accessExpiresAt: number
    readonly refreshExpiresAt: number | null
    readonly refreshRetiredAt: number | null
    readonly revokedAt: number | null
    readonly createdAt: number
}

interface DeviceRequestRow {
    readonly deviceCodeHash: string
    readonly userCodeHash: string
    readonly clientId: string
    readonly clientName: string
    readonly scope: string
    readonly resource: string | null
    readonly status: string
    readonly userId: string | null
    readonly grantId: string | null
    readonly lastPolledAt: number | null
    readonly expiresAt: number
    readonly createdAt: number
    readonly decidedAt: number | null
}

const deviceRequestColumns =
    'device_code_hash as "deviceCodeHash", user_code_hash as "userCodeHash", ' +
    'client_id as "clientId", client_name as "clientName", scope, resource, status, ' +
    'user_id as "userId", grant_id as "grantId", last_polled_at as "lastPolledAt", ' +
    'expires_at as "expiresAt", created_at as "createdAt", decided_at as "decidedAt"'

function toDeviceRequest(row: DeviceRequestRow): OAuthDeviceRequestRecord {
    return {
        deviceCodeHash: row.deviceCodeHash,
        userCodeHash: row.userCodeHash,
        clientId: row.clientId,
        clientName: row.clientName,
        scope: row.scope,
        resource: row.resource,
        status: row.status as OAuthDeviceRequestRecord['status'],
        userId: row.userId,
        grantId: row.grantId,
        lastPolledAt: nullableNumber(row.lastPolledAt),
        expiresAt: Number(row.expiresAt),
        createdAt: Number(row.createdAt),
        decidedAt: nullableNumber(row.decidedAt),
    }
}

/** Returned usage writes stay throttled so the hottest call never pays for telemetry. */
const grantUseWriteWindowMs = 60_000

function grantValues(
    grant: OAuthGrantRecord
): [string, string, string, string, string, string, string, string, number] {
    return [
        grant.id,
        grant.userId,
        grant.clientId,
        grant.clientName,
        JSON.stringify(grant.projectIds),
        JSON.stringify(grant.capabilities),
        grant.scope,
        grant.resource,
        grant.createdAt,
    ]
}

/**
 * Persistence for the OAuth 2.1 authorization server (SPEC-023, ADR-111).
 * Every secret value arrives already hashed by the API layer; this store never
 * sees plaintext codes or tokens. One-time values (codes, device approvals,
 * refresh rotations) move with conditional updates inside immediate
 * transactions, so a replay loses the race and fails closed on both engines.
 */
export function createOAuthStore(database: DatabaseHandle): OAuthStore {
    const { sql } = database
    // A client identified by a metadata document is written on first use, so the
    // rest of the flow reads it like any registration. A document may be
    // republished with new redirect URIs, hence the update.
    const insertClient = sql.statement(
        `insert into oauth_clients (client_id, client_secret_hash, name, redirect_uris, grant_types,
         response_types, token_endpoint_auth_method, registration_token_hash, created_at)
         values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
         on conflict (client_id) do update set
            client_secret_hash = excluded.client_secret_hash,
            name = excluded.name,
            redirect_uris = excluded.redirect_uris,
            grant_types = excluded.grant_types,
            response_types = excluded.response_types,
            token_endpoint_auth_method = excluded.token_endpoint_auth_method,
            registration_token_hash = excluded.registration_token_hash`
    )
    const readClient = sql.statement<ClientRow, [string]>(
        `select ${clientColumns} from oauth_clients where client_id = ?1`
    )
    const readClients = sql.statement<ClientRow, []>(
        `select ${clientColumns} from oauth_clients order by created_at desc`
    )
    const revokeGrantsOfClient = sql.statement(
        `update oauth_grants set revoked_at = ?2 where client_id = ?1 and revoked_at is null`
    )
    const revokeTokensOfClient = sql.statement(
        `update oauth_tokens set revoked_at = ?2 where grant_id in
         (select id from oauth_grants where client_id = ?1) and revoked_at is null`
    )
    const removeClient = sql.statement(`delete from oauth_clients where client_id = ?1`)
    const insertAuthorizationRequest = sql.statement(
        `insert into oauth_authorization_requests (id, client_id, redirect_uri, state, code_challenge,
         scope, resource, status, expires_at, created_at)
         values (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'pending', ?8, ?9)`
    )
    const readAuthorizationRequest = sql.statement<AuthorizationRequestRow, [string]>(
        `select ${authorizationRequestColumns} from oauth_authorization_requests where id = ?1`
    )
    const markRequestApproved = sql.statement(
        `update oauth_authorization_requests set status = 'approved', user_id = ?2, grant_id = ?3, decided_at = ?4
         where id = ?1 and status = 'pending' and expires_at > ?4`
    )
    const markRequestDenied = sql.statement(
        `update oauth_authorization_requests set status = 'denied', user_id = ?2, decided_at = ?3
         where id = ?1 and status = 'pending' and expires_at > ?3`
    )
    const insertGrant = sql.statement(
        `insert into oauth_grants (id, user_id, client_id, client_name, project_ids, capabilities,
         scope, resource, created_at)
         values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`
    )
    const insertCode = sql.statement(
        `insert into oauth_codes (code_hash, request_id, grant_id, client_id, user_id, redirect_uri,
         code_challenge, scope, expires_at, created_at)
         values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`
    )
    const readCode = sql.statement<CodeRow, [string]>(
        `select ${codeColumns} from oauth_codes where code_hash = ?1`
    )
    const consumeCode = sql.statement(
        `update oauth_codes set consumed_at = ?2 where code_hash = ?1 and consumed_at is null and expires_at > ?2`
    )
    const readGrant = sql.statement<GrantRow, [string]>(
        `select ${grantColumns} from oauth_grants where id = ?1`
    )
    const listGrants = sql.statement<GrantRow, [string]>(
        `select ${grantColumns} from oauth_grants
         where user_id = ?1 and revoked_at is null order by created_at desc`
    )
    const revokeGrantRow = sql.statement(
        `update oauth_grants set revoked_at = ?2 where id = ?1 and revoked_at is null`
    )
    const revokeGrantTokens = sql.statement(
        `update oauth_tokens set revoked_at = ?2 where grant_id = ?1 and revoked_at is null`
    )
    const touchGrant = sql.statement(
        `update oauth_grants set last_used_at = ?2, last_client = ?3
         where id = ?1 and revoked_at is null and (last_used_at is null or last_used_at < ?4)`
    )
    const insertToken = sql.statement(
        `insert into oauth_tokens (id, grant_id, family_id, access_hash, refresh_hash, access_expires_at,
         refresh_expires_at, created_at)
         values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`
    )
    interface AccessContextRow extends TokenRow, GrantRow {
        readonly tokenId: string
        readonly tokenGrantId: string
        readonly tokenRevokedAt: number | null
        readonly tokenCreatedAt: number
    }
    const readAccessContext = sql.statement<AccessContextRow, [string, number]>(
        `select t.id as "tokenId", t.grant_id as "tokenGrantId",
                t.access_expires_at as "accessExpiresAt", t.refresh_expires_at as "refreshExpiresAt",
                t.refresh_retired_at as "refreshRetiredAt", t.revoked_at as "tokenRevokedAt",
                t.created_at as "tokenCreatedAt", t.family_id as "familyId",
                g.id as "id", g.user_id as "userId", g.client_id as "clientId",
                g.client_name as "clientName", g.project_ids as "projectIds",
                g.capabilities as "capabilities", g.scope as "scope", g.resource as "resource",
                g.created_at as "createdAt", g.revoked_at as "revokedAt",
                g.last_used_at as "lastUsedAt", g.last_client as "lastClient"
         from oauth_tokens t join oauth_grants g on g.id = t.grant_id
         where t.access_hash = ?1 and t.revoked_at is null and g.revoked_at is null
           and t.access_expires_at > ?2`
    )
    interface RefreshTokenRow {
        readonly tokenId: string
        readonly grantId: string
        readonly clientId: string
        readonly familyId: string
        readonly refreshExpiresAt: number | null
        readonly refreshRetiredAt: number | null
        readonly tokenRevokedAt: number | null
        readonly grantRevokedAt: number | null
    }
    const readRefreshToken = sql.statement<RefreshTokenRow, [string]>(
        `select t.id as "tokenId", t.grant_id as "grantId", g.client_id as "clientId",
                t.family_id as "familyId",
                t.refresh_expires_at as "refreshExpiresAt",
                t.refresh_retired_at as "refreshRetiredAt", t.revoked_at as "tokenRevokedAt",
                g.revoked_at as "grantRevokedAt"
         from oauth_tokens t join oauth_grants g on g.id = t.grant_id
         where t.refresh_hash = ?1`
    )
    const retireRefreshToken = sql.statement(
        `update oauth_tokens set refresh_retired_at = ?2 where id = ?1 and refresh_retired_at is null`
    )
    const revokeFamilyTokens = sql.statement(
        `update oauth_tokens set revoked_at = ?2 where family_id = ?1 and revoked_at is null`
    )
    const tokenGrantByAccessHash = sql.statement<
        { readonly grantId: string; readonly clientId: string; readonly familyId: string },
        [string]
    >(
        `select t.grant_id as "grantId", g.client_id as "clientId", t.family_id as "familyId"
         from oauth_tokens t join oauth_grants g on g.id = t.grant_id where t.access_hash = ?1`
    )
    const tokenGrantByRefreshHash = sql.statement<
        { readonly grantId: string; readonly clientId: string; readonly familyId: string },
        [string]
    >(
        `select t.grant_id as "grantId", g.client_id as "clientId", t.family_id as "familyId"
         from oauth_tokens t join oauth_grants g on g.id = t.grant_id where t.refresh_hash = ?1`
    )
    const countActiveGrantsStatement = sql.statement<
        { readonly grantCount: number },
        [string, string]
    >(
        `select count(*) as "grantCount" from oauth_grants
         where user_id = ?1 and client_id = ?2 and revoked_at is null`
    )
    const sweepCodes = sql.statement(
        `delete from oauth_codes where expires_at <= ?1 or consumed_at is not null`
    )
    const sweepAuthorizationRequests = sql.statement(
        `delete from oauth_authorization_requests where expires_at <= ?1`
    )
    const sweepDeviceRequests = sql.statement(
        `delete from oauth_device_requests where expires_at <= ?1`
    )
    const sweepTokens = sql.statement(
        `delete from oauth_tokens where
         (access_expires_at <= ?1 and (refresh_expires_at is null or refresh_expires_at <= ?1))
         or (revoked_at is not null and revoked_at <= ?2)`
    )
    // A client row only goes once every trace of its use is old: its own creation,
    // the last recorded use of any grant it holds, and any authorization request it
    // started. A client identified by a metadata document is re-read on each use and
    // leaves no recent trace once it is uninstalled, so its row goes the same way.
    // A client with a live access or refresh token always survives.
    const sweepClients = sql.statement(
        `delete from oauth_clients where created_at <= ?1
         and not exists (select 1 from oauth_grants g
                         where g.client_id = oauth_clients.client_id
                           and coalesce(g.last_used_at, g.created_at) > ?1)
         and not exists (select 1 from oauth_authorization_requests r
                         where r.client_id = oauth_clients.client_id and r.created_at > ?1)
         and not exists (select 1 from oauth_grants g join oauth_tokens t on t.grant_id = g.id
                         where g.client_id = oauth_clients.client_id and t.revoked_at is null
                           and (t.access_expires_at > ?2
                                or (t.refresh_expires_at is not null and t.refresh_expires_at > ?2)))`
    )
    const insertDeviceRequest = sql.statement(
        `insert into oauth_device_requests (device_code_hash, user_code_hash, client_id, client_name,
         scope, resource, status, expires_at, created_at)
         values (?1, ?2, ?3, ?4, ?5, ?6, 'pending', ?7, ?8)`
    )
    const readDeviceByCode = sql.statement<DeviceRequestRow, [string]>(
        `select ${deviceRequestColumns} from oauth_device_requests where device_code_hash = ?1`
    )
    const readDeviceByUserCode = sql.statement<DeviceRequestRow, [string]>(
        `select ${deviceRequestColumns} from oauth_device_requests where user_code_hash = ?1`
    )
    const markDeviceApproved = sql.statement(
        `update oauth_device_requests set status = 'approved', user_id = ?2, grant_id = ?3, decided_at = ?4
         where user_code_hash = ?1 and status = 'pending' and expires_at > ?4`
    )
    const markDeviceDenied = sql.statement(
        `update oauth_device_requests set status = 'denied', user_id = ?2, decided_at = ?3
         where user_code_hash = ?1 and status = 'pending' and expires_at > ?3`
    )
    const touchDevicePollRow = sql.statement(
        `update oauth_device_requests set last_polled_at = ?2 where device_code_hash = ?1`
    )
    const markDeviceConsumed = sql.statement(
        `update oauth_device_requests set status = 'consumed'
         where device_code_hash = ?1 and status = 'approved' and expires_at > ?2`
    )

    const revokeGrantNow = async (grantId: string, now: number): Promise<void> => {
        await revokeGrantRow.run(grantId, now)
        await revokeGrantTokens.run(grantId, now)
    }

    return {
        async registerClient(client) {
            await insertClient.run(
                client.clientId,
                client.clientSecretHash,
                client.name,
                JSON.stringify(client.redirectUris),
                JSON.stringify(client.grantTypes),
                JSON.stringify(client.responseTypes),
                client.tokenEndpointAuthMethod,
                client.registrationTokenHash,
                client.createdAt
            )
        },
        async getClient(clientId) {
            const row = await readClient.get(clientId)
            return row === null ? null : toClient(row)
        },
        async listClients() {
            const rows = await readClients.all()
            return rows.map(toClient)
        },
        async deleteClient(clientId, now) {
            await database.sql.transaction(async () => {
                await revokeTokensOfClient.run(clientId, now)
                await revokeGrantsOfClient.run(clientId, now)
                await removeClient.run(clientId)
            }, 'immediate')
        },
        async createAuthorizationRequest(request) {
            await insertAuthorizationRequest.run(
                request.id,
                request.clientId,
                request.redirectUri,
                request.state,
                request.codeChallenge,
                request.scope,
                request.resource,
                request.expiresAt,
                request.createdAt
            )
        },
        async getAuthorizationRequest(id) {
            const row = await readAuthorizationRequest.get(id)
            return row === null ? null : toAuthorizationRequest(row)
        },
        async approveAuthorizationRequest(input) {
            try {
                return await database.sql.transaction(async () => {
                    const request = await readAuthorizationRequest.get(input.requestId)
                    if (request === null) throw new Error('authorization request missing')
                    // The grant row lands first so the request update can point at it;
                    // a lost race throws and rolls the whole approval back.
                    await insertGrant.run(...grantValues(input.grant))
                    const marked = await markRequestApproved.run(
                        input.requestId,
                        input.userId,
                        input.grant.id,
                        input.now
                    )
                    if (marked.changes !== 1)
                        throw new Error('authorization request already decided')
                    await insertCode.run(
                        input.codeHash,
                        request.id,
                        input.grant.id,
                        request.clientId,
                        input.userId,
                        request.redirectUri,
                        request.codeChallenge,
                        input.grant.scope,
                        input.codeExpiresAt,
                        input.now
                    )
                    return true
                }, 'immediate')
            } catch {
                return false
            }
        },
        async denyAuthorizationRequest(requestId, userId, now) {
            const marked = await markRequestDenied.run(requestId, userId, now)
            return marked.changes === 1
        },
        async getAuthorizationCode(codeHash) {
            const row = await readCode.get(codeHash)
            return row === null ? null : toCode(row)
        },
        async consumeAuthorizationCode(codeHash, now) {
            return database.sql.transaction(async () => {
                const row = await readCode.get(codeHash)
                if (row === null || row.consumedAt !== null || Number(row.expiresAt) <= now) {
                    return null
                }
                const consumed = await consumeCode.run(codeHash, now)
                return consumed.changes === 1 ? toCode(row) : null
            }, 'immediate')
        },
        async getGrant(id) {
            const row = await readGrant.get(id)
            return row === null ? null : toGrant(row)
        },
        async listGrantsForUser(userId) {
            const rows = await listGrants.all(userId)
            return rows.map(toGrant)
        },
        async revokeGrant(grantId, now) {
            await database.sql.transaction(async () => {
                await revokeGrantNow(grantId, now)
            }, 'immediate')
        },
        async touchGrantUse(grantId, clientName, now) {
            await touchGrant.run(grantId, now, clientName, now - grantUseWriteWindowMs)
        },
        async issueTokenPair(input) {
            await insertToken.run(
                input.id,
                input.grantId,
                input.familyId,
                input.accessHash,
                input.refreshHash,
                input.accessExpiresAt,
                input.refreshExpiresAt,
                input.now
            )
        },
        async getAccessTokenContext(accessHash, now) {
            const row = await readAccessContext.get(accessHash, now)
            if (row === null) return null
            return {
                token: {
                    id: row.tokenId,
                    grantId: row.tokenGrantId,
                    familyId: row.familyId,
                    accessExpiresAt: Number(row.accessExpiresAt),
                    refreshExpiresAt: nullableNumber(row.refreshExpiresAt),
                    refreshRetiredAt: nullableNumber(row.refreshRetiredAt),
                    revokedAt: nullableNumber(row.tokenRevokedAt),
                    createdAt: Number(row.tokenCreatedAt),
                },
                grant: toGrant(row),
            }
        },
        async rotateRefreshToken(input) {
            return database.sql.transaction(async () => {
                const row = await readRefreshToken.get(input.presentedRefreshHash)
                if (row === null) return 'invalid' as const
                if (row.refreshRetiredAt !== null) {
                    // A retired token presented again means the chain leaked:
                    // revoke the family and the grant, whoever holds the new pair.
                    await revokeFamilyTokens.run(row.familyId, input.now)
                    await revokeGrantNow(row.grantId, input.now)
                    return 'reuse' as const
                }
                if (input.expectedClientId !== null && row.clientId !== input.expectedClientId) {
                    return 'invalid' as const
                }
                if (
                    row.tokenRevokedAt !== null ||
                    row.grantRevokedAt !== null ||
                    row.refreshExpiresAt === null ||
                    Number(row.refreshExpiresAt) <= input.now
                ) {
                    return 'invalid' as const
                }
                const retired = await retireRefreshToken.run(row.tokenId, input.now)
                if (retired.changes !== 1) return 'invalid' as const
                await insertToken.run(
                    input.newTokenId,
                    row.grantId,
                    row.familyId,
                    input.newAccessHash,
                    input.newRefreshHash,
                    input.accessExpiresAt,
                    input.refreshExpiresAt,
                    input.now
                )
                return 'rotated' as const
            }, 'immediate')
        },
        async getTokenGrantByAnyHash(hash) {
            const byAccess = await tokenGrantByAccessHash.get(hash)
            const row = byAccess ?? (await tokenGrantByRefreshHash.get(hash))
            return row === undefined || row === null ? null : row
        },
        async revokeTokenFamily(familyId, now) {
            await revokeFamilyTokens.run(familyId, now)
        },
        async countActiveGrants(userId, clientId) {
            const row = await countActiveGrantsStatement.get(userId, clientId)
            return row === null ? 0 : Number(row.grantCount)
        },
        async sweepExpired(sweepNow) {
            await database.sql.transaction(async () => {
                await sweepCodes.run(sweepNow)
                await sweepAuthorizationRequests.run(sweepNow)
                await sweepDeviceRequests.run(sweepNow)
                await sweepTokens.run(sweepNow, sweepNow - 2_592_000_000)
                await sweepClients.run(sweepNow - 2_592_000_000, sweepNow)
            }, 'immediate')
        },
        async createDeviceRequest(request) {
            await insertDeviceRequest.run(
                request.deviceCodeHash,
                request.userCodeHash,
                request.clientId,
                request.clientName,
                request.scope,
                request.resource,
                request.expiresAt,
                request.createdAt
            )
        },
        async getDeviceRequestByDeviceCodeHash(deviceCodeHash) {
            const row = await readDeviceByCode.get(deviceCodeHash)
            return row === null ? null : toDeviceRequest(row)
        },
        async getDeviceRequestByUserCodeHash(userCodeHash) {
            const row = await readDeviceByUserCode.get(userCodeHash)
            return row === null ? null : toDeviceRequest(row)
        },
        async approveDeviceRequest(input) {
            try {
                return await database.sql.transaction(async () => {
                    await insertGrant.run(...grantValues(input.grant))
                    const marked = await markDeviceApproved.run(
                        input.userCodeHash,
                        input.userId,
                        input.grant.id,
                        input.now
                    )
                    if (marked.changes !== 1) throw new Error('device request already decided')
                    return true
                }, 'immediate')
            } catch {
                return false
            }
        },
        async denyDeviceRequest(userCodeHash, userId, now) {
            const marked = await markDeviceDenied.run(userCodeHash, userId, now)
            return marked.changes === 1
        },
        async touchDevicePoll(deviceCodeHash, now) {
            await touchDevicePollRow.run(deviceCodeHash, now)
        },
        async consumeDeviceRequest(deviceCodeHash, now) {
            return database.sql.transaction(async () => {
                const marked = await markDeviceConsumed.run(deviceCodeHash, now)
                if (marked.changes !== 1) return null
                const row = await readDeviceByCode.get(deviceCodeHash)
                return row === null ? null : toDeviceRequest(row)
            }, 'immediate')
        },
    }
}

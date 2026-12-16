/**
 * D1 access for installation keys and replay nonces. Device tokens and
 * ciphertext never reach this module; they exist only for the lifetime of
 * one push request.
 */

export interface InstallationRow {
    readonly installationId: string
    readonly publicKey: string
    readonly createdAt: number
}

export async function getInstallation(
    db: D1Database,
    installationId: string
): Promise<InstallationRow | null> {
    const row = await db
        .prepare(
            'select installation_id as installationId, public_key as publicKey, created_at as createdAt from installations where installation_id = ?1'
        )
        .bind(installationId)
        .first<InstallationRow>()
    return row ?? null
}

/** Returns true when the row was inserted, false when the id already existed. */
export async function insertInstallation(
    db: D1Database,
    installationId: string,
    publicKey: string,
    createdAt: number
): Promise<boolean> {
    const result = await db
        .prepare(
            'insert into installations (installation_id, public_key, created_at) values (?1, ?2, ?3) on conflict(installation_id) do nothing'
        )
        .bind(installationId, publicKey, createdAt)
        .run()
    return result.meta.changes === 1
}

/** Returns true when the nonce was fresh and is now consumed. */
export async function consumeNonce(
    db: D1Database,
    installationId: string,
    nonce: string,
    createdAt: number
): Promise<boolean> {
    const result = await db
        .prepare(
            'insert into installation_nonces (installation_id, nonce, created_at) values (?1, ?2, ?3) on conflict(installation_id, nonce) do nothing'
        )
        .bind(installationId, nonce, createdAt)
        .run()
    return result.meta.changes === 1
}

/** Best-effort sweep so the nonce table cannot grow without bound. */
export async function deleteExpiredNonces(db: D1Database, cutoff: number): Promise<void> {
    await db.prepare('delete from installation_nonces where created_at < ?1').bind(cutoff).run()
}

export async function touchInstallation(
    db: D1Database,
    installationId: string,
    now: number
): Promise<void> {
    await db
        .prepare('update installations set last_seen_at = ?1 where installation_id = ?2')
        .bind(now, installationId)
        .run()
}

export async function replaceInstallationKey(
    db: D1Database,
    installationId: string,
    publicKey: string,
    now: number
): Promise<void> {
    await db
        .prepare(
            'update installations set public_key = ?1, last_seen_at = ?2 where installation_id = ?3'
        )
        .bind(publicKey, now, installationId)
        .run()
}

/**
 * Deletes installations unused since before the cutoff, with their nonces
 * and token bindings. Runs opportunistically on register and push.
 */
export async function pruneExpiredInstallations(db: D1Database, cutoff: number): Promise<void> {
    const stale = await db
        .prepare(
            'select installation_id as installationId from installations where coalesce(last_seen_at, created_at) < ?1'
        )
        .bind(cutoff)
        .all<{ installationId: string }>()
    for (const row of stale.results) {
        await db
            .prepare('delete from installation_nonces where installation_id = ?1')
            .bind(row.installationId)
            .run()
        await db
            .prepare('delete from device_bindings where installation_id = ?1')
            .bind(row.installationId)
            .run()
        await db
            .prepare('delete from installations where installation_id = ?1')
            .bind(row.installationId)
            .run()
    }
}

/**
 * Pins a device token hash to its first sending installation.
 * Returns 'bound' when this installation now owns (or already owned) the
 * token, 'conflict' when another installation owns it.
 */
export async function bindDeviceToken(
    db: D1Database,
    tokenHash: string,
    installationId: string,
    now: number
): Promise<'bound' | 'conflict'> {
    await db
        .prepare(
            'insert into device_bindings (token_hash, installation_id, created_at) values (?1, ?2, ?3) on conflict(token_hash) do nothing'
        )
        .bind(tokenHash, installationId, now)
        .run()
    const row = await db
        .prepare(
            'select installation_id as installationId from device_bindings where token_hash = ?1'
        )
        .bind(tokenHash)
        .first<{ installationId: string }>()
    return row !== null && row.installationId === installationId ? 'bound' : 'conflict'
}

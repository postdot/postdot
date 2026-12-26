import { readFileSync } from 'node:fs'

import {
    openQuiescedDatabase,
    resolveStoredSecretKey,
    rotateStoredSecrets,
    runMigrations,
    verifyStoredSecrets,
} from '@postdot/db'

import { decodeHexKey, type PostdotConfig } from './config'
import { providerStoredSecretGroups } from './providers/registry'

export function loadStoredSecretKeys(
    config: Pick<
        PostdotConfig['security'],
        'publisherEncryptionKey' | 'publisherEncryptionKeyId' | 'secretKeyringFile'
    >
) {
    const initialKeyId = config.publisherEncryptionKeyId.trim()
    const keys = new Map([[initialKeyId, decodeHexKey(config.publisherEncryptionKey)]])
    if (config.secretKeyringFile !== undefined) {
        try {
            const file: unknown = JSON.parse(readFileSync(config.secretKeyringFile, 'utf8'))
            if (file === null || typeof file !== 'object' || Array.isArray(file)) {
                throw new Error('Expected a key object')
            }
            for (const [id, hex] of Object.entries(file)) {
                if (
                    id.trim() === '' ||
                    id !== id.trim() ||
                    keys.has(id) ||
                    typeof hex !== 'string'
                ) {
                    throw new Error('Expected a unique key ID and hex value')
                }
                keys.set(id, decodeHexKey(hex))
            }
        } catch {
            // JSON parser errors can contain fragments of the secret file.
            throw new Error('Could not read a valid POSTDOT_SECRET_KEYRING_FILE')
        }
    }
    return { initialKeyId, keys, additionalGroups: providerStoredSecretGroups }
}

export async function runStoredSecretCommand(args: readonly string[], config: PostdotConfig) {
    const [command, toFlag, targetId, batchesFlag, batchesRaw] = args
    const verify = command === 'verify' && args.length === 1
    const rotate =
        command === 'rotate' &&
        toFlag === '--to' &&
        targetId !== undefined &&
        (args.length === 3 || (args.length === 5 && batchesFlag === '--max-batches'))
    const maxBatches = batchesRaw === undefined ? undefined : Number(batchesRaw)
    if (
        (!verify && !rotate) ||
        (maxBatches !== undefined && (!Number.isSafeInteger(maxBatches) || maxBatches < 1))
    ) {
        throw new Error('Use secret-keys verify or secret-keys rotate --to <key-id>')
    }
    const source = loadStoredSecretKeys(config.security)
    const opened = await openQuiescedDatabase(config.database, {
        mustExist: true,
        allowRecoveryHold: true,
    })
    try {
        await runMigrations(opened.database, config.database.migrationsDirectory)
        const report = rotate
            ? await rotateStoredSecrets(opened.database, source, targetId, {
                  maxBatches,
              })
            : await verifyStoredSecrets(
                  opened.database,
                  await resolveStoredSecretKey(opened.database, source),
                  source.additionalGroups
              )
        console.log(JSON.stringify(report))
        if (report.remaining > 0) process.exitCode = 1
    } finally {
        await opened.close()
    }
}

import { blueskyPublisherConnectionPolicy } from '../apps/api/src/providers/bluesky/connection-policy'
import { quoteProfile as blueskyProfile } from '../apps/api/src/providers/bluesky/quote'
import { mastodonPublisherConnectionPolicy } from '../apps/api/src/providers/mastodon/connection-policy'
import { quoteProfile as mastodonProfile } from '../apps/api/src/providers/mastodon/quote'
import {
    closeDatabase,
    createDatabase,
    createManualStore,
    createPublisherCredentialCipher,
    createPublisherCredentialStore,
    createPublisherStore,
} from '../packages/db/src/index'

/**
 * Connects an account of a fake network to a new channel, as the end of its authorization does.
 * Arguments: database, project, network, account, name, endpoint. Prints the channel.
 */
const [file, projectId, network, accountId, name, endpointUrl] = Bun.argv.slice(2)
if (Bun.env.NODE_ENV !== 'test' || !file || !projectId || !accountId || !name)
    throw new Error('A test database, a project and an account are expected')
const profile = network === 'bluesky' ? blueskyProfile : mastodonProfile
const database = createDatabase(file)
try {
    const actor = (await database.sql
        .statement<{ id: string; subjectId: string }, [string]>(
            `select id, subject_id as "subjectId" from actors
             where project_id = ?1 and kind = 'human' limit 1`
        )
        .get(projectId))!
    const channel = (await createManualStore(database).createChannel({
        projectId,
        subjectId: actor.subjectId,
        name,
        profile,
    }))!
    const credentials = createPublisherCredentialStore(database, {
        cipher: createPublisherCredentialCipher({
            keyId: Bun.env.POSTDOT_PUBLISHER_ENCRYPTION_KEY_ID ?? 'e2e-v1',
            key: new Uint8Array(
                Buffer.from(
                    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
                    'hex'
                )
            ),
        }),
    })
    const credential = await credentials.createPublisherCredential({
        projectId,
        connectedByActorId: actor.id,
        providerId: profile.id,
        externalAccountId: accountId,
        externalAccountName: 'ada',
        scopes: ['read', 'write'],
        accessToken: 'synthetic-token',
    })
    if (credential.kind !== 'created') throw new Error(credential.kind)
    const connection = await createPublisherStore(database, {
        credentialRevoker: credentials,
        connectionPolicies: {
            bluesky: blueskyPublisherConnectionPolicy,
            mastodon: mastodonPublisherConnectionPolicy,
        },
    }).createPublisherConnection({
        projectId,
        channelId: channel.id,
        subjectId: actor.subjectId,
        kind: profile.id,
        credentialId: credential.credential.id,
        ...(endpointUrl ? { endpointUrl } : {}),
        destination: { type: 'account', id: accountId, name: 'ada' },
    })
    if (connection.kind !== 'created') throw new Error(connection.kind)
    console.log(channel.id)
} finally {
    await closeDatabase(database)
}

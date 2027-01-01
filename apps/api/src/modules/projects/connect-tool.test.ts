/* cspell:disable */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import { createProjectSourceStore } from '@postdot/db'

import { readCause } from '../dots/life'
import { openDotWorld, type DotWorld, type Reply } from '../dots/life-fixture'

/** Connecting by talking: a card takes the key, and the bot goes on once it is connected. */

let world: DotWorld
let projectId: string
let dotId: string

const settle = () => world.server.life.settled()
const http = (method: string, path: string, body?: unknown) =>
    world.server.request(world.ada.cookie, method, path, body)
const open = (subject: string): Reply => ({ call: 'open_tools', args: { subject } })
const ask = (args: Record<string, unknown>): Reply => ({
    call: 'ask_connection',
    args: { project: 'Solar Icons', ...args },
})

async function say(message: string, ...steps: readonly Reply[]) {
    world.seen.length = 0
    world.mind = ({ results }) => steps[results.length] ?? 'Done.'
    await world.server.life.write(world.ada.id, dotId, message)
    await settle()
}
const cards = async () =>
    (await world.server.life.lines(world.ada.id, dotId)).lines
        .flatMap(line => (line.block === null ? [] : [JSON.parse(line.block)]))
        .filter(({ kind }) => kind === 'connect')
const turns = () => world.seen.map(({ turn }) => turn).join('\n')
const run = (statement: string, ...values: (string | number | Uint8Array)[]) =>
    world.database.sql.statement(statement).run(...values)

beforeEach(async () => {
    world = await openDotWorld({})
    const made = await http('POST', '/api/projects', { name: 'Solar Icons', timeZone: 'UTC' })
    projectId = made.body.project.id as string
    world.mind = () => 'Hello.'
    dotId = (
        await world.server.life.create(world.ada.id, {
            name: 'Jo',
            face: 'moss',
            projects: [projectId],
        })
    ).id
    await settle()
})
afterEach(async () => {
    await world.close()
})

describe('a private repository', () => {
    test('shows one card for it, and the bot goes on once the repository is read', async () => {
        await say(
            'Lis mon dépôt privé acme/studio.',
            open('sources'),
            ask({ what: 'GitHub', repository: 'https://github.com/acme/studio' })
        )
        expect(await cards()).toEqual([
            expect.objectContaining({ what: 'github', about: 'acme/studio', projectId }),
        ])

        // They connect it: what the routes of the card write, without GitHub.
        await run(
            `insert into project_services (id, project_id, service, connected_by, state, encryption_key_id)
             values ('held', ?1, 'github', ?2, 'active', 'k')`,
            projectId,
            world.ada.id
        )
        const sources = createProjectSourceStore(world.database)
        const source = await sources.create({
            projectId,
            id: 'repo',
            kind: 'repository',
            name: 'acme/studio',
            address: 'https://github.com/acme/studio',
            credentialId: 'held',
            createdByActorId: world.ada.id,
            now: world.clock + 1,
        })
        world.seen.length = 0
        await world.server.life.pass()
        await settle()
        expect(turns()).not.toContain('first reading')
        await run("update project_sources set state = 'ready' where id = ?1", source.id)
        world.mind = ({ results }) =>
            results.length === 0 ? { call: 'tell', args: { text: 'I have read it.' } } : 'Done.'
        await world.server.life.pass()
        await settle()
        expect(turns()).toContain('The first reading of source acme/studio')
        // What Studio and the phone say above the message: they know every reason they get.
        const told = (await world.server.life.lines(world.ada.id, dotId)).lines.at(-1)!
        expect(readCause(told.cause)).toEqual({ kind: 'source', what: 'acme/studio' })
        expect(readCause('{"kind":"something new","what":"x"}')).toBeNull()

        world.seen.length = 0
        await world.server.life.pass()
        await settle()
        expect(turns()).not.toContain('first reading')
    })
})

describe('an account that posts', () => {
    test('shows a card without a channel, then wakes the bot when it is connected', async () => {
        await say('Écris un post.', {
            call: 'propose_versions',
            args: {
                project: 'Solar Icons',
                subject: 'Plugins',
                news: 'Nouveaux plugins Webflow et Framer.',
                versions: [
                    'Les plugins sont là.',
                    'Webflow, et maintenant Framer.',
                    'Deux plugins de plus.',
                ].map((text, index) => ({ tells: '', name: `Version ${index}`, text })),
            },
        })
        const { versionsId } = (await world.server.life.lines(world.ada.id, dotId)).lines
            .flatMap(line => (line.block === null ? [] : [JSON.parse(line.block)]))
            .find(({ kind }) => kind === 'versions')
        await http('POST', `/api/projects/${projectId}/post-versions/${versionsId}/take`, {
            versions: [1],
        })
        await say('Connecte mon Telegram.', open('channels'), ask({ what: 'Telegram' }))
        const [card] = await cards()
        expect(card).toMatchObject({ what: 'telegram', projectId })
        expect(card.channelId).toBeUndefined()
        expect((await http('GET', `/api/projects/${projectId}/channels`)).body.channels).toEqual([])

        const channel = (
            await http('POST', `/api/projects/${projectId}/channels`, {
                name: 'Telegram',
                profile: 'telegram',
            })
        ).body.channel.id as string
        const workspace = `(select workspace_id from projects where id = ?1)`
        const actor = `(select id from actors where subject_id = ?2 and workspace_id = ${workspace} limit 1)`
        await run(
            `insert into publisher_credentials
             (id, workspace_id, provider_id, external_account_id, scopes, state, connected_by_actor_id,
              encryption_version, encryption_key_id, access_token_ciphertext, access_token_nonce,
              created_at, updated_at)
             values ('cred', ${workspace}, 'telegram', 'a', '[]', 'active', ${actor}, 1, 'k', ?3, ?4, ?5, ?5)`,
            projectId,
            world.ada.id,
            new Uint8Array(24),
            new Uint8Array(12),
            world.clock + 1
        )
        await run(
            `insert into publishers (id, workspace_id, channel_id, kind, created_at, updated_at)
             values ('pub', ${workspace}, ?2, 'telegram', ?3, ?3)`,
            projectId,
            channel,
            world.clock + 1
        )
        await run(
            `insert into publisher_connections
             (id, workspace_id, publisher_id, credential_id, connected_by_actor_id, created_at, updated_at)
             values ('conn', ${workspace}, 'pub', 'cred', ${actor}, ?3, ?3)`,
            projectId,
            world.ada.id,
            world.clock + 1
        )
        world.seen.length = 0
        await world.server.life.connectedChannels()
        await settle()
        expect(turns()).toContain('just connected their account to channel "Telegram"')
        // The post they took without a channel goes on it.
        expect(turns()).toContain(versionsId)

        await say('Connecte mon Telegram.', open('channels'), ask({ what: 'telegram' }))
        expect(world.seen.at(-1)!.results.at(-1)).toContain('already connected')
        expect(await cards()).toHaveLength(1)
        await say(
            'Ajoute un deuxième compte.',
            open('channels'),
            ask({ what: 'telegram', another: true })
        )
        expect(await cards()).toHaveLength(2)
    })

    test('a channel that waits for its account is the one on the card', async () => {
        const made = await http('POST', `/api/projects/${projectId}/channels`, {
            name: 'Le blog',
            profile: 'ghost',
        })
        await say('Connecte le blog.', open('channels'), ask({ what: 'ghost' }))
        expect((await cards())[0]).toMatchObject({
            what: 'ghost',
            channelId: made.body.channel.id,
        })
        await say('Connecte mon frigo.', open('channels'), ask({ what: 'frigo' }))
        expect(world.seen.at(-1)!.results.at(-1)).toContain('Say what to connect')
    })

    test('keeps the handle they said, and never a key', async () => {
        await say(
            'Connecte Mastodon, mastodon.social.',
            open('channels'),
            ask({ what: 'mastodon', account: 'https://mastodon.social' })
        )
        expect((await cards()).at(-1)).toMatchObject({ account: 'https://mastodon.social' })
        await say(
            'Connecte Telegram.',
            open('channels'),
            ask({ what: 'telegram', account: 'Bearer not-a-real-key-for-this-test' })
        )
        expect((await cards()).at(-1).account).toBeUndefined()
    })

    test('says when the installation cannot connect a network yet', async () => {
        await say('Connecte LinkedIn.', open('channels'), ask({ what: 'linkedin' }))
        expect(world.seen.at(-1)!.results.at(-1)).toContain('not set up on this installation')
        expect(await cards()).toEqual([])
    })
})

test('a Slack reading request cannot open a publishing account', async () => {
    await say('Read our Slack channel.', ask({ what: 'slack' }))
    expect(await cards()).toEqual([expect.objectContaining({ what: 'slack-read', projectId })])
    await say('Publish to Slack.', ask({ what: 'slackpost' }))
    expect(await cards()).toContainEqual(expect.objectContaining({ what: 'slack', projectId }))
})

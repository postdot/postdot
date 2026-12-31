import { afterEach, beforeEach, expect, test } from 'bun:test'

import { createDotStore, createProjectSourceStore } from '@postdot/db'

import { openDotWorld, type DotWorld, type Reply } from '../dots/life-fixture'

let world: DotWorld
let garden: { id: string }
let dotId: string

const turn = async (text: string, ...replies: Reply[]) => {
    let next = 0
    world.mind = () => replies[Math.min(next++, replies.length - 1)]!
    await world.server.life.write(world.ada.id, dotId, text)
    await world.server.life.settled()
}
const view = () => world.server.life.lines(world.ada.id, dotId, undefined, 100)
const waiting = async () => (await view()).cards.filter(card => card.state === 'waiting')
const projects = async () =>
    (
        (await world.server.request(world.ada.cookie, 'GET', '/api/projects')).body as {
            projects: { id: string; name: string }[]
        }
    ).projects

beforeEach(async () => {
    world = await openDotWorld()
    garden = await world.project('Rainfall')
    world.mind = () => 'Hello.'
    dotId = (
        await world.server.life.create(
            world.ada.id,
            { name: 'Jo', face: 'moss', projects: [garden.id] },
            {},
            'alone'
        )
    ).id
    await world.server.life.settled()
})
afterEach(() => world.close())

const propose = (name: string, sources: string[] = []): Reply => ({
    call: 'create_project',
    args: { project: 'Rainfall', name, sources },
})

test('a bot proposes a project, even when it acts alone, and works there once they accept', async () => {
    await turn(
        'I also run a pottery studio, pottery.example',
        propose('Pottery', ['pottery.example']),
        'A project of its own?'
    )
    const [card] = await waiting()
    expect(card).toMatchObject({ tool: 'create_project' })
    expect((await projects()).map(({ name }) => name)).toEqual(['Rainfall'])

    world.mind = () => '[seen]'
    await world.server.life.answerCard(world.ada.id, dotId, card!.id, { allow: true })
    await world.server.life.settled()
    const made = (await projects()).find(({ name }) => name === 'Pottery')!
    expect(made).toBeDefined()
    expect((await createProjectSourceStore(world.database).list(made.id))[0]?.address).toBe(
        'https://pottery.example/'
    )
    const dot = await createDotStore(world.database).read(dotId)
    expect([...dot!.projectIds].sort()).toEqual([garden.id, made.id].sort())
})

test('refused, nothing is made; two activities are two cards; a name already there is refused', async () => {
    await turn('Pottery and recipes too', propose('Pottery'), propose('Recipes'), 'Two projects?')
    const cards = await waiting()
    expect(cards).toHaveLength(2)
    world.mind = () => '[seen]'
    await world.server.life.answerCard(world.ada.id, dotId, cards[0]!.id, { allow: false })
    await world.server.life.settled()
    expect(await projects()).toHaveLength(1)

    await turn('Open Rainfall', propose('rainfall'), 'It is there.')
    expect(await waiting()).toHaveLength(1)
})

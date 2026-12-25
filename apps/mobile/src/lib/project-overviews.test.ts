import { describe, expect, it } from 'bun:test'

import type { Project } from '@postdot/client'

import {
    EVERY_CLIENT,
    NO_CLIENT,
    projectMenuGroups,
    projectsByWorkspace,
} from './project-overviews'

const project = (id: string, workspaceId: string, clientId: string | null = null) =>
    ({ id, name: id, workspaceId, clientId }) as unknown as Project
const projects = [
    project('a', 'w1', 'c1'),
    project('b', 'w2'),
    project('c', 'w1'),
    project('guest', 'elsewhere'),
]
const workspaces = [
    { id: 'w1', name: 'One' },
    { id: 'w2', name: 'Two' },
    { id: 'w3', name: 'Empty' },
]
const names = (clientId: string) =>
    projectsByWorkspace(projects, workspaces, clientId).map(({ place, projects: found }) => [
        place?.name ?? null,
        found.map(({ id }) => id).join(),
    ])

it('sorts projects under their workspace, and keeps those of a workspace one is a guest of', () => {
    expect(names(EVERY_CLIENT)).toEqual([
        ['One', 'a,c'],
        ['Two', 'b'],
        [null, 'guest'],
    ])
})

it('narrows to a client, or to the projects without one', () => {
    expect(names('c1')).toEqual([['One', 'a']])
    expect(names(NO_CLIENT)).toEqual([
        ['One', 'c'],
        ['Two', 'b'],
        [null, 'guest'],
    ])
})

describe('projectMenuGroups', () => {
    const project = (id: string, workspaceId: string, clientId: string | null = null) =>
        ({ id, name: id, workspaceId, clientId }) as unknown as Project
    const ids = (groups: ReturnType<typeof projectMenuGroups>) =>
        groups.map(({ title, projects }) => [title, projects.map(({ id }) => id)])

    it('is one plain list until something tells the projects apart', () => {
        const projects = [project('a', 'one'), project('b', 'one')]
        expect(ids(projectMenuGroups(projects, null, 'No client'))).toEqual([[null, ['a', 'b']]])
        const home = { workspaces: [{ id: 'one', name: 'One' }], clients: [] }
        expect(ids(projectMenuGroups(projects, home, 'No client'))).toEqual([[null, ['a', 'b']]])
    })

    it('names the clients of one workspace, and what belongs to none', () => {
        const home = {
            workspaces: [{ id: 'one', name: 'One' }],
            clients: [
                { id: 'pier', name: 'North Pier' },
                { id: 'empty', name: 'Nobody' },
            ],
        }
        const projects = [project('a', 'one'), project('b', 'one', 'pier')]
        expect(ids(projectMenuGroups(projects, home, 'No client'))).toEqual([
            ['North Pier', ['b']],
            ['No client', ['a']],
        ])
    })

    it('names the workspaces when there are several', () => {
        const home = {
            workspaces: [
                { id: 'one', name: 'One' },
                { id: 'two', name: 'Two' },
            ],
            clients: [],
        }
        expect(
            ids(projectMenuGroups([project('a', 'one'), project('b', 'two')], home, 'No client'))
        ).toEqual([
            ['One', ['a']],
            ['Two', ['b']],
        ])
    })
})

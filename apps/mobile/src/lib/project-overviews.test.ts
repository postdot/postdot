import { expect, it } from 'bun:test'

import type { Project } from '@postdot/client'

import { EVERY_CLIENT, NO_CLIENT, projectsByWorkspace } from './project-overviews'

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

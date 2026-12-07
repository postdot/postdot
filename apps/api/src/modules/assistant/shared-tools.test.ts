import { expect, it } from 'bun:test'

import {
    authorizeSharedTool,
    filterSharedToolResult,
    sharedExcludedToolNames,
    sharedToolAvailable,
    sharedToolSpecs,
    refusalText,
    type SharedToolScope,
} from './shared-tools'

const projects = [
    { id: 'project-a', name: 'Launch' },
    { id: 'project-b', name: 'Docs' },
    { id: 'project-c', name: 'Elsewhere' },
]

function scope(overrides: Partial<SharedToolScope> = {}): SharedToolScope {
    return {
        conversationId: 'conversation-1',
        scope: { kind: 'project', projectId: 'project-a' },
        projectIds: ['project-a'],
        channelId: null,
        projects,
        ...overrides,
    }
}

it('offers no browser, web, event or personal memory tool to a shared turn', () => {
    expect(sharedToolAvailable('browser_open')).toBe(false)
    expect(sharedToolAvailable('web_search')).toBe(false)
    expect(sharedToolAvailable('read_due_publication')).toBe(false)
    expect(sharedToolAvailable('publish_manual_publication')).toBe(false)
    for (const name of sharedExcludedToolNames) expect(sharedToolAvailable(name)).toBe(false)
    expect(sharedToolAvailable('create_draft')).toBe(true)
    expect(sharedToolSpecs().every(spec => !spec.name.startsWith('browser_'))).toBe(true)
})

it('refuses a project outside the conversation set, by id or by name', () => {
    expect(authorizeSharedTool('create_draft', { project: 'Elsewhere' }, scope())).toMatchObject({
        ok: false,
        reason: 'outside_scope',
    })
    expect(authorizeSharedTool('create_draft', { project: 'project-c' }, scope())).toMatchObject({
        ok: false,
        reason: 'outside_scope',
    })
    expect(authorizeSharedTool('create_draft', { project: 'Launch' }, scope())).toMatchObject({
        ok: true,
        projectId: 'project-a',
    })
})

it('requires an explicit project in a cross-project conversation', () => {
    const cross = scope({
        scope: { kind: 'cross_project', projectIds: ['project-a', 'project-b'] },
        projectIds: ['project-a', 'project-b'],
    })
    expect(authorizeSharedTool('create_draft', { title: 'Post' }, cross)).toMatchObject({
        ok: false,
        reason: 'missing_target',
    })
    expect(authorizeSharedTool('create_draft', { project: 'Docs' }, cross)).toMatchObject({
        ok: true,
        projectId: 'project-b',
    })
    expect(authorizeSharedTool('create_draft', { project: 'Elsewhere' }, cross)).toMatchObject({
        ok: false,
        reason: 'outside_scope',
    })
})

it('confines a channel conversation to its own channel and refuses a channel-wide change elsewhere', () => {
    const channel = scope({
        scope: { kind: 'channel', projectId: 'project-a', channelId: 'channel-a' },
        channelId: 'channel-a',
    })
    expect(
        authorizeSharedTool(
            'schedule_publications',
            { project: 'Launch', channels: ['channel-a'] },
            channel
        )
    ).toMatchObject({ ok: true })
    expect(
        authorizeSharedTool(
            'schedule_publications',
            { project: 'Launch', channels: ['channel-b'] },
            channel
        )
    ).toMatchObject({ ok: false, reason: 'other_channel' })

    // A project conversation is not confined to a channel, so a channel-wide write is refused.
    expect(
        authorizeSharedTool(
            'schedule_publications',
            { project: 'Launch', channels: ['channel-a'] },
            scope()
        )
    ).toMatchObject({ ok: false, reason: 'shared_source' })
})

it('pins the exact target so a different object cannot reuse an approval', () => {
    const first = authorizeSharedTool(
        'cancel_post',
        { project: 'Launch', post: 'post-1' },
        scope(),
        3
    )
    const second = authorizeSharedTool(
        'cancel_post',
        { project: 'Launch', post: 'post-2' },
        scope(),
        3
    )
    expect(first.ok && second.ok).toBe(true)
    if (!first.ok || !second.ok) return
    expect(first.targetKey).not.toBe(second.targetKey)
    expect(first.targetRevision).toBe(3)
})

it('drops a mixed result that names a project or channel outside the audience', () => {
    const channel = scope({
        scope: { kind: 'channel', projectId: 'project-a', channelId: 'channel-a' },
        channelId: 'channel-a',
    })
    const { value, dropped } = filterSharedToolResult(
        {
            publications: [
                { id: 'inside', projectId: 'project-a', channelId: 'channel-a' },
                { id: 'other-project', projectId: 'project-c', channelId: 'channel-a' },
                { id: 'other-channel', projectId: 'project-a', channelId: 'channel-b' },
            ],
        },
        channel
    )
    expect(dropped).toBe(2)
    expect(value.publications.map(entry => entry.id)).toEqual(['inside'])
})

it('stays outside the tool list but keeps its refusals in the shared voice', () => {
    expect(sharedToolSpecs().map(spec => spec.name)).toContain('list_projects')
    expect(sharedToolSpecs().find(spec => spec.name === 'list_projects') !== undefined).toBe(true)
    expect(refusalText('That project is not part of this conversation.')).toBe(
        'Not done: That project is not part of this conversation.'
    )
    expect(refusalText('Not done: already refused.')).toBe('Not done: already refused.')
})

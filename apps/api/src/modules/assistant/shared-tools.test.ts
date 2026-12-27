import { expect, it } from 'bun:test'

import type { SharedAssistantExcludedToolGroup } from '@postdot/core'

import {
    authorizeSharedTool,
    filterSharedToolResult,
    rememberProjectRuleToolName,
    sharedEffectConfined,
    sharedExcludedToolNames,
    sharedToolAvailable,
    sharedToolsOffered,
    sharedToolsOfSubject,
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
        editableProjects: ['project-a'],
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

    // One probe per group the shared core list excludes: a group added there fails this test
    // until it is enforced here, so the list cannot drift from what the module actually refuses.
    const probes: Record<SharedAssistantExcludedToolGroup, string> = {
        browser: 'browser_open',
        web: 'web_search',
    }
    for (const name of Object.values(probes)) expect(sharedToolAvailable(name)).toBe(false)

    // The notification inbox is addressed to one person, never to the shared audience.
    expect(sharedToolAvailable('list_notifications')).toBe(false)
    expect(sharedToolAvailable('mark_notifications_read')).toBe(false)

    // Personal memory stays personal; project memory at project level is offered.
    expect(sharedToolAvailable('remember')).toBe(false)
    expect(sharedToolAvailable('list_memories')).toBe(false)
    expect(sharedToolAvailable('propose_guideline')).toBe(false)
    expect(sharedToolAvailable(rememberProjectRuleToolName)).toBe(true)
    const offered = sharedToolSpecs().map(spec => spec.name)
    expect(offered).toContain(rememberProjectRuleToolName)
    expect(offered).toContain('list_publications')
    expect(offered).toContain('schedule_publications')
    expect(offered).toContain('attach_media')
    expect(offered.some(name => name.startsWith('browser_'))).toBe(false)
    expect(offered.some(name => name.startsWith('web_'))).toBe(false)
    expect(offered.some(name => name.startsWith('read_due_'))).toBe(false)
})

it('starts under the 64 tools some providers accept, and opens the others by subject', () => {
    const offered = (opened: readonly string[]) =>
        sharedToolsOffered(new Set(opened)).map(tool => tool.name)
    // Room for every subject a turn may open, one after the other.
    expect(offered([]).length).toBeLessThanOrEqual(42)
    expect(offered([])).toContain('open_tools')
    expect(offered([])).not.toContain('create_tag')
    expect(offered(sharedToolsOfSubject('tags'))).toContain('create_tag')
    // Clients belong to the workspace and the inbox to one person: neither can be opened here.
    expect(sharedToolsOfSubject('clients')).toEqual([])
    expect(sharedToolsOfSubject('notifications')).toEqual([])
    const opener = sharedToolsOffered(new Set()).find(tool => tool.name === 'open_tools')
    expect(JSON.stringify(opener)).not.toMatch(/clients|notifications/u)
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
        editableProjects: ['project-a', 'project-b'],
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

it('confines a channel conversation to its own channel and equips project conversations', () => {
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

    // A project conversation may name any channel of its project: every reader already reads
    // the project whole, so a confined draft discloses nothing new.
    expect(
        authorizeSharedTool(
            'create_draft',
            { project: 'Launch', channels: ['channel-a', 'channel-b'] },
            scope()
        )
    ).toMatchObject({ ok: true, projectId: 'project-a' })

    // A cross-project conversation may draft in any editable project of its set.
    const cross = scope({
        scope: { kind: 'cross_project', projectIds: ['project-a', 'project-b'] },
        projectIds: ['project-a', 'project-b'],
        editableProjects: ['project-a', 'project-b'],
    })
    expect(
        authorizeSharedTool('create_draft', { project: 'Docs', channels: ['channel-b'] }, cross)
    ).toMatchObject({ ok: true, projectId: 'project-b' })
    expect(
        authorizeSharedTool(
            'create_draft',
            { project: 'Elsewhere', channels: ['channel-b'] },
            cross
        )
    ).toMatchObject({ ok: false, reason: 'outside_scope' })
})

it('authorizes a project rule only inside the editable set, and confines approval snapshots', () => {
    const cross = scope({
        scope: { kind: 'cross_project', projectIds: ['project-a', 'project-b'] },
        projectIds: ['project-a', 'project-b'],
        editableProjects: ['project-a'],
    })
    expect(
        authorizeSharedTool(
            rememberProjectRuleToolName,
            { project: 'Launch', topic: 'tone', statement: 'Be formal.', basisMessageId: 'm1' },
            cross
        )
    ).toMatchObject({ ok: true, projectId: 'project-a' })
    // A project the author only reads is refused before the rule is even grounded.
    expect(
        authorizeSharedTool(
            rememberProjectRuleToolName,
            { project: 'Docs', topic: 'tone', statement: 'Be formal.', basisMessageId: 'm1' },
            cross
        )
    ).toMatchObject({ ok: false, reason: 'read_only' })
    expect(
        authorizeSharedTool(
            rememberProjectRuleToolName,
            { project: 'Elsewhere', topic: 'tone', statement: 'Be formal.', basisMessageId: 'm1' },
            cross
        )
    ).toMatchObject({ ok: false, reason: 'outside_scope' })

    const target = (channelId: string) => ({
        id: 'pub-1',
        title: 'Post',
        channelId,
        channelName: 'Channel',
        state: 'draft',
        scheduledAt: null,
    })
    const channel = scope({
        scope: { kind: 'channel', projectId: 'project-a', channelId: 'channel-a' },
        channelId: 'channel-a',
    })
    expect(sharedEffectConfined({ targets: [target('channel-a')] }, channel)).toBe(true)
    expect(sharedEffectConfined({ targets: [target('channel-b')] }, channel)).toBe(false)
    expect(
        sharedEffectConfined(
            { targets: [], channels: [{ id: 'channel-b', name: 'Other' }] },
            channel
        )
    ).toBe(false)
    // Project scope is not confined to a channel.
    expect(sharedEffectConfined({ targets: [target('channel-b')] }, scope())).toBe(true)
})

it('pins the exact target so a different object cannot reuse an approval', () => {
    const first = authorizeSharedTool('cancel_post', { project: 'Launch', post: 'post-1' }, scope())
    const second = authorizeSharedTool(
        'cancel_post',
        { project: 'Launch', post: 'post-2' },
        scope()
    )
    expect(first.ok && second.ok).toBe(true)
    if (!first.ok || !second.ok) return
    expect(first.targetKey).not.toBe(second.targetKey)
})

it('drops a mixed result that names a project or channel outside the audience', () => {
    const channel = scope({
        scope: { kind: 'channel', projectId: 'project-a', channelId: 'channel-a' },
        channelId: 'channel-a',
    })
    const checked = filterSharedToolResult(
        {
            publications: [
                { id: 'inside', projectId: 'project-a', channelId: 'channel-a' },
                { id: 'other-project', projectId: 'project-c', channelId: 'channel-a' },
                { id: 'other-channel', projectId: 'project-a', channelId: 'channel-b' },
            ],
        },
        channel
    )
    expect(checked).toMatchObject({ kind: 'shown', dropped: 2 })
    if (checked.kind !== 'shown') return
    const value = checked.value as { publications: { id: string }[] }
    expect(value.publications.map(entry => entry.id)).toEqual(['inside'])
})

it('withholds a result that is itself foreign or carries no structure to check', () => {
    // The single object a result may be is tested too: it is the root, and no parent names it.
    expect(
        filterSharedToolResult(
            { id: 'post-9', projectId: 'project-c', channelId: 'channel-c' },
            scope()
        )
    ).toEqual({ kind: 'withheld', reason: 'foreign_root', dropped: 1 })

    // Plain text names no project and no channel, so nothing proves it belongs to this audience.
    expect(filterSharedToolResult('post-9 belongs to Elsewhere', scope())).toEqual({
        kind: 'withheld',
        reason: 'unstructured',
        dropped: 0,
    })
    expect(filterSharedToolResult(undefined, scope())).toEqual({
        kind: 'withheld',
        reason: 'unstructured',
        dropped: 0,
    })

    // A root array is a structure: its entries are checked one by one.
    expect(
        filterSharedToolResult(
            [
                { id: 'inside', projectId: 'project-a' },
                { id: 'other', projectId: 'project-c' },
            ],
            scope()
        )
    ).toMatchObject({ kind: 'shown', dropped: 1 })
})

it('refuses an effect in a project its author only reads', () => {
    const cross = scope({
        scope: { kind: 'cross_project', projectIds: ['project-a', 'project-b'] },
        projectIds: ['project-a', 'project-b'],
        editableProjects: ['project-a'],
    })
    // Editing one project of the conversation and reading the other is ordinary, so the effect
    // follows the author's role in the project it lands in.
    expect(
        authorizeSharedTool('cancel_post', { project: 'Launch', post: 'post-1' }, cross)
    ).toMatchObject({ ok: true, projectId: 'project-a' })
    expect(
        authorizeSharedTool('cancel_post', { project: 'Docs', post: 'post-2' }, cross)
    ).toMatchObject({ ok: false, reason: 'read_only' })

    // Reading the project the author only reads stays available.
    expect(authorizeSharedTool('list_publications', { project: 'Docs' }, cross)).toMatchObject({
        ok: true,
        projectId: 'project-b',
    })
})

it('stays outside the tool list but keeps its refusals in the shared voice', () => {
    expect(sharedToolSpecs().map(spec => spec.name)).toContain('list_projects')
    expect(sharedToolSpecs().find(spec => spec.name === 'list_projects') !== undefined).toBe(true)
    expect(refusalText('That project is not part of this conversation.')).toBe(
        'Not done: That project is not part of this conversation.'
    )
    expect(refusalText('Not done: already refused.')).toBe('Not done: already refused.')
})

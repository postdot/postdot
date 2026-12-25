import { expect, it } from 'bun:test'

import { consequences, isAnswered, noAnswers } from './lifecycle'

const busy = {
    kind: 'project' as const,
    name: 'Field Notes',
    pending: 3,
    uncertain: 1,
    publications: { scheduled: 2, ready: 1, draft: 9 },
    counts: { channels: 4, media_assets: 0 },
}

it('says scheduled posts are cancelled only once that was agreed to', () => {
    const three = { count: 3, total: 3 }
    expect(consequences(busy, 'archive', false)[0]).toEqual(['lifecycle_scheduled_pending', three])
    expect(consequences(busy, 'archive', true)[0]).toEqual(['lifecycle_scheduled_cancelled', three])
    expect(
        consequences(
            { kind: 'project', publications: { draft: 9 }, counts: {} },
            'delete',
            false
        ).map(([key]) => key)
    ).toEqual([
        'lifecycle_no_scheduled',
        'lifecycle_project_channels_removed',
        'lifecycle_posts_deleted',
    ])
})

it('deletes only with the exact name and every box checked', () => {
    const agreed = { ...noAnswers, cancelPending: true }
    expect(isAnswered(busy, 'archive', noAnswers)).toBe(false)
    expect(isAnswered(busy, 'archive', agreed)).toBe(true)
    const named = { ...agreed, confirmName: 'Field Notes' }
    expect(isAnswered(busy, 'delete', named)).toBe(false)
    expect(isAnswered(busy, 'delete', { ...named, acknowledgeUncertain: true })).toBe(true)
    expect(
        isAnswered(busy, 'delete', {
            ...named,
            acknowledgeUncertain: true,
            confirmName: 'field notes',
        })
    ).toBe(false)
})

it('says a workspace stops or loses its channels everywhere, and asks who takes its place', () => {
    const workspace = { ...busy, kind: 'workspace' as const, pending: 0, isDefault: true }
    expect(consequences(workspace, 'archive', false)[1]![0]).toBe(
        'lifecycle_workspace_channels_stopped'
    )
    expect(consequences(workspace, 'delete', false)[1]![0]).toBe(
        'lifecycle_workspace_channels_deleted'
    )
    expect(isAnswered(workspace, 'archive', noAnswers)).toBe(false)
    expect(
        isAnswered(workspace, 'archive', { ...noAnswers, replacementWorkspaceId: 'other' })
    ).toBe(true)
})

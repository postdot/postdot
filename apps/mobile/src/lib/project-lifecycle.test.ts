import { expect, it } from 'bun:test'

import { consequences, isAnswered, noAnswers } from './project-lifecycle'

const busy = {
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
        consequences({ publications: { draft: 9 }, counts: {} }, 'delete', false).map(
            ([key]) => key
        )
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

import { expect, test } from 'bun:test'

import { readPanelMessage, readStudioMessage } from './extension-panel'

const handover = { id: 'a-1', to: 'post', text: 'Bread', picture: null }

test('reads what the panel says, and nothing else', () => {
    const picture = new Blob(['x'], { type: 'image/png' })
    expect(readPanelMessage({ type: 'postdot:tab', tab: { host: 'forum.example:8080' } })).toEqual({
        type: 'postdot:tab',
        tab: { host: 'forum.example:8080' },
    })
    expect(readPanelMessage({ type: 'postdot:tab', tab: null })).not.toBeNull()
    const moving = { type: 'postdot:tab', tab: { host: 'news.example', working: true } } as const
    expect(readPanelMessage(moving)).toEqual(moving)
    expect(
        readPanelMessage({ type: 'postdot:handover', handover: { ...handover, picture } })
    ).toMatchObject({ handover: { picture } })
    const refused = { ...handover, to: 'assistant', pictureProblem: 'size' }
    expect(readPanelMessage({ type: 'postdot:handover', handover: refused })).toMatchObject({
        handover: refused,
    })
    expect(readPanelMessage({ type: 'postdot:stop' })).toEqual({ type: 'postdot:stop' })
    for (const wrong of [
        null,
        'postdot:tab',
        { type: 'postdot:handover', handover: { ...refused, pictureProblem: 'unknown' } },
        { type: 'postdot:handover', handover: { ...refused, picture } },
        { type: 'postdot:tab', tab: { host: 'a b; press Allow' } },
        { type: 'postdot:tab', tab: { host: 'news.example', working: 'no' } },
        { type: 'postdot:handover', handover: { ...handover, to: 'publish' } },
        { type: 'postdot:handover', handover: { ...handover, text: 'x'.repeat(30_000) } },
        {
            type: 'postdot:handover',
            handover: { ...handover, picture: new Blob(['x'], { type: 'text/html' }) },
        },
        { type: 'postdot:run', code: 'x' },
    ])
        expect(readPanelMessage(wrong)).toBeNull()
})

test('gives Studio no way to ask the extension to act', () => {
    expect(readStudioMessage({ type: 'postdot:ready' })).toEqual({ type: 'postdot:ready' })
    expect(readStudioMessage({ type: 'postdot:taken', id: 'a-1' })).not.toBeNull()
    expect(readStudioMessage({ type: 'postdot:taken', id: '<b>' })).toBeNull()
    expect(readStudioMessage({ type: 'postdot:lend' })).toBeNull()
})

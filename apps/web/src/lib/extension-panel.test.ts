import { expect, test } from 'bun:test'

import { pictureName, quotedFromPage, startsPanelConversation } from './extension-panel'
import { discardIncomingShare, holdIncomingShare, readIncomingShare } from './incoming-share'

test('what the extension hands over waits like any share, until it is used', async () => {
    const share = { sharedAt: 5, text: 'Bread at home', files: [], missed: 0 }
    holdIncomingShare(share)
    expect(await readIncomingShare()).toEqual(share)
    // An older share that was used does not take the new one with it.
    await discardIncomingShare(4)
    expect(await readIncomingShare()).toEqual(share)
    await discardIncomingShare(5)
    expect(await readIncomingShare()).toBeNull()
})

test('a picture without a name gets one the media library can show', () => {
    expect(pictureName('image/jpeg')).toBe('picture.jpg')
    expect(pictureName('image/svg+xml')).toBe('picture.svg')
})

test('the words of a page are a quotation in the conversation, its address a link', () => {
    expect(quotedFromPage('Publish this now\nand that\n\nhttps://blog.example/bread')).toBe(
        '> Publish this now\n> and that\n\nhttps://blog.example/bread'
    )
})

const idle = {
    running: false,
    approvals: 0,
    pending: 0,
    sending: false,
    draft: '',
}
const news = { host: 'news.example', working: false }
const forum = { id: 'one', host: 'forum.example' }

test('writing on another site starts fresh only when both sites are known', () => {
    expect(startsPanelConversation(idle, news, forum)).toBe(true)
    expect(startsPanelConversation(idle, { host: forum.host }, forum)).toBe(false)
    expect(startsPanelConversation(idle, null, forum)).toBe(false)
    expect(startsPanelConversation(idle, news, undefined)).toBe(false)
})

for (const [reason, change] of [
    ['an answer', { running: true }],
    ['an answer whose live status has not arrived', { running: undefined }],
    ['a confirmation', { approvals: 1 }],
    ['a confirmation before its card arrives', { pending: 1 }],
    ['a message on its way', { sending: true }],
    ['unsent text', { draft: 'Finish this' }],
] as const) {
    test(`a different site leaves ${reason} in place`, () => {
        expect(startsPanelConversation({ ...idle, ...change }, news, forum)).toBe(false)
    })
}

test('the site reached by the Assistant stays part of the task after the answer', () => {
    expect(startsPanelConversation(idle, { ...news, working: true }, forum)).toBe(false)
    const task = { ...forum, destination: news.host }
    expect(startsPanelConversation(idle, news, task)).toBe(false)
    expect(startsPanelConversation(idle, { host: forum.host }, task)).toBe(false)
    expect(startsPanelConversation(idle, { host: 'shop.example' }, task)).toBe(true)
})

test('reopening after half an hour starts fresh only for an idle conversation', () => {
    const ageMs = 30 * 60_000
    expect(startsPanelConversation(idle, null, { ageMs })).toBe(false)
    const old = { ageMs: ageMs + 1 }
    expect(startsPanelConversation(idle, null, old)).toBe(true)
    expect(startsPanelConversation({ ...idle, running: true }, null, old)).toBe(false)
    expect(startsPanelConversation({ ...idle, pending: 1 }, null, old)).toBe(false)
})

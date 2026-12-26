import { expect, test } from 'bun:test'

import { createManualChannelProfile } from '@postdot/core'
import { refusesScripts } from '@postdot/core/assistant-browser'

import { contentOf } from './api'
import { projectForWindow, withPublishedPage, type Handoff } from './handoff'
import { networkOf, networks } from './networks'

const content = (text: string, title = '', pictures = 0) => ({
    title,
    titled: title !== '',
    messages: [
        {
            text,
            media: Array.from({ length: pictures }, () => ({ assetId: 'a', description: '' })),
        },
    ],
})

function opened(address: string) {
    const url = new URL(address)
    return { page: url.origin + url.pathname, fields: Object.fromEntries(url.searchParams) }
}

test('opens the composer of X with the exact text', () => {
    const text = 'Bread & salt: 100% flour #baking\n\nخبز 🍞 a+b'
    const composer = networks.x.composer(content(text))
    expect(composer.filled).toBe(true)
    expect(opened(composer.address)).toEqual({
        page: 'https://x.com/intent/tweet',
        fields: { text },
    })
})

test('leaves a text too long for an address to the clipboard', () => {
    expect(networks.x.composer(content('é'.repeat(5_000)))).toEqual({
        address: 'https://x.com/intent/tweet',
        filled: false,
    })
})

test('opens daily.dev as a post, or as a shared link', () => {
    const fields = (...args: Parameters<typeof content>) =>
        opened(networks.daily.composer(content(...args)).address).fields
    expect(fields('How it rises', 'Bread')).toEqual({ title: 'Bread', body: 'How it rises' })
    expect(fields('Worth reading\n\nhttps://blog.example/a?b=c')).toEqual({
        link: 'https://blog.example/a?b=c',
        body: 'Worth reading',
    })
    // A shared link shows no picture and no title of its own.
    expect(fields('Look\nhttps://blog.example/a', '', 1)).toEqual({
        body: 'Look\nhttps://blog.example/a',
    })
    // daily.dev would cut it.
    const long = 'word '.repeat(60).trim()
    expect(fields('End', long)).toEqual({ body: `${long}\n\nEnd` })
})

test('knows the network of a channel', () => {
    expect(networkOf({ name: 'Our account', contractId: 'x' })).toBe('x')
    expect(networkOf({ name: 'X', contractId: 'linkedin' })).toBeNull()
    expect(networkOf({ name: 'daily.dev squad' })).toBe('daily')
    expect(networkOf({ name: 'Twitter' })).toBe('x')
    expect(networkOf({ name: 'Mix of news' })).toBeNull()
})

test('keeps the address of a post of the network, and nothing else', () => {
    const handoff: Handoff = {
        projectId: 'p',
        publicationId: 'q',
        network: 'x',
        started: true,
        address: '',
        elsewhere: false,
    }
    const press = (address: string | undefined, network: Handoff['network'] = 'x') =>
        withPublishedPage({ ...handoff, network }, address)
    expect(press('https://x.com/ada/status/12/photo/1?s=20')).toMatchObject({
        address: 'https://x.com/ada/status/12',
        elsewhere: false,
    })
    expect(press('https://app.daily.dev/posts/bread-a1?utm=x', 'daily').address).toBe(
        'https://app.daily.dev/posts/bread-a1'
    )
    expect(press('https://app.daily.dev/posts/caf%C3%A9-a1?utm=x', 'daily').address).toBe(
        'https://app.daily.dev/posts/caf%C3%A9-a1'
    )
    expect(press('https://app.daily.dev/posts/خبز-a1', 'daily')).toMatchObject({
        address: 'https://app.daily.dev/posts/%D8%AE%D8%A8%D8%B2-a1',
        elsewhere: false,
    })
    for (const other of [
        'https://x.com/home',
        'https://x.com.evil.example/ada/status/12',
        'https://evil.example/x.com/ada/status/12',
        'chrome://extensions',
        undefined,
    ])
        expect(press(other)).toMatchObject({ address: '', elsewhere: true })
    expect(press('https://forum.example/t/1', null).address).toBe('https://forum.example/t/1')
})

test('runs nothing in the pages of X and LinkedIn', () => {
    for (const address of [
        'https://x.com/a',
        'https://mobile.twitter.com/',
        'https://fr.linkedin.com/in/a',
    ])
        expect(refusesScripts(address)).toBe(true)
    for (const address of ['https://netflix.com/', 'https://x.com.example/', undefined])
        expect(refusesScripts(address)).toBe(false)
})

test('tells a title of the post from its name in Postdot', () => {
    expect(
        contentOf(createManualChannelProfile(), {
            postTitle: 'Internal name',
            targetContent: { body: 'One', media: [] },
        })
    ).toMatchObject({ title: 'Internal name', titled: false })
})

test('reads a thread in its order, each message with its own pictures', () => {
    const { title, titled, messages } = contentOf(createManualChannelProfile(), {
        postTitle: 'Internal name',
        targetContent: {
            headline: 'Bread',
            body: 'One',
            media: [{ assetId: 'first', accessibilityText: 'A loaf' }],
            thread: [{ text: 'Two', media: [{ assetId: 'second' }] }, { text: 'Three' }],
        },
    })
    expect({ title, titled }).toEqual({ title: 'Bread', titled: true })
    expect(messages).toEqual([
        { text: 'One', media: [{ assetId: 'first', description: 'A loaf' }] },
        { text: 'Two', media: [{ assetId: 'second', description: '' }] },
        { text: 'Three', media: [] },
    ])
})

test('an active handoff keeps its own project even when another window switched', () => {
    const projects = [{ id: 'p1' }, { id: 'p2' }]
    expect(projectForWindow(projects, 'p2', { projectId: 'p1' })).toBe('p1')
    expect(projectForWindow(projects, 'p2', { projectId: 'gone' })).toBe('p2')
    expect(projectForWindow(projects, 'gone', null)).toBe('p1')
    expect(projectForWindow([], 'p1', null)).toBe('')
})

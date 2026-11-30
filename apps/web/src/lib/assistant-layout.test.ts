import { describe, expect, test } from 'bun:test'

import {
    clampConversationPane,
    clampPaneWidth,
    defaultPanePreferences,
    readPanePreferences,
    savePanePreferences,
    linkStudioPaths,
    studioAnswerLink,
} from './assistant-layout'

describe('assistant pane preferences', () => {
    test('clamps the page width and reserves space for the conversation', () => {
        expect(clampPaneWidth(0, 1000)).toBe(280)
        expect(clampPaneWidth(500, 1000)).toBe(500)
        expect(clampPaneWidth(1000, 1000)).toBe(720)
        expect(clampPaneWidth(1000, 450)).toBe(225)
    })

    test('keeps the conversation beside a page resizable while the page keeps 30 rem', () => {
        expect(clampConversationPane(416, 1040)).toBe(416)
        expect(clampConversationPane(100, 1040)).toBe(320)
        expect(clampConversationPane(900, 1040)).toBe(560)
        expect(clampConversationPane(900, 1400)).toBe(640)
        expect(clampConversationPane(416, 700)).toBe(320)
    })

    test('keeps page width and side per person and tolerates unavailable storage', () => {
        const values = new Map<string, string>()
        const storage = () => ({
            getItem: (key: string) => values.get(key) ?? null,
            setItem: (key: string, value: string) => values.set(key, value),
        })
        const denied = () => {
            throw new Error('Storage unavailable')
        }
        const settings = { fraction: 0.6, side: 'left' } as const
        savePanePreferences('author', settings, storage)
        expect(readPanePreferences('author', storage)).toEqual(settings)
        expect(readPanePreferences('other', storage)).toEqual(defaultPanePreferences)
        expect(readPanePreferences('author', denied)).toEqual(defaultPanePreferences)
        expect(() => savePanePreferences('author', settings, denied)).not.toThrow()
        const resized = { fraction: 0.5, side: 'right', paneWidth: 480 } as const
        savePanePreferences('author', resized, storage)
        expect(readPanePreferences('author', storage)).toEqual(resized)
        values.set('postdot:assistant-pane:author', '{"fraction":2,"side":"right"}')
        expect(readPanePreferences('author', storage)).toEqual(defaultPanePreferences)
    })
})

test('only Studio paths can open beside the answer', () => {
    const origin = 'https://postdot.example.test'
    const path = '/dashboard/projects/editorial/queue?state=draft#posts'
    expect(studioAnswerLink(path, origin)).toBe(path)
    expect(studioAnswerLink(origin + path, origin)).toBe(path)
    for (const href of [
        'javascript:alert(1)',
        'data:text/html,bad',
        '//elsewhere.example.test/dashboard',
        '///elsewhere.example.test/dashboard',
        '/\\elsewhere.example.test/dashboard',
        '//postdot.example.test/dashboard',
        '/dashboard-other',
        '/dashboard/../api',
        '/api/settings',
        'https://elsewhere.example.test/dashboard',
        'https://elsewhere.example.test/dashboard/projects/p1/publications/n1',
        'https://user@postdot.example.test/dashboard',
        undefined,
    ]) {
        expect(studioAnswerLink(href, origin)).toBeNull()
    }
})

test('bare Studio paths in an answer become links, other text stays as written', () => {
    const path = '/dashboard/projects/p1/publications/n1'
    expect(linkStudioPaths(`Open it in Studio at: ${path}.`)).toBe(
        `Open it in Studio at: [](${path}).`
    )
    expect(linkStudioPaths(`See ${path}\nor the queue.`)).toBe(`See [](${path})\nor the queue.`)
    for (const text of [
        `[Ideas](${path})`,
        `\`${path}\``,
        'Use /dashboard/settings',
        'a/dashboard/projects/x',
    ]) {
        expect(linkStudioPaths(text)).toBe(text)
    }
})

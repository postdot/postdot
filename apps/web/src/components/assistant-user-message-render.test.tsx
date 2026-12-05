import { expect, test } from 'bun:test'

import type { JSONContent } from '@tiptap/core'
import { renderToStaticMarkup } from 'react-dom/server'

import { parseAssistantComposerDoc } from '@/lib/assistant-composer-doc'

import { renderUserNode } from './assistant-user-message-render'

function render(text: string): string {
    const reference = (node: JSONContent, key: string) => (
        <span key={key} data-chip={node.type}>
            {String(node.attrs?.title ?? '')}
        </span>
    )
    const doc = parseAssistantComposerDoc(text)
    return renderToStaticMarkup(
        <div>{(doc.content ?? []).map((node, i) => renderUserNode(node, `n-${i}`, reference))}</div>
    )
}

test('renders the light Markdown the composer showed instead of raw markers', () => {
    const html = render('## Plan\nKeep it **short** and *warm*\n- one\n- two')
    expect(html).toContain('role="heading"')
    expect(html).toContain('<strong>short</strong>')
    expect(html).toContain('<em>warm</em>')
    expect(html).toContain('<ul')
    expect(html).not.toContain('**')
})

test('keeps hashtags, arithmetic and raw HTML as text', () => {
    const html = render('#launch 2 * 3 * 4 <img src=x onerror=alert(1)>')
    expect(html).not.toContain('role="heading"')
    expect(html).toContain('#launch 2 * 3 * 4')
    expect(html).toContain('&lt;img')
    expect(html).not.toContain('<img')
})

test('keeps reference chips in place between formatted text', () => {
    const html = render('Rewrite **@[Spring](post:p1:x1)** please')
    expect(html).toContain('data-chip="assistantMention"')
    expect(html).toContain('Spring')
    expect(html).toContain('please')
})

test('links only explicit web addresses and shows their host', () => {
    const html = render('See [the guide](https://docs.example.com/a) and [x](javascript:alert(1))')
    expect(html).toContain('href="https://docs.example.com/a"')
    expect(html).toContain('docs.example.com</bdi>')
    expect(html).not.toContain('href="javascript:')
})

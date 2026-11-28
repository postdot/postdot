import { expect, test } from 'bun:test'

import { renderToStaticMarkup } from 'react-dom/server'

import { AssistantChoices } from './assistant-choices'

test('renders named native reply buttons with text escaped', () => {
    const html = renderToStaticMarkup(
        <AssistantChoices
            block={{ kind: 'choices', question: 'Which channel?', options: ['<script>', 'Blog'] }}
            onChoose={() => {}}
            disabled={false}
        />
    )
    expect(html).toContain('role="group" aria-labelledby=')
    expect(html).toContain('Which channel?')
    expect(html.match(/type="button"/g)).toHaveLength(2)
    expect(html).toContain('&lt;script&gt;')
    expect(html).not.toContain('<script>')
})

test('marks the recorded choice and makes both options read-only', () => {
    const html = renderToStaticMarkup(
        <AssistantChoices
            block={{ kind: 'choices', question: 'Which channel?', options: ['Newsletter', 'Blog'] }}
            choice="Blog"
            onChoose={() => {}}
            disabled={false}
        />
    )
    expect(html.match(/ disabled=""/g)).toHaveLength(2)
    expect(html).toMatch(/aria-pressed="true"[^>]*>Blog<\/button>/)
})

import { expect, test } from 'bun:test'

import { renderToStaticMarkup } from 'react-dom/server'
import Markdown from 'react-markdown'

import { AssistantMarkdownLink } from './assistant-markdown-link'

function render(text: string) {
    return renderToStaticMarkup(
        <Markdown
            components={{
                a: ({ href, children }) => (
                    <AssistantMarkdownLink
                        href={href}
                        origin="https://studio.example"
                        onOpenStudio={() => {}}
                        openLabel="Open beside">
                        {children}
                    </AssistantMarkdownLink>
                ),
            }}>
            {text}
        </Markdown>
    )
}

test('renders a Studio path as an open-beside button', () => {
    const html = render('[Queue](/dashboard/projects/p1/queue)')
    expect(html).toContain('Queue <button')
    expect(html).toContain('Open beside</button>')
    expect(html).not.toContain('target=')
})

test('shows the real external host even when the path resembles a Studio page', () => {
    const html = render(
        '[Studio queue](https://elsewhere.example:8443/dashboard/projects/p1/queue)'
    )
    expect(html).toContain('href="https://elsewhere.example:8443/dashboard/projects/p1/queue"')
    expect(html).toContain('rel="noopener noreferrer"')
    expect(html).toContain('target="_blank"')
    expect(html).toContain('<bdi dir="ltr">elsewhere.example:8443</bdi>')
    expect(html).not.toContain('<button')
})

test('renders unsafe schemes as text', () => {
    expect(render('[One](javascript:alert%281%29) [Two](data:text/html,test)')).toBe(
        '<p><span>One</span> <span>Two</span></p>'
    )
})

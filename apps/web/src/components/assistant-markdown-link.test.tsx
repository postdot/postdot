import { expect, test } from 'bun:test'

import { renderToStaticMarkup } from 'react-dom/server'
import Markdown from 'react-markdown'

import { AssistantMarkdownLink, assistantMarkdownOptions } from './assistant-markdown-link'

function render(text: string) {
    return renderToStaticMarkup(
        <Markdown
            {...assistantMarkdownOptions}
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

test('renders protocol-relative links as text instead of external links', () => {
    for (const href of ['//evil.example/x', '///evil.example/x', '/\\evil.example/x']) {
        const html = render(`[Click](${href})`)
        expect(html).toBe('<p><span>Click</span></p>')
    }
})

test('renders mixed-case script schemes as text', () => {
    expect(render('[One](JaVaScRiPt:alert%281%29) [Two](VBScript:alert)')).toBe(
        '<p><span>One</span> <span>Two</span></p>'
    )
})

test('renders URLs carrying credentials as text', () => {
    expect(render('[Login](https://user:pass@evil.example/)')).toBe('<p><span>Login</span></p>')
    expect(render('[Login](https://studio.example@evil.example/)')).toBe(
        '<p><span>Login</span></p>'
    )
})

test('renders same-origin pages outside the dashboard as text', () => {
    expect(render('[Settings](https://studio.example/api/settings)')).toBe(
        '<p><span>Settings</span></p>'
    )
    expect(render('[Settings](/api/settings)')).toBe('<p><span>Settings</span></p>')
})

test('shows the host of automatic and reference links', () => {
    const auto = render('<https://elsewhere.example/a>')
    expect(auto).toContain('href="https://elsewhere.example/a"')
    expect(auto).toContain('<bdi dir="ltr">elsewhere.example</bdi>')
    const reference = render('[Docs][d]\n\n[d]: //evil.example/x')
    expect(reference).toBe('<p><span>Docs</span></p>')
    const safeReference = render('[Docs][d]\n\n[d]: https://elsewhere.example/docs')
    expect(safeReference).toContain('<bdi dir="ltr">elsewhere.example</bdi>')
})

test('never renders images from answers', () => {
    const html = render('![tracker](https://evil.example/pixel.png)')
    expect(html).not.toContain('<img')
})

test('renders tables and struck text, and leaves an approximate number alone', () => {
    const html = render(
        '| Day | Post |\n| --- | --- |\n| Friday | Guide |\n\n~~old~~ about ~3 posts~'
    )
    expect(html).toContain('<td>Guide</td>')
    expect(html).toContain('<del>old</del>')
    expect(html).toContain('~3 posts~')
})

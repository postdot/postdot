import { expect, test } from 'bun:test'

import { renderToStaticMarkup } from 'react-dom/server'

import { AgentChoiceTile, PromptPreview } from './agent-connect-dialog'

test('selected tile shows a ring, a check and pressed radio state', () => {
    const html = renderToStaticMarkup(
        <AgentChoiceTile agent="claude" onSelect={() => {}} selected={true} tabIndex={0} />
    )
    expect(html).toContain('role="radio"')
    expect(html).toContain('aria-checked="true"')
    expect(html).toContain('data-selected="true"')
    expect(html).toContain('ring-2')
    // The check badge renders an inline svg; the agent mark is an image.
    expect(html.match(/<svg/g)).toHaveLength(1)
})

test('unselected tile has no ring or check and stays keyboard reachable by roving tab index', () => {
    const html = renderToStaticMarkup(
        <AgentChoiceTile agent="codex" onSelect={() => {}} selected={false} tabIndex={-1} />
    )
    expect(html).toContain('aria-checked="false"')
    expect(html).not.toContain('data-selected')
    expect(html).not.toContain('ring-2')
    expect(html).toContain('tabindex="-1"')
    expect(html).not.toContain('<svg')
})

test('full prompt wraps inside the dialog with vertical scroll only', () => {
    const longToken = `https://postdot.example.com/mcp?token=${'x'.repeat(120)}`
    const html = renderToStaticMarkup(
        <PromptPreview label="Paste this into your agent" showFull={true} text={longToken} />
    )
    expect(html).toContain('whitespace-pre-wrap')
    expect(html).toContain('overflow-x-hidden')
    expect(html).toContain('overflow-y-auto')
    expect(html).toContain('[overflow-wrap:anywhere]')
    expect(html).toContain('max-h-64')
    expect(html).not.toContain('overflow-x-auto')
    expect(html).not.toContain('bg-gradient-to-t')
})

test('masked prompt keeps the bounded short height and fade', () => {
    const html = renderToStaticMarkup(
        <PromptPreview label="Paste this into your agent" showFull={false} text="masked text" />
    )
    expect(html).toContain('max-h-32')
    expect(html).toContain('bg-gradient-to-t')
})

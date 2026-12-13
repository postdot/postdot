import { expect, test } from 'bun:test'

import { renderToStaticMarkup } from 'react-dom/server'

import { LanguageProvider } from '@/lib/i18n'

import {
    AgentChoiceTile,
    findNewConnection,
    isStaleGeneration,
    PromptPreview,
    WaitingStepFooter,
} from './agent-connect-dialog'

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

test('full prompt wraps whole inside the dialog, clipped by nothing of its own', () => {
    // settings-27: the revealed prompt expands in the dialog body scroll
    // region instead of clipping inside a nested capped box.
    const longToken = `https://postdot.example.com/mcp?token=${'x'.repeat(120)}`
    const html = renderToStaticMarkup(
        <PromptPreview label="Paste this into your agent" showFull={true} text={longToken} />
    )
    expect(html).toContain('whitespace-pre-wrap')
    expect(html).toContain('overflow-x-hidden')
    expect(html).toContain('[overflow-wrap:anywhere]')
    expect(html).not.toContain('overflow-y-auto')
    expect(html).not.toContain('max-h-')
    expect(html).not.toContain('overflow-x-auto')
    expect(html).not.toContain('bg-gradient-to-t')
})

test('masked prompt never scrolls on its own, so the dialog has no nested scrollbar', () => {
    const html = renderToStaticMarkup(
        <PromptPreview label="Paste this into your agent" showFull={false} text="masked text" />
    )
    expect(html).not.toContain('max-h-32')
    expect(html).not.toContain('overflow-y-auto')
    expect(html).not.toContain('bg-gradient-to-t')
    expect(html).toContain('overflow-y-visible')
})

test('a grant used before the baseline never counts as a new connection', () => {
    const baseline = { keyUsed: false, usedGrantIds: new Set(['claude-grant']) }
    const grants = [{ id: 'claude-grant', lastClient: 'Claude', lastUsedAt: 1_700_000_000_000 }]
    expect(findNewConnection({ baseline, grants, key: null })).toBeNull()
})

test('a grant first used after the baseline counts, even if created earlier', () => {
    const baseline = { keyUsed: false, usedGrantIds: new Set(['claude-grant']) }
    const grants = [
        { id: 'claude-grant', lastClient: 'Claude', lastUsedAt: 1_700_000_000_000 },
        { id: 'codex-grant', lastClient: 'Codex', lastUsedAt: 1_800_000_000_000 },
    ]
    const found = findNewConnection({ baseline, grants, key: null })
    expect(found?.lastClient).toBe('Codex')
})

test('the minted key counts only when it was unused at the baseline', () => {
    const key = { firstUsedAt: 1_800_000_000_000, lastClient: 'Claude Code' }
    const foundKey = findNewConnection({
        baseline: { keyUsed: false, usedGrantIds: new Set() },
        grants: [],
        key,
    })
    expect(foundKey?.lastClient).toBe('Claude Code')
    expect(
        findNewConnection({ baseline: { keyUsed: true, usedGrantIds: new Set() }, grants: [], key })
    ).toBeNull()
})

test('waiting step always offers Back and Start over with one guide link', () => {
    const html = renderToStaticMarkup(
        <LanguageProvider>
            <WaitingStepFooter
                checkedAt={null}
                checkedOnce={false}
                checking={false}
                onBack={() => {}}
                onCheckNow={() => {}}
                onStartOver={() => {}}
            />
        </LanguageProvider>
    )
    expect(html).toContain('>Back<')
    expect(html).toContain('Start over')
    expect(html).toContain('check now')
    // The guide is linked exactly once on the waiting step.
    expect(html.split('Read the guide')).toHaveLength(2)
    expect(html).not.toContain('Not detected yet')
})

test('waiting step answers a fruitless check with a status line', () => {
    const html = renderToStaticMarkup(
        <LanguageProvider>
            <WaitingStepFooter
                checkedAt={null}
                checkedOnce={true}
                checking={false}
                onBack={() => {}}
                onCheckNow={() => {}}
                onStartOver={() => {}}
            />
        </LanguageProvider>
    )
    expect(html).toContain('role="status"')
    expect(html).toContain('Not detected yet.')
})

test('waiting step stamps a manual check so a repeated click visibly answers', () => {
    const html = renderToStaticMarkup(
        <LanguageProvider>
            <WaitingStepFooter
                checkedAt={1_700_000_000_000}
                checkedOnce={true}
                checking={false}
                onBack={() => {}}
                onCheckNow={() => {}}
                onStartOver={() => {}}
            />
        </LanguageProvider>
    )
    expect(html).toContain('role="status"')
    expect(html).toContain('Not detected yet. Checked at')
})

test('work captured before a reset is stale, current work is not', () => {
    expect(isStaleGeneration(3, 4)).toBe(true)
    expect(isStaleGeneration(4, 4)).toBe(false)
    expect(isStaleGeneration(4, 3)).toBe(true)
})

test('no connection is new when nothing was used', () => {
    expect(
        findNewConnection({
            baseline: { keyUsed: false, usedGrantIds: new Set() },
            grants: [{ id: 'g1', lastClient: null, lastUsedAt: null }],
            key: { firstUsedAt: null, lastClient: null },
        })
    ).toBeNull()
})

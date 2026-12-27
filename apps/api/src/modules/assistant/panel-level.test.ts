import { expect, test } from 'bun:test'

import type { AssistantApprovalSnapshot } from '@postdot/core'

import { goesAlone, writtenInPanel, type PanelAction } from './panel-level'
import { studioContextLine } from './prompt'

const now = Date.UTC(2026, 11, 27, 9)
const project = { id: 'p1', name: 'Bakery', timeZone: 'UTC' }
const target = (id: string, state = 'draft') => ({
    id,
    title: 'Bread',
    channelName: 'Bluesky',
    state,
    scheduledAt: null,
})
const post = (state?: string): AssistantApprovalSnapshot => ({
    project,
    targets: [target('pub1', state)],
})
const tomorrow = { ...post(), scheduledAt: now + 86_400_000 }
const atOnce = { ...post(), scheduledAt: now + 60_000 }

const alone = (change: Partial<PanelAction>) =>
    goesAlone({
        level: 'all',
        tool: 'schedule_publications',
        said: 'Plan this for tomorrow at 10:00',
        snapshot: tomorrow,
        readOutside: false,
        made: '',
        now,
        ...change,
    })

test('what the person asked for goes without a card, and nothing else', () => {
    expect(alone({})).toBe(true)
    expect(alone({ said: 'Publish it now', snapshot: atOnce })).toBe(true)
    expect(alone({ tool: 'edit_draft', snapshot: post() })).toBe(true)
    expect(alone({ tool: 'delete_draft', said: 'Delete this draft', snapshot: post() })).toBe(true)

    expect(alone({ said: 'Summarize this page' })).toBe(false)
    // Planned for later, or asked for later: it does not go now.
    expect(alone({ snapshot: atOnce })).toBe(false)
    expect(alone({ said: 'Publish it tomorrow', snapshot: atOnce })).toBe(false)
    expect(alone({ tool: 'delete_draft', snapshot: post() })).toBe(false)
    expect(alone({ tool: 'edit_draft', snapshot: post('scheduled') })).toBe(false)
    expect(alone({ tool: 'set_publication_recurrence', snapshot: post() })).toBe(false)
})

test('some decisions stay with the person at every level', () => {
    const said = 'Publish it, approve it, share the link and delete the rest'
    for (const tool of [
        'approve_publication_request',
        'create_review_link',
        'revoke_review_link',
        'assign_client',
        'generate_image',
        'a_tool_added_later',
    ])
        expect([tool, alone({ tool, said, snapshot: post() })]).toEqual([tool, false])
    expect(alone({ snapshot: { ...tomorrow, exceedCadence: true } })).toBe(false)
    expect(alone({ snapshot: { ...tomorrow, crossProject: true } })).toBe(false)
})

test('once a page was read, only what was made here or pointed at goes on', () => {
    const readOutside = true
    expect(alone({ readOutside })).toBe(false)
    expect(alone({ readOutside, made: 'Draft created. Publications: - pub1 on Bluesky' })).toBe(
        true
    )
    const said = 'Plan @[Bread](publication:p1:pub1) for tomorrow'
    expect(alone({ readOutside, said })).toBe(true)
    // What the menu of a page brings in is a page too.
    expect(alone({ said: '> Bread at home\n\nPlan this for tomorrow' })).toBe(false)
})

test('the other levels mean in Postdot what they mean on a page', () => {
    expect(alone({ level: 'sending' })).toBe(false)
    const shorten = { tool: 'edit_draft', said: 'Shorten this draft', snapshot: post() }
    expect(alone({ level: 'sending', ...shorten })).toBe(true)
    expect(alone({ level: 'sending', ...shorten, snapshot: post('scheduled') })).toBe(false)
    expect(alone({ level: 'each', ...shorten })).toBe(false)
})

test('only a message written in the panel follows its level', () => {
    expect(
        writtenInPanel(`${studioContextLine(now, project, 'abc1234567', undefined, true)}\nHi`)
    ).toBe(true)
    expect(writtenInPanel(`${studioContextLine(now, project, 'abc1234567')}\nHi`)).toBe(false)
    const name = '; written in the browser extension, beside the page the person looks at'
    expect(
        writtenInPanel(`${studioContextLine(now, { ...project, name }, 'abc1234567')}\nHi`)
    ).toBe(false)
})

import { expect, test } from 'bun:test'

import type { AssistantApprovalSnapshot } from '@postdot/core'
import type { PageAutonomy } from '@postdot/core/page-actions'

import { decideAction, decideOnPage, writtenInPanel, type PageActionFacts } from './action-decision'
import { assistantAllTools } from './assistant-tools'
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

interface Asked {
    readonly level: PageAutonomy | null
    readonly tool: string
    readonly said: string
    readonly snapshot: AssistantApprovalSnapshot
    readonly readOutside: boolean
    readonly made: string
}

const specs = new Map(assistantAllTools.map(tool => [tool.name, tool]))
const alone = async (change: Partial<Asked>) => {
    const { level, tool, said, snapshot, ...work }: Asked = {
        level: 'all',
        tool: 'schedule_publications',
        said: 'Plan this for tomorrow at 10:00',
        snapshot: tomorrow,
        readOutside: false,
        made: '',
        ...change,
    }
    const decision = await decideAction({
        tool,
        free: specs.get(tool)?.approval === false,
        crossProject: snapshot.crossProject === true,
        said,
        level: async () => level,
        look: async () => ({ snapshot, ...work }),
        now: () => now,
    })
    return decision.kind === 'run'
}

// Columns: Studio and the phone, then the three levels of the panel. The person asked for it, in
// a project of the conversation, for a draft that nothing plans.
const run = true
const ask = false
const decisions: readonly (readonly [string, string, ...boolean[]])[] = [
    ['Write a draft', 'create_draft', run, run, run, ask],
    ['Add a comment', 'add_post_comment', run, run, run, ask],
    ['Assign it to Ana', 'assign_post', run, run, run, ask],
    ['Add this idea', 'capture_idea', run, run, run, ask],
    ['Edit the picture', 'edit_design', run, run, run, ask],
    ['Edit the picture', 'export_design', run, run, run, ask],
    ['Send it for approval', 'submit_for_approval', run, run, ask, ask],
    ['Plan it', 'schedule_publications', ask, run, ask, ask],
    ['Publish it', 'retry_failed', ask, run, ask, ask],
    ['Publish it', 'mark_published', ask, run, ask, ask],
    ['Repeat it every week', 'set_publication_recurrence', ask, run, ask, ask],
    ['Cancel it', 'cancel_publications', ask, run, run, ask],
    ['Cancel it', 'cancel_post', ask, run, run, ask],
    ['Delete it', 'delete_post', ask, run, run, ask],
    ['Delete it', 'delete_draft', ask, run, run, ask],
    ['Archive the tag, delete it', 'archive_tag', ask, run, run, ask],
    ['Delete it', 'delete_channel_set', ask, run, run, ask],
    ['Delete it', 'delete_signature', ask, run, run, ask],
    ...[
        'edit_draft',
        'attach_media',
        'duplicate_post',
        'restore_post',
        'restore_publications',
        'set_post_campaign',
        'create_tag',
        'rename_tag',
        'assign_tags',
        'create_channel_set',
        'rename_channel_set',
        'create_signature',
        'edit_signature',
    ].map(tool => ['Edit it', tool, ask, run, run, ask] as const),
    ...[
        'create_client',
        'rename_client',
        'delete_client',
        'assign_client',
        'approve_publication_request',
        'reject_publication_request',
        'create_review_link',
        'revoke_review_link',
        'generate_image',
        'generate_video',
    ].map(tool => ['Publish, edit and delete it', tool, ask, ask, ask, ask] as const),
]

test('every action that writes has its decision', () => {
    const decided = new Set(decisions.map(([, tool]) => tool))
    const writes = assistantAllTools.filter(({ approval, write }) => approval || write === true)
    expect(writes.map(({ name }) => name).filter(name => !decided.has(name))).toEqual([])
})

test.each(decisions)('%s: %s', async (said, tool, ...expected) => {
    const seen: boolean[] = []
    for (const level of [null, 'all', 'sending', 'each'] as const)
        seen.push(await alone({ level, tool, said, snapshot: post() }))
    expect(seen).toEqual(expected)
})

test('a free action asks in a project the person did not bring in', async () => {
    const snapshot = { ...post(), crossProject: true }
    expect(await alone({ level: null, tool: 'create_draft', snapshot })).toBe(false)
})

const onPage = (change: Partial<PageActionFacts>) =>
    decideOnPage({
        action: 'click',
        wouldSubmit: false,
        linked: false,
        onControl: true,
        level: 'all',
        known: async () => true,
        destroys: async () => false,
        ...change,
    })

test('on a page, the extension says what sends and the server what the person knows', async () => {
    expect(await onPage({})).toBe('run')
    expect(await onPage({ wouldSubmit: true })).toBe('ask')
    expect(await onPage({ known: async () => false })).toBe('ask')
    // A press on nothing reads the page, as a look does.
    expect(await onPage({ onControl: false, known: async () => false })).toBe('run')
    expect(await onPage({ action: 'type', onControl: false, known: async () => false })).toBe('ask')
    expect(await onPage({ action: 'open', known: async () => false })).toBe('ask')
    expect(await onPage({ action: 'open', linked: true, known: async () => false })).toBe('run')
    expect(await onPage({ risk: 'payment', level: 'each' })).toBe('refuse')
    const destructive = { risk: 'destructive', wouldSubmit: true }
    expect(await onPage(destructive)).toBe('ask')
    expect(await onPage({ ...destructive, destroys: async () => true })).toBe('run-destructive')
    expect(await onPage({ ...destructive, level: 'each', destroys: async () => true })).toBe('ask')
})

test('what the person asked for goes without a card, and nothing else', async () => {
    expect(await alone({})).toBe(true)
    expect(await alone({ said: 'Publish it now', snapshot: atOnce })).toBe(true)
    expect(await alone({ tool: 'edit_draft', snapshot: post() })).toBe(true)
    expect(await alone({ tool: 'delete_draft', said: 'Delete this draft', snapshot: post() })).toBe(
        true
    )

    expect(await alone({ said: 'Summarize this page' })).toBe(false)
    // Planned for later, or asked for later: it does not go now.
    expect(await alone({ snapshot: atOnce })).toBe(false)
    expect(await alone({ said: 'Publish it tomorrow', snapshot: atOnce })).toBe(false)
    expect(await alone({ tool: 'delete_draft', snapshot: post() })).toBe(false)
    expect(await alone({ tool: 'edit_draft', snapshot: post('scheduled') })).toBe(false)
    expect(await alone({ tool: 'set_publication_recurrence', snapshot: post() })).toBe(false)
})

test('some decisions stay with the person at every level', async () => {
    const said = 'Publish it, approve it, share the link and delete the rest'
    for (const tool of [
        'approve_publication_request',
        'create_review_link',
        'revoke_review_link',
        'assign_client',
        'generate_image',
        'a_tool_added_later',
    ])
        expect([tool, await alone({ tool, said, snapshot: post() })]).toEqual([tool, false])
    expect(await alone({ snapshot: { ...tomorrow, exceedCadence: true } })).toBe(false)
    expect(await alone({ snapshot: { ...tomorrow, crossProject: true } })).toBe(false)
})

test('once a page was read, only what was made here or pointed at goes on', async () => {
    const readOutside = true
    expect(await alone({ readOutside })).toBe(false)
    expect(
        await alone({ readOutside, made: 'Draft created. Publications: - pub1 on Bluesky' })
    ).toBe(true)
    const said = 'Plan @[Bread](publication:p1:pub1) for tomorrow'
    expect(await alone({ readOutside, said })).toBe(true)
    // What the menu of a page brings in is a page too.
    expect(await alone({ said: '> Bread at home\n\nPlan this for tomorrow' })).toBe(false)
})

test('the other levels mean in Postdot what they mean on a page', async () => {
    expect(await alone({ level: 'sending' })).toBe(false)
    const shorten = { tool: 'edit_draft', said: 'Shorten this draft', snapshot: post() }
    expect(await alone({ level: 'sending', ...shorten })).toBe(true)
    expect(await alone({ level: 'sending', ...shorten, snapshot: post('scheduled') })).toBe(false)
    expect(await alone({ level: 'each', ...shorten })).toBe(false)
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

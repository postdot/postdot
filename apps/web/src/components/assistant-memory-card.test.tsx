import { describe, expect, test } from 'bun:test'

import type { AssistantMemorySnapshot } from '@postdot/core'
import { renderToStaticMarkup } from 'react-dom/server'

import { loadApprovalDetails } from '@/lib/assistant-approval'
import { assistantMemoryText } from '@/lib/assistant-memory'

import { isMemoryApproval, MemoryApprovalCard } from './assistant-memory-card'

const remember: AssistantMemorySnapshot = {
    kind: 'memory',
    action: 'remember',
    scope: 'project',
    project: { id: 'p1', name: 'Editorial' },
    topic: 'length',
    statement: 'Keep posts under 200 characters.',
    channels: [{ id: 'ch1', name: 'Bluesky' }],
    expiresAt: null,
    basisMessageId: 'a1b2c3d4e5',
    basis: 'Shorter posts here, max 200 chars please',
    replaces: [
        {
            id: 'm-old',
            projectId: 'p1',
            projectName: 'Editorial',
            topic: 'length',
            statement: 'Keep posts under 280 characters.',
            channelIds: ['ch1'],
            revision: 2,
        },
    ],
}

function render(snapshot: AssistantMemorySnapshot) {
    return renderToStaticMarkup(
        <MemoryApprovalCard
            approval={{ callId: 'c1', name: snapshot.action, arguments: {}, snapshot }}
            onDecide={async () => {}}
        />
    )
}

describe('memory card', () => {
    test('shows the reformulated entry, its scope, the message it comes from and what it replaces', () => {
        const html = render(remember)
        expect(html).toContain('Save to your memory?')
        expect(html).toContain('Keep posts under 200 characters.')
        expect(html).toContain('All my projects')
        expect(html).toContain('Only in Editorial')
        expect(html).toContain('From what you said: Shorter posts here, max 200 chars please')
        expect(html).toMatch(/line-through[^>]*><bdi>Keep posts under 280 characters\.<\/bdi>/)
        expect(html).toContain('Bluesky')
        expect(html).toContain('Not now')
        // A memory card is never mistaken for an action approval.
        const approval = { callId: 'c1', name: 'remember', arguments: {}, snapshot: remember }
        expect(isMemoryApproval(approval)).toBe(true)
        expect(loadApprovalDetails(approval)).toBeNull()
    })

    test('doubles as the opt-in while memory is off', () => {
        const html = renderToStaticMarkup(
            <MemoryApprovalCard
                approval={{
                    callId: 'c2',
                    name: 'remember',
                    arguments: {},
                    snapshot: {
                        ...remember,
                        optIn: 'person',
                        project: null,
                        scope: 'all_projects',
                    },
                }}
                onDecide={async () => {}}
            />
        )
        expect(html).toContain('Memory is off. Turn it on and save this?')
        expect(html).not.toContain('Only in')
    })

    test('lists the entries a forget card deletes', () => {
        const html = render({
            kind: 'memory',
            action: 'forget',
            scope: 'project',
            project: null,
            replaces: [],
            forget: remember.replaces,
        })
        expect(html).toContain('Delete from your memory?')
        expect(html).toContain('Keep posts under 280 characters.')
        expect(html).toContain('Only in Editorial')
    })
})

test('downloads memory as plain text grouped by scope', () => {
    const text = assistantMemoryText(
        [
            {
                projectId: 'p1',
                projectName: 'Editorial',
                topic: 'length',
                statement: 'Short posts.',
                channels: [{ name: 'Bluesky' }],
                expiresAt: null,
            },
            {
                projectId: null,
                projectName: null,
                topic: 'tone',
                statement: 'Warm.',
                channels: null,
                expiresAt: null,
            },
        ],
        () => '2026-12-02',
        0
    )
    expect(text).toBe(
        [
            'Assistant memory',
            'Downloaded on 2026-12-02',
            '',
            'All my projects',
            '- Warm. (Tone)',
            '',
            'Only in Editorial',
            '- Short posts. (Length, Bluesky)',
            '',
        ].join('\n')
    )
})

import { expect, test } from 'bun:test'

import type { PublicationEditorState } from '@/lib/api'

import { compositionFromPost } from './existing-post-composition'
import {
    postCompositionRecoveryKey,
    compositionBase,
    readPostRecoveries,
    recoveryIsOutdated,
    recoveryMatchesProfiles,
    restorePostRecovery,
    serializePostRecovery,
} from './post-composition-recovery'

const editor = {
    publication: {
        id: 'publication',
        projectId: 'project',
        state: 'draft',
        scheduledAt: null,
        deliveryMode: 'manual',
    },
    post: {
        id: 'post',
        sourceRevision: 1,
        sourceContent: { body: { format: 'plain_text', text: 'Server' }, media: [] },
    },
    draft: { revision: 1, profileVersionId: 'v1', content: { text: 'Server' } },
    channel: { id: 'channel', state: 'active' },
    profile: {
        profile: {
            contentSchema: { type: 'object', properties: { text: { type: 'string' } } },
            fieldBindings: [{ id: 'text', path: '/text', semantic: 'primary_text' }],
        },
    },
    selectedTarget: null,
} as unknown as PublicationEditorState
const source = editor.post
const state = { ...compositionFromPost(source, [editor], 'UTC'), postContent: 'Local' }
function storage(entries: Record<string, string>) {
    return { getItem: (key: string) => entries[key] ?? null }
}

test('post recovery is scoped to the author and round trips composition settings', () => {
    const key = postCompositionRecoveryKey('project', 'post', 'author')
    const serialized = serializePostRecovery(state, 'base', [editor], 'UTC')
    const recovered = readPostRecoveries(storage({ [key]: serialized }), key, 'UTC')
    expect(recovered[0]?.state.postContent).toBe('Local')
    expect(recovered[0]?.state.customizedTargetIds.has('publication')).toBe(true)
    expect(
        readPostRecoveries(
            storage({ [key]: serialized }),
            postCompositionRecoveryKey('project', 'post', 'someone-else'),
            'UTC'
        )
    ).toEqual([])
})

test('unscoped legacy entries cannot restore another author’s text', () => {
    const recorded = storage({
        'postdot:publication-editor:v3:project:publication': serializePostRecovery(
            state,
            'base',
            [editor],
            'UTC'
        ),
    })
    expect(readPostRecoveries(recorded, 'post-key', 'UTC')).toEqual([])
})

test('restore keeps the current schedule and mode and checks profile compatibility', () => {
    const current = compositionFromPost(source, [editor], 'UTC')
    const key = postCompositionRecoveryKey('project', 'post', 'author')
    const local = {
        ...state,
        publicationTargets: state.publicationTargets.map(target => ({
            ...target,
            scheduledAt: '2026-12-01T09:00',
            deliveryMode: 'automatic' as const,
        })),
    }
    const [recovery] = readPostRecoveries(
        storage({ [key]: serializePostRecovery(local, 'base', [editor], 'UTC') }),
        key,
        'UTC'
    )
    expect(recovery!.savedAt).toBeGreaterThan(0)
    expect(restorePostRecovery(current, recovery!).publicationTargets[0]).toMatchObject({
        scheduledAt: '',
        deliveryMode: 'manual',
    })
    expect(
        recoveryMatchesProfiles(recovery!, [
            { ...editor, draft: { ...editor.draft, profileVersionId: 'v2' } },
        ])
    ).toBe(false)
})

test('restoring never changes a newly locked channel during crash recovery', () => {
    const locked = {
        ...state,
        publicationTargets: state.publicationTargets.map(target => ({ ...target, locked: true })),
    }
    const recovered = { key: 'key', savedAt: 0, state, profileVersionIds: { publication: 'v1' } }
    expect(restorePostRecovery(locked, recovered).publicationTargets[0]).toBe(
        locked.publicationTargets[0]
    )
})

test('invalid storage and a different time zone are ignored without deleting them', () => {
    const entries = {
        bad: '{broken',
        wrong: serializePostRecovery(state, 'base', [editor], 'Europe/Paris'),
    }
    expect(readPostRecoveries(storage(entries), 'bad', 'UTC')).toEqual([])
    expect(readPostRecoveries(storage(entries), 'wrong', 'UTC')).toEqual([])
    expect(entries.bad).toBe('{broken')
})

test('a copy is outdated when the server moved on, whatever the clocks say', () => {
    const post = { sourceRevision: 3, updatedAt: 1_000 }
    const copy = {
        key: 'key',
        state,
        profileVersionIds: {},
        // Written after the other change: only the revisions tell them apart.
        savedAt: 9_000,
        base: compositionBase(post, [editor]),
    }
    expect(recoveryIsOutdated(copy, post, [editor])).toBe(false)
    expect(recoveryIsOutdated(copy, { ...post, sourceRevision: 4 }, [editor])).toBe(true)
    const redrafted = {
        ...editor,
        draft: { ...editor.draft, revision: editor.draft.revision + 1 },
    }
    expect(recoveryIsOutdated(copy, post, [redrafted])).toBe(true)
})

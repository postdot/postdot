import { expect, test } from 'bun:test'

import { publicationActivityEntry } from '@/components/publication-activity-timeline'

const recorded =
    /'((?:project|project_tag|channel|publisher|campaign|post|post_comment|idea|publication|publication_first_comment|publication_reply)(?:\.[a-z_]+)+)'/g

/** Written like an action, but a column, a file, or an event that no history keeps. */
const notActions = new Set([
    'channel.name',
    'project.name',
    'project.json',
    'project.media_previews.updated',
    'post.updated',
    'post.source_content',
    'post.pending_quotes.updated',
    'publication.failed',
    'publication.needs_review',
    'publication.scheduled',
    'publication.review_decided',
    'publication.review_requested',
])

/** Their record says what changed, and without it an update stays an update. */
const namedByDetails = new Set(['publication.rescheduled', 'publication.settings_changed'])

function titleOf(action: string) {
    return publicationActivityEntry(
        {
            id: 'e',
            projectId: 'p',
            actorId: 'a',
            action,
            entityType: 'project',
            entityId: 'p',
            metadataJson: null,
            createdAt: 0,
            actorName: null,
            via: null,
        },
        { timeZone: 'UTC', locale: 'en' }
    ).title
}

test('every action the server records has its own sentence in the history', async () => {
    const generic = titleOf('something.unknown')
    const root = `${import.meta.dir}/../../../../packages/db/src`
    const unnamed = new Set<string>()
    let found = 0
    for await (const file of new Bun.Glob('**/*.ts').scan(root)) {
        if (/\.test\.|testing/.test(file)) continue
        for (const [, action] of (await Bun.file(`${root}/${file}`).text()).matchAll(recorded)) {
            if (notActions.has(action!)) continue
            found += 1
            if (titleOf(action!) === generic && !namedByDetails.has(action!)) unnamed.add(action!)
        }
    }
    expect(found).toBeGreaterThan(60)
    expect([...unnamed]).toEqual([])
})

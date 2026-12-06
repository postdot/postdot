import { existsSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

import type { AssistantSearchStore } from '@postdot/db'

import { assistantIndexedText } from './view'

const batchSize = 32

// The pi-durable SQLite format is pinned. Root id 1 is its reserved transcript identity.
// A read-only connection can backfill a closed transcript without opening a harness,
// loading providers, resuming model work, or creating a file for an unused conversation.
function transcriptBatch(file: string, cursor: number) {
    if (!existsSync(file)) return []
    const database = new DatabaseSync(file, { readOnly: true, timeout: 100 })
    try {
        return database
            .prepare(
                `select id, record from entries where conversation_id = 1 and id > ?
                 and json_extract(record, '$.kind') in ('pi.user', 'pi.assistant')
                 order by id limit ?`
            )
            .all(cursor, batchSize) as { id: number; record: string }[]
    } finally {
        database.close()
    }
}

export async function indexAssistantTranscript(
    store: AssistantSearchStore,
    key: { readonly userId: string; readonly id: string },
    file: string
): Promise<boolean> {
    const cursor = await store.cursor(key)
    const entries = transcriptBatch(file, cursor)
    if (entries.length === 0) return false
    const messages = entries.flatMap(({ id, record }) => {
        const message = assistantIndexedText(JSON.parse(record))
        return message === null ? [] : [{ id, ...message }]
    })
    await store.append(key, entries.at(-1)!.id, messages)
    return entries.length === batchSize
}

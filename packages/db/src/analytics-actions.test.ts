import { describe, expect, it } from 'bun:test'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { historicalActions, nonMetricPublicationActions } from './analytics-store'

// Delivery analytics counts an unknown publication audit action as missing history and shows an
// incomplete-history notice. Every action Postdot writes must be either read for metrics or
// declared as changing none (QA-717: a new `publication.due` event raised the notice for every
// project with a due manual post).
const knownGaps = new Map([
    ['publication.publish_undone', 'Undoing a manual publication should reverse its outcome.'],
])

async function sourceFiles(directory: string): Promise<string[]> {
    const entries = await readdir(directory, { withFileTypes: true })
    const files = await Promise.all(
        entries.map(entry => {
            const path = join(directory, entry.name)
            if (entry.isDirectory()) return sourceFiles(path)
            return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [path] : []
        })
    )
    return files.flat()
}

describe('delivery analytics audit actions', () => {
    it('reads or deliberately ignores every publication action Postdot writes', async () => {
        const root = join(import.meta.dir, '..', '..', '..')
        const files = [
            ...(await sourceFiles(join(root, 'packages', 'db', 'src'))),
            ...(await sourceFiles(join(root, 'apps', 'api', 'src'))),
        ]
        const written = new Set<string>()
        for (const file of files) {
            for (const match of (await readFile(file, 'utf8')).matchAll(
                /action: '(publication\.[a-z_.]+)'/g
            )) {
                written.add(match[1]!)
            }
        }
        expect(written.size).toBeGreaterThan(5)
        const unclassified = [...written].filter(
            action =>
                !historicalActions.has(action) &&
                !nonMetricPublicationActions.has(action) &&
                !knownGaps.has(action)
        )
        expect(unclassified).toEqual([])
    })
})

import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import en from '../messages/en.json'

const directory = join(import.meta.dir, '../messages')
const studio = join(import.meta.dir, '../../web/messages')

test('speaks every language of Studio, with every word', () => {
    expect(readdirSync(directory).toSorted()).toEqual(readdirSync(studio).toSorted())
    for (const file of readdirSync(directory)) {
        const words = JSON.parse(readFileSync(join(directory, file), 'utf8')) as Record<
            string,
            string
        >
        expect({ file, keys: Object.keys(words) }).toEqual({ file, keys: Object.keys(en) })
        expect(words.pair_elsewhere).toContain('$1')
        // The browser store refuses a longer description.
        expect(words.description!.length).toBeLessThanOrEqual(132)
    }
})

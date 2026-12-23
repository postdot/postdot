import { expect, test } from 'bun:test'

import { randomId } from './random-id'

// Studio is opened at plain http://192.168… addresses, where a browser withholds everything it
// reserves for HTTPS. The helpers have an answer there; a direct call takes the page down.
test('nothing calls what a browser withholds over plain HTTP', async () => {
    const direct: string[] = []
    for await (const path of new Bun.Glob('src/**/*.{ts,tsx}').scan(`${import.meta.dir}/../..`)) {
        if (/\.test\.|\.stories\.|paraglide|lib\/(?:random-id|clipboard)\.ts$/.test(path)) continue
        const source = await Bun.file(`${import.meta.dir}/../../${path}`).text()
        if (/crypto\.randomUUID\(|crypto\.subtle|clipboard\.writeText\(/.test(source))
            direct.push(path)
    }
    expect(direct).toEqual([])
})

test('random identifiers are version 4 UUIDs and differ', () => {
    const ids = Array.from({ length: 200 }, randomId)
    expect(new Set(ids).size).toBe(200)
    for (const id of ids)
        expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
})

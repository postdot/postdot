import { expect, it } from 'bun:test'
import { join } from 'node:path'

// Hermes, which runs the app, leaves these out: calling one closes the app, and
// neither the types nor these tests, which run in Bun, would say it.
const MISSING =
    /new Intl\.(?:PluralRules|ListFormat|Segmenter|RelativeTimeFormat|DisplayNames|DurationFormat)\b/

it('asks the phone for nothing its engine lacks', async () => {
    const root = join(import.meta.dir, '../../../..')
    const found: string[] = []
    for (const folder of [
        'apps/mobile/src',
        'packages/core/src',
        'packages/client/src',
        'packages/image-model/src',
        'packages/post-look/src',
    ])
        for await (const file of new Bun.Glob('**/*.{ts,tsx}').scan(join(root, folder))) {
            if (file.includes('.test.')) continue
            if (MISSING.test(await Bun.file(join(root, folder, file)).text()))
                found.push(`${folder}/${file}`)
        }
    expect(found).toEqual([])
})

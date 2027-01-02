import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dir, '..')

describe('LTR direction for addresses, emails, and codes in RTL interfaces', () => {
    test('Studio Input defaults url, email, tel, numeric, and one-time-code fields to dir="ltr"', () => {
        const source = readFileSync(join(root, 'packages/ui/src/components/input.tsx'), 'utf8')
        for (const token of [
            "type === 'url'",
            "type === 'email'",
            "type === 'tel'",
            "inputMode === 'url'",
            "inputMode === 'email'",
            "inputMode === 'tel'",
            "inputMode === 'numeric'",
            "autoComplete === 'url'",
            "autoComplete === 'email'",
            "autoComplete === 'one-time-code'",
        ]) {
            expect(source).toContain(token)
        }
    })

    test('Mobile TextField forces LTR with Android direction for email, url, number-pad, and one-time-code', () => {
        const source = readFileSync(
            join(root, 'apps/mobile/src/components/primitives/TextField.tsx'),
            'utf8'
        )
        for (const token of [
            "keyboardType === 'email-address'",
            "keyboardType === 'url'",
            "keyboardType === 'number-pad'",
            "autoComplete === 'email'",
            "autoComplete === 'url'",
            "autoComplete === 'one-time-code'",
            "writingDirection: 'ltr'",
            "direction: 'ltr'",
        ]) {
            expect(source).toContain(token)
        }

        const legacySource = readFileSync(join(root, 'apps/mobile/src/components/ui.tsx'), 'utf8')
        for (const token of [
            "keyboardType === 'email-address'",
            "keyboardType === 'url'",
            "writingDirection: 'ltr'",
            "direction: 'ltr'",
        ]) {
            expect(legacySource).toContain(token)
        }
    })

    test('no web or mobile caller overrides an email, url, or one-time-code input to rtl', async () => {
        const bad: string[] = []
        for (const folder of ['apps/web/src', 'apps/mobile/src']) {
            for await (const file of new Bun.Glob('**/*.tsx').scan(join(root, folder))) {
                if (file.includes('.test.')) continue
                const text = readFileSync(join(root, folder, file), 'utf8')
                for (const match of text.matchAll(/<(?:Input|TextField)\b[^>]*?>/gs)) {
                    const tag = match[0]
                    const isLtrKind =
                        /(?:type|inputMode|autoComplete)=["'](?:email|url|tel|one-time-code)["']/.test(
                            tag
                        ) || /keyboardType=["'](?:email-address|url|number-pad)["']/.test(tag)
                    if (isLtrKind && (/dir=["']rtl["']/.test(tag) || /\bltr=\{false\}/.test(tag))) {
                        bad.push(`${folder}/${file}`)
                    }
                }
            }
        }
        expect(bad).toEqual([])
    })
})

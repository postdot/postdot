import { expect, test } from 'bun:test'

import { renderToStaticMarkup } from 'react-dom/server'

import { copyToClipboard } from '@/lib/clipboard'
import { LanguageProvider } from '@/lib/i18n'

import { CopyButton, CopyableSecretBox, SecretBox } from './secret-box'

const longToken = `postdot_pat_${'x'.repeat(120)}`

test('secret box wraps long tokens instead of clipping or scrolling sideways', () => {
    const html = renderToStaticMarkup(<SecretBox>{longToken}</SecretBox>)
    expect(html).toContain(longToken)
    expect(html).toContain('break-words')
    expect(html).toContain('[overflow-wrap:anywhere]')
    expect(html).toContain('select-all')
    expect(html).not.toContain('overflow-x-auto')
    expect(html).not.toContain('whitespace-nowrap')
})

test('grouped secret text wraps between groups, never inside one', () => {
    const html = renderToStaticMarkup(
        <SecretBox className="flex flex-wrap gap-x-2">
            {['A1B2', 'C3D4'].map(group => (
                <span key={group} className="whitespace-nowrap">
                    {group}
                </span>
            ))}
        </SecretBox>
    )
    expect(html).toContain('whitespace-nowrap')
    expect(html).toContain('A1B2')
    expect(html).toContain('C3D4')
})

test('copy button renders its label as a real button', () => {
    const html = renderToStaticMarkup(
        <LanguageProvider>
            <CopyButton label="Copy API key" text={longToken} />
        </LanguageProvider>
    )
    expect(html).toContain('<button')
    expect(html).toContain('Copy API key')
    expect(html).not.toContain('role="alert"')
})

test('copyable secret box keeps the text full width above the copy row', () => {
    const html = renderToStaticMarkup(
        <LanguageProvider>
            <CopyableSecretBox label="Copy key" text={longToken} />
        </LanguageProvider>
    )
    // The box sits on its own grid row, never in a flex row with the button:
    // a failed copy alert beside the button must not squeeze the text.
    expect(html.startsWith('<div class="grid min-w-0 gap-2">')).toBe(true)
    const codeEnd = html.indexOf('</code>')
    const buttonStart = html.indexOf('<button')
    expect(codeEnd).toBeGreaterThan(-1)
    expect(buttonStart).toBeGreaterThan(codeEnd)
    expect(html).toContain(longToken)
    expect(html).toContain('Copy key')
})

test('copyToClipboard reports success only when the writer accepts the text', async () => {
    const written: string[] = []
    const ok = await copyToClipboard(longToken, async text => {
        written.push(text)
    })
    expect(ok).toBe(true)
    expect(written).toEqual([longToken])
})

test('copyToClipboard reports failure when the clipboard refuses or is missing', async () => {
    const refused = await copyToClipboard(longToken, async () => {
        throw new Error('NotAllowedError')
    })
    expect(refused).toBe(false)
    expect(await copyToClipboard(longToken, null)).toBe(false)
})

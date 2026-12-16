import { expect, test } from 'bun:test'

import type { Locale } from 'date-fns/locale'

test('falls back to enUS when a locale chunk fails, and retries the next time', async () => {
    const { loadOnce } = await import('./date-fns-locale-loader')
    let attempts = 0
    const failing = async () => {
        attempts += 1
        throw new Error('chunk failed')
    }
    expect((await loadOnce('test-failing', failing)).code).toBe('en-US')
    expect((await loadOnce('test-failing', failing)).code).toBe('en-US')
    expect(attempts).toBe(2)
    // A chunk that loads without its locale export is a failed load too.
    const empty = async () => undefined as unknown as Locale
    expect((await loadOnce('test-empty', empty)).code).toBe('en-US')
})

test('loads the active date-fns locale and falls back to enUS', async () => {
    const { loadDateFnsLocale } = await import('./date-fns-locale-loader')
    expect((await loadDateFnsLocale('fr')).code).toBe('fr')
    expect((await loadDateFnsLocale('zh')).code).toBe('zh-CN')
    expect((await loadDateFnsLocale('fa')).code).toBe('fa-IR')
    expect((await loadDateFnsLocale('pt-pt')).code).toBe('pt')
    expect((await loadDateFnsLocale('ur')).code).toBe('ur')
    expect((await loadDateFnsLocale('xx')).code).toBe('en-US')
    expect((await loadDateFnsLocale('en')).code).toBe('en-US')
})

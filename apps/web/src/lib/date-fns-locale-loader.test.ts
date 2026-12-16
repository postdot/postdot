import { expect, mock, test } from 'bun:test'

test('falls back to enUS when the locale chunk fails to load', async () => {
    // A chunk that loads without its locale export is a failed load. The mock
    // must land before the loader module is imported anywhere in this file.
    mock.module('date-fns/locale/ko', () => ({}))
    const { loadDateFnsLocale } = await import('./date-fns-locale-loader')
    expect((await loadDateFnsLocale('ko')).code).toBe('en-US')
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

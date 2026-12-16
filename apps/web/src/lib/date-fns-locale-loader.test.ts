import { expect, test } from 'bun:test'

import { enUS } from 'date-fns/locale'

import { loadDateFnsLocale } from './date-fns-locale-loader'

test('loads the active date-fns locale and falls back to enUS', async () => {
    expect((await loadDateFnsLocale('fr')).code).toBe('fr')
    expect((await loadDateFnsLocale('zh')).code).toBe('zh-CN')
    expect((await loadDateFnsLocale('fa')).code).toBe('fa-IR')
    expect((await loadDateFnsLocale('pt-pt')).code).toBe('pt')
    expect((await loadDateFnsLocale('ur')).code).toBe('ur')
    expect(await loadDateFnsLocale('xx')).toBe(enUS)
    expect(await loadDateFnsLocale('en')).toBe(enUS)
})

test('returns the same locale object for repeated loads', async () => {
    const first = await loadDateFnsLocale('de')
    const second = await loadDateFnsLocale('de')
    expect(second).toBe(first)
})

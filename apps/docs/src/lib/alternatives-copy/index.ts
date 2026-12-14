import { use } from 'react'

import {
    alternatives as englishAlternatives,
    comparisonDimensions as englishDimensions,
    comparisonGroups,
    postdotComparison as englishPostdot,
    type ComparisonKey,
    type ComparisonValue,
} from '../alternatives'
import type { DocsLanguage } from '../i18n'
import type { AlternativesTexts } from './types'

export type { AlternativesTexts }

/**
 * One texts module per language, imported on demand. The structure and the
 * source links come from the shared English module `alternatives.ts`; a
 * locale chunk carries only its own words, so adding a language never
 * grows a chunk shared by the others.
 */
const loaders: Record<DocsLanguage, () => Promise<{ default: AlternativesTexts }>> = {
    en: () => import('./en'),
    fr: () => import('./fr'),
    es: () => import('./es'),
    de: () => import('./de'),
    it: () => import('./it'),
    pt: () => import('./pt'),
    nl: () => import('./nl'),
    pl: () => import('./pl'),
    ja: () => import('./ja'),
    zh: () => import('./zh'),
    ko: () => import('./ko'),
    id: () => import('./id'),
    ru: () => import('./ru'),
    tr: () => import('./tr'),
    vi: () => import('./vi'),
    th: () => import('./th'),
    hi: () => import('./hi'),
    'pt-pt': () => import('./pt-pt'),
    ar: () => import('./ar'),
    fa: () => import('./fa'),
    ur: () => import('./ur'),
}

export interface LocalizedAlternatives {
    groups: { title: string; keys: ComparisonKey[] }[]
    dimensions: Record<ComparisonKey, string>
    postdot: Record<ComparisonKey, ComparisonValue>
    items: typeof englishAlternatives
}

function buildTexts(texts: AlternativesTexts): LocalizedAlternatives {
    const groups = comparisonGroups.map((group, index) => ({
        title: texts.groupTitles[index] ?? group.title,
        keys: [...group.keys] as ComparisonKey[],
    }))
    const postdot = Object.fromEntries(
        Object.entries(englishPostdot).map(([key, cell]) => [
            key,
            { ...cell, text: texts.postdotTexts[key as ComparisonKey] ?? cell.text },
        ])
    ) as Record<ComparisonKey, ComparisonValue>
    const items = englishAlternatives.map(item => {
        const t = texts.alternatives[item.slug]
        if (!t) return item
        return {
            ...item,
            angle: t.angle,
            summary: t.summary,
            postdotFit: [...t.postdotFit],
            otherFit: [...t.otherFit],
            values: Object.fromEntries(
                Object.entries(item.values).map(([key, cells]) => [
                    key,
                    cells.map((cell, index) => ({
                        ...cell,
                        text: t.values[key as ComparisonKey]?.[index] ?? cell.text,
                    })),
                ])
            ) as typeof item.values,
        }
    })
    return { groups, dimensions: texts.dimensions, postdot, items }
}

const pending = new Map<DocsLanguage, Promise<LocalizedAlternatives>>()
const loaded = new Map<DocsLanguage, LocalizedAlternatives>()
const loadedTexts = new Map<DocsLanguage, AlternativesTexts>()

function bundleOf(locale: DocsLanguage): Promise<LocalizedAlternatives> {
    const cached = pending.get(locale)
    if (cached) return cached
    const promise = loaders[locale]().then(module => {
        loadedTexts.set(locale, module.default)
        const built = buildTexts(module.default)
        loaded.set(locale, built)
        return built
    })
    promise.catch(() => {
        if (pending.get(locale) === promise) pending.delete(locale)
    })
    pending.set(locale, promise)
    return promise
}

/** Fetches the comparison texts of a locale, without rendering anything. */
export function preloadAlternatives(locale: DocsLanguage): Promise<LocalizedAlternatives> {
    return bundleOf(locale)
}

/** The comparison of a locale, suspending until its chunk is in memory. */
export function useAlternatives(locale: DocsLanguage): LocalizedAlternatives {
    return use(bundleOf(locale))
}

/** The comparison of a locale already in memory, or `undefined` before its chunk loads. */
export function peekAlternatives(locale: DocsLanguage): LocalizedAlternatives | undefined {
    return loaded.get(locale)
}

/** The raw texts of a locale already in memory (parity checks). */
export function peekAlternativesTexts(locale: DocsLanguage): AlternativesTexts | undefined {
    return loadedTexts.get(locale)
}

/** The texts a locale carries, for the parity check in `check-i18n.ts`. */
export function preloadAlternativesTexts(locale: DocsLanguage): Promise<AlternativesTexts> {
    return loaders[locale]().then(module => {
        loadedTexts.set(locale, module.default)
        return module.default
    })
}

export { englishDimensions }

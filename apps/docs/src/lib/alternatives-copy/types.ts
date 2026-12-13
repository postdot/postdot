import type { ComparisonKey } from '../alternatives'

/**
 * Translated comparison texts of one language. Sources, slugs, names,
 * columns and dimension keys stay in `alternatives.ts` (English, shared);
 * only the words a reader sees live here, one module per language loaded
 * on demand (see `index.ts`), so no chunk ever bundles every language.
 */
export interface AlternativeTexts {
    angle: string
    summary: string
    postdotFit: string[]
    otherFit: string[]
    /** Cell texts per dimension, in the same order as the editions. */
    values: Record<ComparisonKey, string[]>
}

export interface AlternativesTexts {
    groupTitles: string[]
    dimensions: Record<ComparisonKey, string>
    postdotTexts: Record<ComparisonKey, string>
    alternatives: Record<string, AlternativeTexts>
}

/**
 * Where each network keeps its own "made with AI" label in a channel's content. The label is
 * the author's statement: nothing in Postdot sets it.
 */
const aiLabelPaths = ['/isAigc', '/isAiGenerated', '/madeWithAi', '/containsSyntheticMedia']

/** Whether this field is a network's "made with AI" label. */
export function isAiLabelPath(path: string): boolean {
    return aiLabelPaths.includes(path)
}

/** Whether the media library says that Postdot generated this file. */
export function isAiGeneratedMedia(asset: {
    readonly generationKind?: string | null
    readonly generation?: { readonly origin?: string } | null
}): boolean {
    return asset.generationKind === 'ai' || asset.generation?.origin === 'ai-generated'
}

/**
 * Whether to remind the author of the label: a generated file is attached and they have not
 * answered yet. An answer, yes or no, ends the reminder.
 */
export function remindsOfAiLabel(
    path: string,
    value: unknown,
    media: readonly Parameters<typeof isAiGeneratedMedia>[0][]
): boolean {
    return isAiLabelPath(path) && typeof value !== 'boolean' && media.some(isAiGeneratedMedia)
}

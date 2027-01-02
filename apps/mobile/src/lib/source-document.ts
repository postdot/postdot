const PAGE_MARKER = /<!--\s*page\s+\d+\s*-->\r?\n?/gu

/** Remove internal PDF page comment markers before rendering a source body. */
export const stripSourcePageMarkers = (text: string): string => text.replace(PAGE_MARKER, '')

export interface SourceDocumentSlice {
    readonly before: string
    readonly passage: string
    readonly after: string
}

/**
 * Slice a source document at raw server offsets first (so offsets remain accurate
 * when internal page markers precede the passage), then strip page markers from
 * each rendered segment.
 */
export function prepareSourceDocument(
    body: string,
    offset?: number,
    length?: number
):
    | { readonly body: string; readonly slice: null }
    | { readonly body: string; readonly slice: SourceDocumentSlice } {
    if (offset !== undefined && offset >= 0 && offset < body.length) {
        const end = offset + (length ?? 0)
        return {
            body: stripSourcePageMarkers(body),
            slice: {
                before: stripSourcePageMarkers(body.slice(0, offset)),
                passage: stripSourcePageMarkers(body.slice(offset, end)),
                after: stripSourcePageMarkers(body.slice(end)),
            },
        }
    }
    return { body: stripSourcePageMarkers(body), slice: null }
}

import { api } from '@/lib/api'

type Publications = Awaited<ReturnType<typeof api.listPublications>>['publications']
interface TimeRange {
    readonly from: number
    readonly to: number
}

/** How many parts of a busy window are read at once: the browser opens six connections. */
const PARALLEL_SLICES = 6

/**
 * Every publication of a calendar window. One page answers most projects; a busy window is cut in
 * slices read side by side, so its time is that of the fullest slice and not of the whole chain.
 */
export async function loadCalendarPublications(
    projectId: string,
    range: TimeRange,
    campaignId?: string
): Promise<Publications> {
    const read = (part: TimeRange, cursor?: string) =>
        api.listPublications(projectId, {
            cursor,
            from: part.from,
            limit: 100,
            to: part.to,
            campaignId,
            // The calendar's counts come from the project's first page. Skipping the counts
            // read saves a scan of the whole filtered set on every page.
            includeSummary: false,
        })
    const first = await read(range)
    if (first.nextCursor === null) return first.publications

    const slices = await Promise.all(
        sliceRange(range, PARALLEL_SLICES).map(async part => {
            const found: Publications = []
            let cursor: string | undefined
            do {
                const page = await read(part, cursor)
                found.push(...page.publications)
                cursor = page.nextCursor ?? undefined
            } while (cursor !== undefined)
            return found
        })
    )
    return slices.flat()
}

/** Half-open and touching, like the range itself: nothing is read twice or missed. */
export function sliceRange({ from, to }: TimeRange, count: number): TimeRange[] {
    const edges = Array.from({ length: count + 1 }, (_, index) =>
        Math.round(from + ((to - from) * index) / count)
    )
    return edges.slice(1).map((edge, index) => ({ from: edges[index]!, to: edge }))
}

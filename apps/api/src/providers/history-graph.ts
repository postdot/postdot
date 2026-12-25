import {
    historyInvalid,
    historyJson,
    historyList,
    historyReconnect,
    historyRecord,
    historyText,
    type HistoryFailure,
    type HistoryRequest,
} from './history-contract'

/** What an error of Meta's Graph means here: https://developers.facebook.com/docs/graph-api/guides/error-handling */
function refusal(body: unknown, cursor: string | null): HistoryFailure | null {
    const error = historyRecord(historyRecord(body)?.error)
    const code = Number(error?.code ?? NaN)
    if (code === 190 || code === 102) return historyReconnect
    if (code === 10 || (code >= 200 && code < 300))
        return { kind: 'refused', problem: 'missing_permission' }
    if ([4, 17, 32, 613].includes(code) || (code >= 80_000 && code < 80_100))
        return { kind: 'pause', until: null }
    // A cursor lives as long as the item it points at.
    return code === 100 && cursor !== null ? { kind: 'cursor_lost' } : null
}

/** One page of an edge of Meta's Graph, for Threads, Instagram and Facebook. */
export async function readGraphPage(
    input: HistoryRequest,
    edge: string,
    token: string,
    fields: string
): Promise<
    | {
          readonly kind: 'items'
          readonly items: Record<string, unknown>[]
          readonly cursor: string | null
      }
    | HistoryFailure
> {
    const url = new URL(edge)
    url.searchParams.set('fields', fields)
    url.searchParams.set('limit', String(input.limit))
    if (input.cursor !== null) url.searchParams.set('after', input.cursor)
    if (input.since !== null) url.searchParams.set('since', String(Math.floor(input.since / 1_000)))
    const answer = await historyJson(input, url, { headers: { authorization: `Bearer ${token}` } })
    if (answer.kind !== 'json') return refusal(answer.body, input.cursor) ?? answer
    const body = historyRecord(answer.body)
    if (body === null || !Array.isArray(body.data)) return historyInvalid
    const paging = historyRecord(body.paging)
    const after = historyText(historyRecord(paging?.cursors)?.after)
    return {
        kind: 'items',
        items: historyList(body.data),
        // `next` is there only when another page is.
        cursor: historyText(paging?.next) === '' || after === '' ? null : after,
    }
}

export type YouTubeRequestFailure =
    | { kind: 'rejected'; reason: 'authentication' | 'forbidden' | 'invalid-request' }
    | {
          kind: 'throttled'
          reason: 'quota-exceeded' | 'rate-limited' | 'upload-limit-exceeded'
          retryAfterMs?: number
      }
    | { kind: 'unconfirmed'; retryAfterMs?: number }

export function retryHint(response: Response | null): { retryAfterMs?: number } {
    const value = response?.headers.get('retry-after')
    if (!value) return {}
    const milliseconds = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now()
    return Number.isSafeInteger(milliseconds) ? { retryAfterMs: Math.max(0, milliseconds) } : {}
}

async function readErrorReasons(response: Response): Promise<unknown[]> {
    const reader = response.body?.getReader()
    if (!reader) return []
    const buffer = new Uint8Array(16 * 1024)
    let size = 0
    try {
        for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            if (value.byteLength > buffer.byteLength - size) return []
            buffer.set(value, size)
            size += value.byteLength
        }
        const data = JSON.parse(new TextDecoder().decode(buffer.subarray(0, size))) as {
            error?: { errors?: { reason?: unknown }[] }
        } | null
        const errors = data?.error?.errors
        return Array.isArray(errors) ? errors.map(entry => entry?.reason) : []
    } catch {
        return []
    } finally {
        await reader.cancel().catch(() => undefined)
        reader.releaseLock()
    }
}

export async function requestFailure(response: Response | null): Promise<YouTubeRequestFailure> {
    const status = response?.status
    const hint = retryHint(response)
    if (response && (status === 400 || status === 403)) {
        const reasons = await readErrorReasons(response)
        if (reasons.includes('quotaExceeded') || reasons.includes('dailyLimitExceeded')) {
            return { kind: 'throttled', reason: 'quota-exceeded', ...hint }
        }
        if (reasons.includes('rateLimitExceeded') || reasons.includes('userRateLimitExceeded')) {
            return { kind: 'throttled', reason: 'rate-limited', ...hint }
        }
        if (reasons.includes('uploadLimitExceeded')) {
            return { kind: 'throttled', reason: 'upload-limit-exceeded', ...hint }
        }
        return { kind: 'rejected', reason: status === 400 ? 'invalid-request' : 'forbidden' }
    }
    if (!response?.bodyUsed) await response?.body?.cancel().catch(() => undefined)
    if (status === 401) return { kind: 'rejected', reason: 'authentication' }
    if (status === 429) return { kind: 'throttled', reason: 'rate-limited', ...hint }
    return { kind: 'unconfirmed', ...hint }
}

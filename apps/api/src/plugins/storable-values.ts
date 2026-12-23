import { Elysia } from 'elysia'

export class UnstorableValueError extends Error {}

/**
 * Whether a request holds a value no database column can keep: the null character, which
 * PostgreSQL refuses and SQLite cuts a text at, or a whole number past the exact range.
 * Both are mistakes of the caller. Files and streams are not looked at.
 */
export function holdsUnstorableValue(value: unknown): boolean {
    const waiting: unknown[] = [value]
    while (waiting.length > 0) {
        const next = waiting.pop()
        if (typeof next === 'string') {
            if (next.includes('\u0000')) return true
        } else if (typeof next === 'number') {
            if (Number.isInteger(next) && !Number.isSafeInteger(next)) return true
        } else if (Array.isArray(next)) {
            for (const item of next) waiting.push(item)
        } else if (next !== null && typeof next === 'object') {
            if (
                next instanceof Blob ||
                next instanceof ArrayBuffer ||
                ArrayBuffer.isView(next) ||
                next instanceof ReadableStream
            )
                continue
            for (const [key, item] of Object.entries(next)) waiting.push(key, item)
        }
    }
    return false
}

export function createStorableValues() {
    return new Elysia({ name: 'postdot-storable-values' }).onTransform(
        'global',
        ({ body, params, query }) => {
            if ([body, params, query].some(holdsUnstorableValue)) throw new UnstorableValueError()
        }
    )
}

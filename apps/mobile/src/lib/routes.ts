import type { PostdotClient } from '@postdot/client'

import { parseApiError, unwrap } from './api'

/** What a route answers. */
export interface Answer<T> {
    readonly data: T | null
    readonly error: unknown
    readonly status: number
}

export type Call<T, Body = undefined> = Body extends undefined
    ? () => Promise<Answer<T>>
    : (body: Body) => Promise<Answer<T>>

/**
 * The routes the shared client type leaves out, as `Routes` declares them. The client builds an
 * address out of any name, so only the types are missing.
 */
export const routesOf = <Routes>(client: PostdotClient): Routes => client.api as unknown as Routes

export const read = <T>(answer: Answer<T>): T => unwrap(answer)

/** For a route whose answer says nothing more than that it is done. */
export function settled({ error, status }: Answer<unknown>): void {
    if (error !== null) throw parseApiError(status, error)
}

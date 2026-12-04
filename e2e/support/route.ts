import type { APIResponse, Route } from '@playwright/test'

type Json = Awaited<ReturnType<APIResponse['json']>>

/**
 * The page aborts a read it no longer needs (a refetch replaces it, the test ends), and
 * Playwright then disposes the fetched response. Nobody waits for that answer any more, so
 * the handler stops instead of failing the test.
 */
function isAbandoned(error: unknown) {
    return /disposed|closed|ended/i.test(String(error))
}

/**
 * Answers an intercepted request with the real server response after `edit` changed its JSON
 * body. Use it for every spec that fakes part of a real response, so a refetch that aborts the
 * request never turns into a failure.
 */
export async function fulfillEditedJson(
    route: Route,
    edit: (body: Json, response: APIResponse) => Json | void | Promise<Json | void>
): Promise<void> {
    let response: APIResponse
    let body: Json
    try {
        response = await route.fetch()
        body = await response.json()
    } catch (error) {
        if (isAbandoned(error)) return
        throw error
    }
    const edited = await edit(body, response)
    try {
        await route.fulfill({ response, json: edited === undefined ? body : edited })
    } catch (error) {
        if (!isAbandoned(error)) throw error
    }
}

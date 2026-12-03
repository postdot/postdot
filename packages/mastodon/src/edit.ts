import {
    readRemoteEditResponse,
    type RemoteEditOutcome,
    type RemoteEditRequest,
} from '@postdot/core'

import { MASTODON_POLL_LIMITS } from './poll'

/** The parts of a published status that a Mastodon edit replaces unless they are sent again. */
export interface MastodonEditableStatus {
    readonly mediaIds: readonly string[]
    readonly sensitive: boolean
    readonly spoilerText: string
    readonly poll: {
        readonly options: readonly string[]
        readonly multiple: boolean
        readonly expiresAt: number | null
        readonly expired: boolean
    } | null
}

type Failure = Extract<RemoteEditOutcome, { readonly code: string }>

function failure(code: string, message: string): Failure {
    return { state: 'failed', code, message }
}

export function mastodonStatusUrl(origin: string, id: string) {
    return `${origin}/api/v1/statuses/${encodeURIComponent(id)}`
}

/**
 * Read the live status before editing it. Mastodon's edit endpoint passes every attribute to its
 * update service, so an omitted `media_ids`, `poll` or `spoiler_text` removes the attachments,
 * the poll and the content warning.
 */
export async function readMastodonEditableStatus(
    origin: string,
    id: string,
    token: string,
    fetcher: (input: string, init?: RequestInit) => Promise<Response>
): Promise<MastodonEditableStatus | Failure> {
    const response = await fetcher(mastodonStatusUrl(origin, id), {
        method: 'GET',
        headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
        redirect: 'manual',
    })
    if (response.status === 401)
        return failure('authentication_required', 'Reconnect the channel before editing this post')
    if (response.status === 404)
        return failure(
            'remote_post_not_found',
            'The platform could not find this post for the connected account'
        )
    if (response.status === 429)
        return failure('rate_limited', 'The platform is limiting edits. Try again later')
    const body = response.ok ? await readRemoteEditResponse(response) : {}
    if (body.id !== id)
        return failure(
            'preparation_failed',
            'Mastodon did not return the published post. Try again later'
        )
    const media = Array.isArray(body.media_attachments) ? body.media_attachments : []
    const mediaIds = media.flatMap(item =>
        typeof item === 'object' && item !== null && typeof item.id === 'string' ? [item.id] : []
    )
    const poll = body.poll
    let editablePoll: MastodonEditableStatus['poll'] = null
    if (typeof poll === 'object' && poll !== null) {
        const value = poll as Record<string, unknown>
        const options = Array.isArray(value.options)
            ? value.options.flatMap(option =>
                  typeof option === 'object' &&
                  option !== null &&
                  typeof (option as { title?: unknown }).title === 'string'
                      ? [(option as { title: string }).title]
                      : []
              )
            : []
        const expiresAt =
            typeof value.expires_at === 'string' ? Date.parse(value.expires_at) : Number.NaN
        editablePoll = {
            options,
            multiple: value.multiple === true,
            expiresAt: Number.isFinite(expiresAt) ? expiresAt : null,
            expired: value.expired === true,
        }
    }
    return {
        mediaIds,
        sensitive: body.sensitive === true,
        spoilerText: typeof body.spoiler_text === 'string' ? body.spoiler_text : '',
        poll: editablePoll,
    }
}

export function mastodonEditRequest(
    origin: string,
    id: string,
    token: string,
    text: string,
    current: MastodonEditableStatus,
    options: { readonly now: number; readonly hideTotals?: boolean }
): RemoteEditRequest | Failure {
    let poll: Record<string, unknown> | undefined
    if (current.poll) {
        // Resending the same options and choice mode keeps the votes; the closing time is kept by
        // sending the remaining duration, which Mastodon accepts only above its minimum.
        const remaining =
            current.poll.expiresAt === null
                ? Number.NaN
                : Math.floor((current.poll.expiresAt - options.now) / 1000)
        if (
            current.poll.expired ||
            current.poll.options.length < 2 ||
            !Number.isSafeInteger(remaining) ||
            remaining < MASTODON_POLL_LIMITS.minExpiration
        ) {
            return failure(
                'edit_not_allowed',
                'Mastodon would reopen or remove this poll. Edit the post on Mastodon instead'
            )
        }
        poll = {
            options: current.poll.options,
            expires_in: remaining,
            multiple: current.poll.multiple,
            hide_totals: options.hideTotals === true,
        }
    }
    if (!text.trim() && current.mediaIds.length === 0)
        return failure('invalid_content', 'Enter the new text for this post')
    return {
        url: mastodonStatusUrl(origin, id),
        method: 'PUT',
        headers: { authorization: `Bearer ${token}` },
        // Mastodon replaces media, poll and content warning on every edit, so send them unchanged.
        body: {
            status: text,
            media_ids: current.mediaIds,
            sensitive: current.sensitive,
            spoiler_text: current.spoilerText,
            ...(poll ? { poll } : {}),
        },
        confirm: async response => (await readRemoteEditResponse(response)).id === id,
    }
}

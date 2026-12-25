import { normalizeMastodonInstanceOrigin } from '@postdot/mastodon'

import { historyDate, historyList, historyRecord, historyText } from '../history-contract'
import { statusCounts, statusesReader } from '../history-statuses'

/** What was asked in a poll, in the words of the composer. */
function readPoll(value: unknown, publishedAt: number | null) {
    const poll = historyRecord(value)
    const options = historyList(poll?.options).map(option => historyText(option.title))
    const end = historyDate(poll?.expires_at)
    return poll === null || options.length < 2 || end === null || publishedAt === null
        ? {}
        : {
              poll: {
                  options,
                  expiresIn: Math.max(300, Math.round((end - publishedAt) / 1_000)),
                  multiple: poll.multiple === true,
              },
          }
}

/** https://docs.joinmastodon.org/methods/accounts/#statuses and /entities/Status/ */
export const mastodonHistory = statusesReader({
    id: 'mastodon',
    provenance: 'mastodon.api.status.counts',
    normalizeOrigin: normalizeMastodonInstanceOrigin,
    readsPrivate: scopes => scopes.includes('read') || scopes.includes('read:statuses'),
    more(status, origin) {
        const language = historyText(status.language)
        const visibility = historyText(status.visibility)
        const warning = historyText(status.spoiler_text).trim()
        return {
            options: {
                ...(visibility === '' ? {} : { visibility }),
                ...(typeof status.sensitive === 'boolean' ? { sensitive: status.sensitive } : {}),
                ...(warning === '' ? {} : { spoilerText: warning }),
                ...(language.length < 2 ? {} : { language }),
                ...readPoll(status.poll, historyDate(status.created_at)),
            },
            metrics: statusCounts(status),
            metricsSubject: `${origin}/api/v1/statuses/${historyText(status.id)}`,
        }
    },
})

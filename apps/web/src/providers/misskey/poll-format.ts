import { formatMessageNumber } from '@/lib/message-number'
import * as m from '@/paraglide/messages.js'

/** Format a Misskey poll duration given in milliseconds. */
export function misskeyPollDuration(milliseconds: number): string {
    const seconds = Math.round(milliseconds / 1000)
    if (seconds === 86400) return m.poll_one_day()
    if (seconds === 3600) return m.poll_one_hour()
    if (seconds % 86400 === 0) return m.poll_days({ count: formatMessageNumber(seconds / 86400) })
    if (seconds % 3600 === 0) return m.poll_hours({ count: formatMessageNumber(seconds / 3600) })
    if (seconds % 60 === 0) return m.poll_minutes({ count: formatMessageNumber(seconds / 60) })
    return m.poll_seconds({ count: formatMessageNumber(seconds) })
}

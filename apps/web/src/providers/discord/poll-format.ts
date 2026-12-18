import { formatMessageNumber } from '@/lib/message-number'
import * as m from '@/paraglide/messages.js'

/** Format a Discord poll duration given in hours. */
export function discordPollDuration(hours: number): string {
    if (hours === 24) return m.poll_one_day()
    if (hours === 1) return m.poll_one_hour()
    if (hours % 24 === 0) return m.poll_days({ count: formatMessageNumber(hours / 24) })
    return m.poll_hours({ count: formatMessageNumber(hours) })
}

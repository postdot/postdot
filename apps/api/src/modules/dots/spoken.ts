// cspell:ignore alle
import { formatAssistantLocalTime } from '@postdot/core'

/**
 * Tools speak in exact moments, "2026-12-30 15:21". People do not: what a bot writes to them is put
 * the way they would say it, whatever the model copied.
 */

const written =
    /(?<![\p{L}\p{N}_/=.-])(\d{4})-(\d{2})-(\d{2})(?:(?:T|,? (?:(?:à|at|um|a las|alle|às|om|o) )?)(\d{2}):(\d{2}))?(?![\p{L}\p{N}_/-])/gu

const day = 86_400_000

/** "15 h 21" in French; the short time of the language elsewhere. */
function clockOf(at: number, locale: string): string {
    if (!locale.startsWith('fr'))
        return new Intl.DateTimeFormat(locale, { timeStyle: 'short', timeZone: 'UTC' }).format(at)
    const [hour, minute] = new Date(at).toISOString().slice(11, 16).split(':')
    return `${Number(hour)}\u00A0h${minute === '00' ? '' : `\u00A0${minute}`}`
}

/** The exact dates and times of a text, as one says them on that day. */
export function spokenTimes(
    text: string,
    language: string | null,
    timeZone: string,
    now: number
): string {
    const locale = language === 'pt' ? 'pt-BR' : (language ?? 'en')
    const today = Date.parse(`${formatAssistantLocalTime(now, timeZone).slice(0, 10)}T00:00:00Z`)
    return text.replace(written, (whole: string, ...found: (string | undefined)[]) => {
        const [year, month, date, hour, minute] = found
        const at = Date.parse(`${year}-${month}-${date}T${hour ?? '00'}:${minute ?? '00'}:00Z`)
        if (Number.isNaN(at) || new Date(at).getUTCDate() !== Number(date)) return whole
        const timed = hour !== undefined
        const distance = at - today
        if (distance >= 0 && distance < day)
            return timed
                ? clockOf(at, locale)
                : new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(0, 'day')
        const spoken = new Intl.DateTimeFormat(locale, {
            weekday: 'long',
            day: 'numeric',
            month: 'long',
            ...(Math.abs(distance) < 180 * day ? {} : { year: 'numeric' }),
            timeZone: 'UTC',
        }).format(at)
        return timed ? `${spoken}, ${clockOf(at, locale)}` : spoken
    })
}

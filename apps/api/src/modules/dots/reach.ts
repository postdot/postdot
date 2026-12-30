import type { DotLifeStore, DotRecord, DotStore, PersonalNotificationStore } from '@postdot/db'

import { mobileChannelId } from '../notifications/channels/mobile-adapter'
import type { PersonalNotificationSender } from '../notifications/personal-sender'
import { plain, shorten } from './text'
import { dotNotice, reminderText } from './words'

/**
 * Takes what a dot said by itself to the person: the phone, email, ntfy or Telegram, as they set up
 * their alerts. A message leaves once: one that was on its way when the server stopped is not sent
 * again, and one they already answered in Postdot does not ring.
 */

const attemptsMax = 3
const retryAfter = 5 * 60_000

/** Where the conversation opens. */
export const dotPath = (dotId: string, lineId: number) =>
    `/dashboard/bots/${encodeURIComponent(dotId)}?line=${lineId}`

export function createDotReach(options: {
    readonly store: Pick<DotStore, 'read'>
    readonly life: DotLifeStore
    readonly notifications: Pick<PersonalNotificationStore, 'getSettings' | 'resolveUserLanguage'>
    readonly sender: Pick<PersonalNotificationSender, 'sendMessage'>
    readonly now?: () => number
    readonly onError?: (error: unknown) => void
}) {
    const { life, notifications } = options
    const now = options.now ?? Date.now

    /**
     * The channels that are set up, and where the person lets some alert through. A phone needs no
     * alert besides: it is only set up once its person said yes to notifications on it.
     */
    async function channelsOf(dot: DotRecord): Promise<readonly string[]> {
        const settings = await notifications.getSettings(dot.userId)
        return settings.channels
            .filter(item => item.configured)
            .map(item => item.channel)
            .filter(channel =>
                dot.channels === null
                    ? channel === mobileChannelId ||
                      settings.preferences.some(item => item.channel === channel && item.enabled)
                    : dot.channels.includes(channel)
            )
    }

    let passing: Promise<void> | undefined
    async function pass(): Promise<void> {
        for (const item of await life.dueDeliveries(now())) {
            const dot = await options.store.read(item.dotId)
            const line = await life.line(item.dotId, item.lineId)
            if (dot === null || line === null || !(await life.claimDelivery(item))) continue
            if (dot.answeredAt > line.saidAt || dot.readLineId >= line.id) {
                await life.settleDelivery(item, 'read')
                continue
            }
            const locale = (await notifications.resolveUserLanguage(dot.userId)) ?? dot.language
            const text =
                line.kind === 'notice'
                    ? dotNotice(line.text, dot.name, locale)
                    : line.cause?.startsWith('{"kind":"reminder"')
                      ? reminderText(plain(line.text), locale)
                      : plain(line.text)
            const outcome = await options.sender
                .sendMessage(dot.userId, item.channel, {
                    title: dot.name,
                    body: shorten(text, 600),
                    urlPath: dotPath(dot.id, line.id),
                    kind: 'dot_message',
                    eventId: `${dot.id}:${line.id}`,
                    face: dot.face,
                })
                .catch((error: unknown) => {
                    options.onError?.(error)
                    return {
                        type: 'permanent_failure' as const,
                        errorMessage: 'The message could not leave',
                    }
                })
            if (outcome.type === 'published') await life.settleDelivery(item, 'sent')
            else if (outcome.type === 'retryable_failure' && item.attempts + 1 < attemptsMax)
                await life.settleDelivery(item, 'pending', outcome.errorMessage, now() + retryAfter)
            else await life.settleDelivery(item, 'failed', outcome.errorMessage)
        }
    }
    const run = () =>
        (passing ??= pass().finally(() => {
            passing = undefined
        }))

    return {
        async reach(dot: DotRecord, lineId: number, at: number): Promise<void> {
            await life.deliver(dot.id, lineId, await channelsOf(dot), at)
            if (at <= now()) void run().catch(error => options.onError?.(error))
        },
        rings: channelsOf,
        pass: run,
    }
}

export type DotReach = ReturnType<typeof createDotReach>

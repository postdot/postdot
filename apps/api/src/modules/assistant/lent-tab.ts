import {
    refusesScripts,
    type LentTabAnswer,
    type LentTabOrder,
    type LentTabRefusal,
} from '@postdot/core/assistant-browser'

/**
 * The tab a person lends from their own browser (SPEC-031, step 3). The extension asks for the next
 * order and answers it with its following request, so nothing here reaches out to a browser.
 *
 * Everything is in memory: a restart ends the loan, and an order is never delivered twice.
 */

/** Who lent the tab, and through which connection. */
export interface LentTabHolder {
    readonly userId: string
    readonly connectionId: string
    /** The projects the connection was approved for; null for all. */
    readonly projectIds: readonly string[] | null
}

export interface LentTabView {
    readonly origin: string
    readonly title: string
    readonly lentAt: number
}

export interface LentTabReport {
    readonly orderId: string
    readonly answer?: LentTabAnswer
    readonly refusal?: LentTabRefusal
}

export class LentTabError extends Error {}

const refusalWords: Readonly<Record<LentTabRefusal, string>> = {
    needs_approval:
        'Not done: this would press a control that needs the person’s approval, and none was given. Read the tab again, then use tab_submit.',
    changed:
        'Not done: the control changed after the person approved it. Read the tab again, then ask again.',
    not_found: 'Not done: there is no such control on the page now. Read the tab again.',
    person_active:
        'Not done: the person is using the tab right now. Wait a moment, then try again.',
    other_site:
        'Not done: this leads to another site, and the person lent only this one. Give them the address instead.',
    private_field:
        'Not done: passwords, codes and payment details are for the person. Ask them to fill this field themselves.',
    not_a_field: 'Not done: this control takes no such value.',
    not_in_front:
        'Not done: a screenshot needs the lent tab to be in front. Use tab_read, or ask the person to show the tab.',
    failed: 'The tab could not do this. Read it to see where things stand.',
}

const notLent =
    'Not done: no tab is lent. The person opens a page to you by pressing the Postdot icon of their browser on it, and allowing that site.'

interface Pending {
    readonly order: LentTabOrder
    delivered: boolean
    readonly settle: (outcome: LentTabAnswer | Error) => void
}

interface Loan {
    readonly id: string
    readonly holder: LentTabHolder
    readonly origin: string
    title: string
    readonly lentAt: number
    /** When the extension last asked for an order. */
    seenAt: number
    /** When the Assistant last used the tab. */
    usedAt: number
    /** The conversation at work in the tab. */
    conversationId: string | null
    pending: Pending | null
    /** The request of the extension that waits for an order. */
    waiting: ((order: LentTabOrder | null) => void) | null
    last: Promise<unknown>
}

export interface LentTabsOptions {
    readonly enabled: () => Promise<boolean>
    readonly now?: () => number
    /** How long a request of the extension waits for an order. */
    readonly pollMs?: number
    /** How long an order waits for the extension to come and take it. */
    readonly pickUpMs?: number
    readonly orderMs?: number
}

/** A browser that has not asked for so long is closed, asleep or away from the network. */
const goneMs = 40_000
const unusedMs = 30 * 60_000
/** A conversation that waits for an approval keeps the tab this long. */
const heldMs = 5 * 60_000

export function lentOrigin(address: string): string | null {
    try {
        const url = new URL(address)
        const web = url.protocol === 'https:' || url.protocol === 'http:'
        return web && !refusesScripts(url.href) ? url.origin : null
    } catch {
        return null
    }
}

export function createLentTabs(options: LentTabsOptions) {
    const now = options.now ?? Date.now
    const pollMs = options.pollMs ?? 20_000
    const pickUpMs = options.pickUpMs ?? 8_000
    const orderMs = options.orderMs ?? 30_000
    /** One tab for each person. */
    const loans = new Map<string, Loan>()

    function finish(loan: Loan) {
        if (loans.get(loan.holder.userId) === loan) loans.delete(loan.holder.userId)
        loan.pending?.settle(new LentTabError('Not done: the person took their tab back.'))
        loan.waiting?.(null)
    }

    async function live(userId: string): Promise<Loan | null> {
        const loan = loans.get(userId)
        if (loan === undefined) return null
        if (now() - loan.usedAt <= unusedMs && (await options.enabled())) return loan
        finish(loan)
        return null
    }

    const present = (loan: Loan) =>
        loan.waiting !== null || loan.pending?.delivered === true || now() - loan.seenAt <= goneMs

    function deliver(loan: Loan) {
        const { pending, waiting } = loan
        if (pending === null || pending.delivered || waiting === null) return
        pending.delivered = true
        waiting(pending.order)
    }

    function send(loan: Loan, order: LentTabOrder): Promise<LentTabAnswer> {
        return new Promise((resolve, reject) => {
            const settle = (outcome: LentTabAnswer | Error) => {
                clearTimeout(pickUp)
                clearTimeout(finished)
                if (loan.pending === pending) loan.pending = null
                if (outcome instanceof Error) reject(outcome)
                else resolve(outcome)
            }
            const pending: Pending = { order, delivered: false, settle }
            const pickUp = setTimeout(() => {
                if (!pending.delivered)
                    settle(
                        new LentTabError(
                            'Not done: the person’s browser does not answer. It may be closed or asleep.'
                        )
                    )
            }, pickUpMs)
            const finished = setTimeout(
                () =>
                    settle(
                        new LentTabError(
                            'The person’s browser did not say what happened. It may have been done: read the tab before trying again.'
                        )
                    ),
                pickUpMs + orderMs
            )
            loan.pending = pending
            deliver(loan)
        })
    }

    return {
        enabled: options.enabled,

        lend(holder: LentTabHolder, page: { readonly url: string; readonly title: string }) {
            const origin = lentOrigin(page.url)
            if (origin === null) return null
            const previous = loans.get(holder.userId)
            if (previous !== undefined) finish(previous)
            const at = now()
            const loan: Loan = {
                id: crypto.randomUUID(),
                holder,
                origin,
                title: page.title,
                lentAt: at,
                seenAt: at,
                usedAt: at,
                conversationId: null,
                pending: null,
                waiting: null,
                last: Promise.resolve(),
            }
            loans.set(holder.userId, loan)
            return { id: loan.id, origin }
        },

        /**
         * Takes the answer to the last order and waits for the next one. Null when the loan is over,
         * `{ order: null }` when nothing came: the extension asks again.
         */
        async next(
            holder: Pick<LentTabHolder, 'userId' | 'connectionId'>,
            id: string,
            report: LentTabReport | undefined,
            signal?: AbortSignal
        ): Promise<{ readonly order: LentTabOrder | null } | null> {
            const loan = await live(holder.userId)
            if (loan?.id !== id || loan.holder.connectionId !== holder.connectionId) return null
            loan.seenAt = now()
            const { pending } = loan
            if (report !== undefined && pending?.delivered && pending.order.id === report.orderId) {
                const { answer, refusal } = report
                if (refusal !== undefined || answer === undefined)
                    pending.settle(new LentTabError(refusalWords[refusal ?? 'failed']))
                else if (lentOrigin(answer.url) !== loan.origin)
                    pending.settle(new LentTabError(refusalWords.failed))
                else {
                    loan.title = answer.title
                    pending.settle(answer)
                }
            }
            loan.waiting?.(null)
            const order = await new Promise<LentTabOrder | null>(resolve => {
                const leave = () => answer(null)
                const answer = (next: LentTabOrder | null) => {
                    clearTimeout(timer)
                    signal?.removeEventListener('abort', leave)
                    if (loan.waiting === answer) loan.waiting = null
                    loan.seenAt = now()
                    resolve(next)
                }
                const timer = setTimeout(leave, pollMs)
                signal?.addEventListener('abort', leave, { once: true })
                loan.waiting = answer
                deliver(loan)
            })
            return loans.get(holder.userId) === loan || order !== null ? { order } : null
        },

        end(userId: string, id?: string): boolean {
            const loan = loans.get(userId)
            if (loan === undefined || (id !== undefined && loan.id !== id)) return false
            finish(loan)
            return true
        },

        async current(userId: string): Promise<LentTabView | null> {
            const loan = await live(userId)
            if (loan === null || !present(loan)) return null
            return { origin: loan.origin, title: loan.title, lentAt: loan.lentAt }
        },

        /** Has the tab carry out one order, for one conversation at a time. */
        async run(
            by: {
                readonly userId: string
                readonly conversationId: string
                /** What the conversation is about; null when it is about no project. */
                readonly projectId: string | null
                /** The site shown on the card the person approved. */
                readonly expectedOrigin?: string
            },
            order: Omit<LentTabOrder, 'id'>
        ): Promise<LentTabAnswer & { readonly origin: string }> {
            const loan = await live(by.userId)
            if (loan === null) throw new LentTabError(notLent)
            const { projectIds } = loan.holder
            if (
                projectIds !== null &&
                [by.projectId, order.media?.projectId].some(
                    id => id !== undefined && id !== null && !projectIds.includes(id)
                )
            )
                throw new LentTabError(
                    'Not done: the person’s browser was not approved for this project.'
                )
            if (by.expectedOrigin !== undefined && by.expectedOrigin !== loan.origin)
                throw new LentTabError(refusalWords.changed)
            if (order.url !== undefined && lentOrigin(order.url) !== loan.origin)
                throw new LentTabError(refusalWords.other_site)
            if (
                loan.conversationId !== null &&
                loan.conversationId !== by.conversationId &&
                now() - loan.usedAt < heldMs
            )
                throw new LentTabError('Not done: another conversation is using the lent tab.')
            loan.conversationId = by.conversationId
            loan.usedAt = now()
            // Orders of one answer go one after the other: there is a single page to act on.
            const turn = loan.last.then(() => {
                if (loans.get(by.userId) !== loan) throw new LentTabError(notLent)
                return send(loan, { ...order, id: crypto.randomUUID() })
            })
            loan.last = turn.catch(() => undefined)
            return { ...(await turn), origin: loan.origin }
        },

        /** The answer of a conversation ended: another one may use the tab. */
        release(userId: string, conversationId: string) {
            const loan = loans.get(userId)
            if (loan?.conversationId === conversationId) loan.conversationId = null
        },
    }
}

export type LentTabs = ReturnType<typeof createLentTabs>

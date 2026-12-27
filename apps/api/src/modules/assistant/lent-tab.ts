import {
    isSamePage,
    type LentTabAnswer,
    type LentTabOrder,
    type LentTabPage,
    type LentTabRefusal,
} from '@postdot/core/assistant-browser'
import type { PageAutonomy } from '@postdot/core/page-actions'

/**
 * The browser a person opens to their Assistant (SPEC-031). The extension asks for the next order
 * and answers it with its following request, so nothing here reaches out to a browser.
 *
 * Everything is in memory: a restart ends it, and an order is never delivered twice.
 */

/** Who lent the tab, and through which connection. */
export interface LentTabHolder {
    readonly userId: string
    readonly connectionId: string
    /** The projects the connection was approved for; null for all. */
    readonly projectIds: readonly string[] | null
}

export interface LentTabView {
    readonly origin: string | null
    readonly title: string
    readonly lentAt: number
}

export interface LentTabReport {
    readonly orderId: string
    readonly answer?: LentTabAnswer
    readonly refusal?: LentTabRefusal
}

export interface LentPage {
    /** Null for a page of the browser itself, or one where the Assistant does not work. */
    readonly url: string | null
    readonly title: string
    /** The person asked for it here: they opened the panel, or pressed a button of it. */
    readonly claim?: boolean
    /** How far the Assistant goes by itself, as chosen in the panel. */
    readonly autonomy?: PageAutonomy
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
    other_site: 'Not done: the page moved to another site meanwhile. Read it again.',
    site_off:
        'Not done: the person has not let you work on this site. The panel beside the page shows them how to allow it. Tell them in one sentence, and do not try another way.',
    payment:
        'Not done: paying is for the person. Leave everything ready and tell them which button is left.',
    moved: 'Not done: the page changed since you decided this. Read it again, then decide again.',
    covered:
        'Not done: something covers this control, such as a dialog or a banner. Read the page again and deal with that first.',
    unsent: 'Not done: leaving this page would lose a text you wrote there and that is still in its field. Send it first. If it may be lost, ask for the same thing again.',
    pdf: 'Not done: this is a PDF, and the browser lets nobody read it for you. Do not try again. Tell the person once, and offer to work from the text if they copy it here.',
    unreadable:
        'Not done: the browser lets nobody read this page for you: a document such as a PDF, or a page it protects. Do not try again. Tell the person once, and offer to work from the text if they copy it here.',
    no_page: 'Not done: no page is open that you can use. Open one with tab_open.',
    private_field:
        'Not done: passwords, codes and payment details are for the person. Ask them to fill this field themselves.',
    not_a_field: 'Not done: this control takes no such value.',
    not_in_front:
        'Not done: a screenshot needs the lent tab to be in front. Use tab_read, or ask the person to show the tab.',
    failed: 'The tab could not do this. Read it to see where things stand.',
}

/** Paying is refused before a card could be shown for it. */
export const lentTabPaymentRefused = refusalWords.payment

const notLent =
    'Not done: the person’s browser is not open to you now. They stopped it, or closed the Postdot panel.'

interface Pending {
    readonly order: LentTabOrder
    delivered: boolean
    readonly settle: (outcome: LentTabAnswer | Error) => void
}

interface Loan {
    readonly id: string
    readonly holder: LentTabHolder
    /** The site of the page in use; null when it is one nobody can act on. */
    origin: string | null
    title: string
    /** The page of the last answer; null when the person went elsewhere since. */
    page: LentTabPage | null
    /** The sites the person opened themselves: writing there is what they expect. */
    readonly opened: Set<string>
    /** Those the Assistant went to first. Looking at one afterwards does not make it the person's. */
    readonly reached: Set<string>
    /** Null when the extension is too old to say it. */
    autonomy: PageAutonomy | null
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

/** What looks at whatever page there is, or leaves it. */
const looking: ReadonlySet<LentTabOrder['action']> = new Set([
    'read',
    'wait',
    'screenshot',
    'switch',
    'open',
])

/** A browser that has not asked for so long is closed, asleep or away from the network. */
const goneMs = 40_000
const unusedMs = 30 * 60_000
/** A conversation that waits for an approval keeps the tab this long. */
const heldMs = 5 * 60_000

export function lentOrigin(address: string | null): string | null {
    if (address === null) return null
    try {
        const url = new URL(address)
        const web = url.protocol === 'https:' || url.protocol === 'http:'
        return web ? url.origin : null
    } catch {
        return null
    }
}

export function createLentTabs(options: LentTabsOptions) {
    const now = options.now ?? Date.now
    const pollMs = options.pollMs ?? 20_000
    const pickUpMs = options.pickUpMs ?? 8_000
    const orderMs = options.orderMs ?? 30_000
    /** One browser for each person. */
    const loans = new Map<string, Loan>()
    /** The last loan of each connection that another browser took over. */
    const takenOver = new Map<string, string>()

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

        /** Opens the browser of the person to their Assistant, on the page in front. */
        lend(holder: LentTabHolder, page: LentPage) {
            const origin = lentOrigin(page.url)
            const previous = loans.get(holder.userId)
            if (previous !== undefined && previous.holder.connectionId !== holder.connectionId) {
                // Without a gesture of the person, a browser never takes the place of another.
                if (page.claim !== true && present(previous)) return null
                takenOver.set(previous.holder.connectionId, previous.id)
            }
            takenOver.delete(holder.connectionId)
            if (previous !== undefined) finish(previous)
            const at = now()
            const loan: Loan = {
                id: crypto.randomUUID(),
                holder,
                origin,
                title: page.title,
                page: null,
                opened: new Set(origin === null ? [] : [origin]),
                reached: new Set(),
                autonomy: page.autonomy ?? null,
                lentAt: at,
                seenAt: at,
                usedAt: at,
                conversationId: null,
                pending: null,
                waiting: null,
                last: Promise.resolve(),
            }
            loans.set(holder.userId, loan)
            return { id: loan.id }
        },

        /** The person went to another page. While the Assistant works, it stays on its own. */
        async show(
            holder: Pick<LentTabHolder, 'userId' | 'connectionId'>,
            id: string,
            page: LentPage
        ): Promise<'shown' | 'working' | null> {
            const loan = await live(holder.userId)
            if (loan?.id !== id || loan.holder.connectionId !== holder.connectionId) return null
            loan.usedAt = now()
            loan.autonomy = page.autonomy ?? loan.autonomy
            if (loan.conversationId !== null) return 'working'
            loan.origin = lentOrigin(page.url)
            loan.title = page.title
            loan.page = null
            if (loan.origin !== null && !loan.reached.has(loan.origin)) loan.opened.add(loan.origin)
            return 'shown'
        },

        /** Whether this loan ended because the person went on in another of their browsers. */
        wentElsewhere: (holder: Pick<LentTabHolder, 'connectionId'>, id: string): boolean =>
            takenOver.get(holder.connectionId) === id,

        /** Whether the person opened this site themselves since the panel is open. */
        openedByPerson: (userId: string, origin: string): boolean =>
            loans.get(userId)?.opened.has(origin) === true,

        /**
         * Takes the answer to the last order and waits for the next one. Null when the loan is over,
         * `{ order: null }` when nothing came: the extension asks again.
         */
        async next(
            holder: Pick<LentTabHolder, 'userId' | 'connectionId'>,
            id: string,
            report: LentTabReport | undefined,
            signal?: AbortSignal,
            autonomy?: PageAutonomy
        ): Promise<{ readonly order: LentTabOrder | null; readonly working: boolean } | null> {
            const loan = await live(holder.userId)
            if (loan?.id !== id || loan.holder.connectionId !== holder.connectionId) return null
            loan.seenAt = now()
            loan.autonomy = autonomy ?? loan.autonomy
            const { pending } = loan
            if (report !== undefined && pending?.delivered && pending.order.id === report.orderId) {
                const { answer, refusal } = report
                if (refusal !== undefined || answer === undefined)
                    pending.settle(new LentTabError(refusalWords[refusal ?? 'failed']))
                else {
                    loan.origin = lentOrigin(answer.url)
                    loan.page =
                        answer.page === undefined ? null : { ...answer.page, url: answer.url }
                    if (loan.origin !== null && !loan.opened.has(loan.origin))
                        loan.reached.add(loan.origin)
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
            return loans.get(holder.userId) === loan || order !== null
                ? { order, working: loan.conversationId !== null }
                : null
        },

        /** The person chose another level. It holds for the next action. */
        choose(
            holder: Pick<LentTabHolder, 'userId' | 'connectionId'>,
            id: string,
            autonomy: PageAutonomy
        ): boolean {
            const loan = loans.get(holder.userId)
            if (loan?.id !== id || loan.holder.connectionId !== holder.connectionId) return false
            loan.autonomy = autonomy
            return true
        },

        /** The level of the browser at work for the person; null when none says one. */
        async autonomy(userId: string, projectId: string): Promise<PageAutonomy | null> {
            const loan = await live(userId)
            if (loan === null || !present(loan)) return null
            const { projectIds } = loan.holder
            return projectIds === null || projectIds.includes(projectId) ? loan.autonomy : null
        },

        /** The level of the loan, whatever the project. */
        level: (userId: string): PageAutonomy | null => loans.get(userId)?.autonomy ?? null,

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
                /** The page this was decided for, when it was looked at before. */
                readonly expectedPage?: LentTabPage
            },
            order: Omit<LentTabOrder, 'id'>
        ): Promise<LentTabAnswer & { readonly origin: string | null }> {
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
            if (order.url !== undefined && lentOrigin(order.url) === null)
                throw new LentTabError('Not done: only http and https addresses can be opened.')
            if (
                loan.conversationId !== null &&
                loan.conversationId !== by.conversationId &&
                now() - loan.usedAt < heldMs
            )
                throw new LentTabError('Not done: another conversation is using the browser.')
            loan.conversationId = by.conversationId
            loan.usedAt = now()
            // Reading is how the Assistant learns of a new page. The rest is about the one it knows.
            const page =
                by.expectedPage ??
                (looking.has(order.action) || loan.page === null ? undefined : loan.page)
            // Orders of one answer go one after the other: there is a single page to act on.
            const turn = loan.last.then(() => {
                if (loans.get(by.userId) !== loan) throw new LentTabError(notLent)
                // An order before this one may have led to another page.
                if (by.expectedOrigin !== undefined && by.expectedOrigin !== loan.origin)
                    throw new LentTabError(refusalWords.changed)
                if (page !== undefined && !isSamePage(page, loan.page))
                    throw new LentTabError(refusalWords.moved)
                return send(loan, {
                    ...order,
                    id: crypto.randomUUID(),
                    ...(page === undefined ? {} : { page }),
                })
            })
            loan.last = turn.catch(() => undefined)
            return { ...(await turn), origin: loan.origin }
        },

        /** The answer of a conversation ended: another one may use the tab. */
        release(userId: string, conversationId: string) {
            const loan = loans.get(userId)
            if (loan?.conversationId !== conversationId) return
            loan.conversationId = null
            // The extension follows the person again, at once.
            loan.waiting?.(null)
        },
    }
}

export type LentTabs = ReturnType<typeof createLentTabs>

import { randomBytes, timingSafeEqual } from 'node:crypto'

export const defaultLeaseTimeoutMs = 120_000
export const defaultConversationLockTimeoutMs = 5 * 60_000
/**
 * Control states kept at most. States are created by ordinary commands
 * and deleted on stream teardown or profile delete, but a state for a
 * profile id that is never torn down would otherwise live forever
 * (issue #394). Eviction only removes idle states: no lease, no
 * conversation lock, not paused.
 */
export const defaultMaxControlStates = 512

export class ControlConflictError extends Error {
    constructor(status, message, code) {
        super(message)
        this.name = 'ControlConflictError'
        this.status = status
        this.code = code
    }
}

function tokensMatch(expected, supplied) {
    if (typeof expected !== 'string' || typeof supplied !== 'string') return false
    const a = Buffer.from(expected)
    const b = Buffer.from(supplied)
    return a.length === b.length && timingSafeEqual(a, b)
}

export function describePageOrigin(rawUrl) {
    if (typeof rawUrl !== 'string' || rawUrl.length === 0) {
        return { url: 'about:blank', origin: 'about:blank', security: 'other' }
    }
    try {
        const parsed = new URL(rawUrl)
        if (parsed.protocol === 'https:') {
            return { url: parsed.href, origin: parsed.origin, security: 'https' }
        }
        if (parsed.protocol === 'http:') {
            return { url: parsed.href, origin: parsed.origin, security: 'http' }
        }
        const origin =
            parsed.origin && parsed.origin !== 'null'
                ? parsed.origin
                : `${parsed.protocol}${parsed.pathname}`
        return { url: parsed.href, origin, security: 'other' }
    } catch {
        return { url: rawUrl, origin: 'about:blank', security: 'other' }
    }
}

export function createProfileControl(options = {}) {
    const now = options.now ?? Date.now
    const leaseTimeoutMs = options.leaseTimeoutMs ?? defaultLeaseTimeoutMs
    const conversationLockTimeoutMs =
        options.conversationLockTimeoutMs ?? defaultConversationLockTimeoutMs
    const maxStates = options.maxStates ?? defaultMaxControlStates

    const states = new Map()

    function getState(id) {
        let state = states.get(id)
        if (!state) {
            while (states.size >= maxStates) {
                let evicted = false
                for (const [candidateId, candidate] of states) {
                    // Reconcile first: a lapsed lease or lock must count
                    // as absent here, or expired states would block
                    // eviction forever while idle ones take the fall.
                    reconcile(candidateId)
                    if (!candidate.lease && !candidate.conversationLock && !candidate.paused) {
                        states.delete(candidateId)
                        evicted = true
                        break
                    }
                }
                if (!evicted) break
            }
            state = {
                lease: null,
                paused: false,
                pauseReason: null,
                conversationLock: null,
                epoch: 0,
            }
            states.set(id, state)
        }
        return state
    }

    // Every control state change bumps the epoch, so an agent command that
    // carries the epoch of an older read fails instead of acting blind.
    function bumpEpoch(state) {
        state.epoch = (state.epoch ?? 0) + 1
        return state.epoch
    }

    function reconcile(id) {
        const state = states.get(id)
        if (!state) return null
        const currentTime = now()
        if (state.lease && currentTime >= state.lease.expiresAt) {
            state.lease = null
            state.paused = true
            state.pauseReason = 'lease_expired'
            bumpEpoch(state)
        }
        if (state.conversationLock && currentTime >= state.conversationLock.expiresAt) {
            state.conversationLock = null
        }
        return state
    }

    function describe(id, caller = {}) {
        const state = reconcile(id)
        const lease = state?.lease ?? null
        const paused = state?.paused ?? false
        const pauseReason = paused ? (state?.pauseReason ?? null) : null
        const conversationLock = state?.conversationLock ?? null
        const ownedByCaller = Boolean(
            lease &&
            caller.clientId &&
            lease.clientId === caller.clientId &&
            (caller.leaseToken === undefined || tokensMatch(lease.token, caller.leaseToken))
        )
        const busyInOtherConversation = Boolean(
            conversationLock &&
            caller.conversationId &&
            conversationLock.conversationId !== caller.conversationId
        )
        return {
            state: lease ? 'taken' : paused ? 'paused' : 'assistant',
            ownedByCaller,
            epoch: state?.epoch ?? 0,
            leaseTimeoutMs,
            leaseExpiresAt: lease ? lease.expiresAt : null,
            pauseReason,
            busy: Boolean(conversationLock),
            busyInOtherConversation,
        }
    }

    function assertLeaseOwner(state, clientId, leaseToken) {
        if (!state.lease) {
            if (state.paused) {
                throw new ControlConflictError(
                    409,
                    'Takeover timed out and the browser is paused.',
                    'BROWSER_PAUSED'
                )
            }
            throw new ControlConflictError(409, 'Take control of the browser first.', 'NOT_TAKEN')
        }
        if (state.lease.clientId !== clientId || !tokensMatch(state.lease.token, leaseToken)) {
            throw new ControlConflictError(
                409,
                'Another Studio tab has control of this browser.',
                'LEASE_HELD_BY_OTHER'
            )
        }
    }

    return {
        reconcile,
        describe,
        hasActiveLease(id) {
            const state = reconcile(id)
            return Boolean(state?.lease)
        },
        take(id, { clientId, leaseToken } = {}) {
            if (typeof clientId !== 'string' || clientId.length === 0) {
                throw new ControlConflictError(400, 'Missing Studio tab session.', 'INVALID_CLIENT')
            }
            const state = getState(id)
            reconcile(id)
            const currentTime = now()
            if (state.lease) {
                if (
                    state.lease.clientId !== clientId ||
                    (leaseToken !== undefined && !tokensMatch(state.lease.token, leaseToken))
                ) {
                    throw new ControlConflictError(
                        409,
                        'Another Studio tab has control of this browser.',
                        'LEASE_HELD_BY_OTHER'
                    )
                }
                state.lease.lastHeartbeatAt = currentTime
                state.lease.expiresAt = currentTime + leaseTimeoutMs
                return {
                    leaseToken: state.lease.token,
                    control: describe(id, { clientId, leaseToken: state.lease.token }),
                }
            }
            const token = randomBytes(24).toString('hex')
            state.lease = {
                token,
                clientId,
                takenAt: currentTime,
                lastHeartbeatAt: currentTime,
                expiresAt: currentTime + leaseTimeoutMs,
            }
            state.paused = false
            state.pauseReason = null
            bumpEpoch(state)
            return {
                leaseToken: token,
                control: describe(id, { clientId, leaseToken: token }),
            }
        },
        heartbeat(id, { clientId, leaseToken } = {}) {
            const state = getState(id)
            reconcile(id)
            assertLeaseOwner(state, clientId, leaseToken)
            const currentTime = now()
            state.lease.lastHeartbeatAt = currentTime
            state.lease.expiresAt = currentTime + leaseTimeoutMs
            return {
                control: describe(id, { clientId, leaseToken }),
            }
        },
        release(id, { clientId, leaseToken } = {}) {
            const state = getState(id)
            reconcile(id)
            if (state.lease) {
                assertLeaseOwner(state, clientId, leaseToken)
                state.lease = null
                state.paused = false
                state.pauseReason = null
                bumpEpoch(state)
                return {
                    control: describe(id, { clientId }),
                }
            }
            if (state.paused) {
                throw new ControlConflictError(
                    409,
                    'Takeover timed out and the browser is paused.',
                    'BROWSER_PAUSED'
                )
            }
            return {
                control: describe(id, { clientId }),
            }
        },
        resume(id, { clientId } = {}) {
            const state = getState(id)
            reconcile(id)
            if (state.lease) {
                throw new ControlConflictError(
                    409,
                    'Another Studio tab has control of this browser.',
                    'LEASE_HELD_BY_OTHER'
                )
            }
            if (state.paused) {
                state.paused = false
                state.pauseReason = null
                bumpEpoch(state)
            }
            return {
                control: describe(id, { clientId }),
            }
        },
        // A panel resize changes what every actor sees, so it counts as a
        // state change: the epoch moves and stale agent commands fail.
        resize(id) {
            const state = getState(id)
            reconcile(id)
            bumpEpoch(state)
            return {
                control: describe(id, {}),
            }
        },
        assertStudioAction(id, { clientId, leaseToken } = {}) {
            const state = getState(id)
            reconcile(id)
            assertLeaseOwner(state, clientId, leaseToken)
            const currentTime = now()
            state.lease.lastHeartbeatAt = currentTime
            state.lease.expiresAt = currentTime + leaseTimeoutMs
        },
        assertAssistantAction(id, { conversationId, expectedEpoch } = {}) {
            const state = getState(id)
            reconcile(id)
            if (state.lease) {
                throw new ControlConflictError(
                    409,
                    'Studio has control of the browser.',
                    'BROWSER_TAKEN'
                )
            }
            if (state.paused) {
                throw new ControlConflictError(
                    409,
                    'The browser is paused after an inactive takeover. Resume the assistant or take control in Studio.',
                    'BROWSER_PAUSED'
                )
            }
            const currentTime = now()
            if (
                state.conversationLock &&
                state.conversationLock.conversationId !== conversationId
            ) {
                throw new ControlConflictError(
                    409,
                    'The browser is busy in another conversation.',
                    'CONVERSATION_BUSY'
                )
            }
            if (expectedEpoch !== undefined && expectedEpoch !== (state.epoch ?? 0)) {
                throw new ControlConflictError(
                    409,
                    'The browser changed since your last read. Read the page again.',
                    'STALE_CONTROL'
                )
            }
            if (conversationId) {
                state.conversationLock = {
                    conversationId,
                    acquiredAt: state.conversationLock?.acquiredAt ?? currentTime,
                    lastActivityAt: currentTime,
                    expiresAt: currentTime + conversationLockTimeoutMs,
                }
            }
        },
        unlockConversation(id, { conversationId } = {}) {
            const state = reconcile(id)
            if (!state?.conversationLock) return { unlocked: false }
            if (state.conversationLock.conversationId !== conversationId) {
                return { unlocked: false }
            }
            state.conversationLock = null
            return { unlocked: true }
        },
        delete(id) {
            states.delete(id)
        },
    }
}

import type { LookupFunction } from 'node:net'

import type {
    PrivateDestinationRule,
    ResolvedNetworkAddress,
    ResolveHostname,
} from '@postdot/custom-http'
import WebSocket from 'ws'

import type { NostrEvent } from './contract'
import { checkNostrRelayDestination, type NostrRelayDestinationVerdict } from './relay-destination'

export type NostrRelayRejectionReason = 'invalid' | 'blocked' | 'pow' | 'rate_limited' | 'other'

export type NostrRelayPublishResult =
    | { readonly kind: 'published'; readonly relay: string; readonly duplicate: boolean }
    | {
          readonly kind: 'rejected'
          readonly relay: string
          readonly reason: NostrRelayRejectionReason
          readonly detail: string
      }
    | { readonly kind: 'timeout'; readonly relay: string }
    | { readonly kind: 'unreachable'; readonly relay: string; readonly detail: string }
    /** The enclosing effect was cancelled; nothing was sent to this relay. */
    | { readonly kind: 'cancelled'; readonly relay: string }

export interface NostrRelaySocketOptions {
    readonly timeoutMs: number
    readonly maxMessageBytes: number
    /** How long a profile lookup waits for `kind: 0` after the socket opens. */
    readonly profileWaitMs?: number
    readonly signal?: AbortSignal
    /** Resolves the host so the destination rule judges the address, not the name. */
    readonly resolveHostname?: ResolveHostname
    /** The operator's private-destination rules, closed by default. */
    readonly privateDestinations?: readonly PrivateDestinationRule[]
}

export interface NostrRelayProfileResult {
    readonly relay: string
    readonly reachable: boolean
    /** `kind: 0` name or display_name, when the relay returned a profile. */
    readonly profileName: string | null
    readonly detail?: string
}

type AllowedRelayDestination = Extract<NostrRelayDestinationVerdict, { readonly kind: 'allowed' }>

interface Settle<T> {
    readonly promise: Promise<T>
    readonly resolve: (value: T) => void
}

function settle<T>(): Settle<T> {
    let resolve!: (value: T) => void
    const promise = new Promise<T>(resolvePromise => {
        resolve = resolvePromise
    })
    return { promise, resolve }
}

function readMessageText(data: unknown): string | null {
    if (typeof data === 'string') return data
    if (data instanceof ArrayBuffer) return new TextDecoder().decode(data)
    if (ArrayBuffer.isView(data)) {
        return new TextDecoder().decode(
            new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
        )
    }
    return null
}

function byteLength(text: string): number {
    return new TextEncoder().encode(text).byteLength
}

function ignoreSocketError(): void {
    // A close initiated here can still surface a late handshake error on a
    // connecting socket. The outcome is already decided, so the error is
    // absorbed on purpose rather than thrown as unhandled.
}

function closeQuietly(socket: WebSocket): void {
    // The terminal handlers are removed before this runs, so park a no-op
    // error listener first: closing a socket that is still connecting
    // emits an error, and an EventEmitter without a listener throws it.
    socket.addEventListener('error', ignoreSocketError)
    try {
        // Already-closed sockets throw in some runtimes; nothing to recover.
        socket.close()
    } catch {
        // The socket is gone, which is what this function is for.
    }
}

/**
 * Read the signal through a call so narrowing does not remember an earlier
 * check: a socket handler runs after the guard that ran before it.
 */
function isAborted(signal: AbortSignal | undefined): boolean {
    return signal?.aborted === true
}

function parseMessageFrame(
    data: unknown,
    maxMessageBytes: number
): { readonly known: true; readonly value: unknown } | { readonly known: false } | null {
    const text = readMessageText(data)
    if (text === null) return { known: false }
    if (byteLength(text) > maxMessageBytes) return null
    try {
        return { known: true, value: JSON.parse(text) }
    } catch {
        return null
    }
}

/**
 * The lookup that pins the socket to the addresses the destination rule
 * verified. It answers every resolution from that verified set — all of
 * them when the caller asks for every result, so a dead first address
 * falls back to the next — and the name is never resolved twice: a DNS
 * answer that changes between the check and the connect (rebinding)
 * cannot move the socket, and a refused destination never reaches the
 * connect at all. The TLS server name stays the configured host, so a
 * `wss:` relay still proves its certificate for the name it was
 * configured with.
 */
function pinnedLookup(addresses: readonly ResolvedNetworkAddress[]): LookupFunction {
    return (_hostname, options, callback) => {
        if (options.all === true) {
            callback(
                null,
                addresses.map(address => ({ address: address.address, family: address.family }))
            )
        } else {
            callback(null, addresses[0]!.address, addresses[0]!.family)
        }
    }
}

/**
 * The `ws` types do not list the `lookup` and `servername` client options,
 * but the client forwards its options to the HTTP request it opens with, so
 * both take effect at runtime: the lookup pins the connect to the verified
 * address and the server name keeps TLS identity on the configured host.
 */
type RelaySocketClientOptions = WebSocket.ClientOptions & {
    readonly lookup: LookupFunction
    readonly servername: string
}

function relaySocketOptions(
    verdict: AllowedRelayDestination,
    maxMessageBytes: number
): RelaySocketClientOptions {
    return {
        lookup: pinnedLookup(verdict.addresses),
        servername: verdict.endpoint.hostname,
        perMessageDeflate: false,
        maxPayload: maxMessageBytes,
    }
}

function refusedDetail(
    verdict: Exclude<NostrRelayDestinationVerdict, { readonly kind: 'allowed' }>
): string {
    return verdict.kind === 'denied'
        ? 'The relay resolves into a private network'
        : 'The relay destination could not be verified'
}

/**
 * Read a NIP-20 `["OK", <event id>, <accepted>, <message>]`. The message
 * carries a machine-readable prefix, which is what separates a note a relay
 * refuses forever from one it will take after a pause.
 */
export function classifyNostrOkMessage(
    accepted: boolean,
    message: string
):
    | { readonly kind: 'accepted'; readonly duplicate: boolean }
    | {
          readonly kind: 'rejected'
          readonly reason: NostrRelayRejectionReason
          readonly detail: string
      } {
    const detail = message.trim()
    const prefix = detail
        .slice(0, detail.indexOf(':') < 0 ? detail.length : detail.indexOf(':'))
        .toLowerCase()
        .trim()
    if (accepted) return { kind: 'accepted', duplicate: prefix === 'duplicate' }
    if (prefix === 'duplicate') return { kind: 'accepted', duplicate: true }
    if (prefix === 'rate-limited' || prefix === 'rate_limited') {
        return { kind: 'rejected', reason: 'rate_limited', detail }
    }
    if (prefix === 'invalid') return { kind: 'rejected', reason: 'invalid', detail }
    if (prefix === 'blocked') return { kind: 'rejected', reason: 'blocked', detail }
    if (prefix === 'pow') return { kind: 'rejected', reason: 'pow', detail }
    return { kind: 'rejected', reason: 'other', detail }
}

function isOkFrame(value: unknown, eventId: string): readonly [boolean, string] | null {
    if (!Array.isArray(value) || value.length < 3) return null
    if (value[0] !== 'OK' || value[1] !== eventId) return null
    return [value[2] === true, typeof value[3] === 'string' ? value[3] : '']
}

/**
 * Publish one signed event to one relay and wait for the relay's own answer.
 * A relay that never answers, byte-for-byte, is reported as a timeout rather
 * than a success: the caller decides what an unanswered note means.
 *
 * The destination is resolved and judged before any socket exists, and the
 * socket is then pinned to the verified address. A relay the rule refuses
 * therefore never gets a TCP or TLS connection, and a name that rebinds
 * between the check and the connect cannot move the socket onto an address
 * nobody judged. An unconfirmed destination is refused for the same reason
 * a private one is: the note is already signed and one frame away.
 */
export function publishNostrEventToRelay(
    relay: string,
    event: NostrEvent,
    options: NostrRelaySocketOptions
): Promise<NostrRelayPublishResult> {
    const outcome = settle<NostrRelayPublishResult>()
    if (isAborted(options.signal)) {
        outcome.resolve({ kind: 'cancelled', relay })
        return outcome.promise
    }

    let socket: WebSocket | undefined
    let finished = false
    const finish = (result: NostrRelayPublishResult): void => {
        if (finished) return
        finished = true
        cleanup()
        if (socket !== undefined) closeQuietly(socket)
        outcome.resolve(result)
    }
    const timeout = setTimeout(() => {
        finish({ kind: 'timeout', relay })
    }, options.timeoutMs)
    const onAbort = (): void => {
        finish({ kind: 'cancelled', relay })
    }
    function cleanup(): void {
        clearTimeout(timeout)
        options.signal?.removeEventListener('abort', onAbort)
        socket?.removeEventListener('open', onOpen)
        socket?.removeEventListener('message', onMessage)
        socket?.removeEventListener('error', onError)
        socket?.removeEventListener('close', onClose)
    }

    function onOpen(): void {
        if (socket === undefined) return
        try {
            socket.send(JSON.stringify(['EVENT', event]))
        } catch {
            finish({ kind: 'unreachable', relay, detail: 'The relay connection dropped' })
        }
    }

    function onMessage(message: { readonly data: unknown }): void {
        const frame = parseMessageFrame(message.data, options.maxMessageBytes)
        if (frame === null) {
            finish({
                kind: 'unreachable',
                relay,
                detail: 'The relay sent a reply Postdot could not read',
            })
            return
        }
        if (!frame.known) return
        const ok = isOkFrame(frame.value, event.id)
        if (ok === null) return
        const classified = classifyNostrOkMessage(ok[0], ok[1])
        finish(
            classified.kind === 'accepted'
                ? { kind: 'published', relay, duplicate: classified.duplicate }
                : {
                      kind: 'rejected',
                      relay,
                      reason: classified.reason,
                      detail: classified.detail,
                  }
        )
    }

    function onError(): void {
        finish({ kind: 'unreachable', relay, detail: 'The relay did not accept the connection' })
    }

    function onClose(): void {
        finish({ kind: 'unreachable', relay, detail: 'The relay closed the connection' })
    }

    void (async () => {
        const verdict = await checkNostrRelayDestination(relay, options)
        if (finished) return
        if (verdict.kind !== 'allowed') {
            finish({ kind: 'unreachable', relay, detail: refusedDetail(verdict) })
            return
        }
        if (isAborted(options.signal)) {
            onAbort()
            return
        }
        try {
            socket = new WebSocket(relay, relaySocketOptions(verdict, options.maxMessageBytes))
        } catch {
            finish({ kind: 'unreachable', relay, detail: 'The relay address is unusable' })
            return
        }
        if (finished) {
            closeQuietly(socket)
            return
        }
        socket.addEventListener('open', onOpen)
        socket.addEventListener('message', onMessage)
        socket.addEventListener('error', onError)
        socket.addEventListener('close', onClose)
        if (isAborted(options.signal)) onAbort()
    })()
    if (isAborted(options.signal)) onAbort()
    else options.signal?.addEventListener('abort', onAbort)

    return outcome.promise
}

/**
 * Read a NIP-01 `["EVENT", <subscription id>, <event>]`. The subscription id
 * and the author are both part of the frame: a relay that answers someone
 * else's filter, or answers a subscription this lookup never opened, must not
 * be able to name the identity being verified.
 */
function readProfileName(value: unknown, subscriptionId: string, publicKey: string): string | null {
    if (!Array.isArray(value) || value[0] !== 'EVENT' || value.length < 3) return null
    if (value[1] !== subscriptionId) return null
    const event = value[2]
    if (typeof event !== 'object' || event === null) return null
    if ((event as { pubkey?: unknown }).pubkey !== publicKey) return null
    const kind = (event as { kind?: unknown }).kind
    const content = (event as { content?: unknown }).content
    if (kind !== 0 || typeof content !== 'string') return null
    let profile: unknown
    try {
        profile = JSON.parse(content)
    } catch {
        return null
    }
    if (typeof profile !== 'object' || profile === null) return null
    for (const field of ['display_name', 'name'] as const) {
        const candidate = (profile as Record<string, unknown>)[field]
        if (typeof candidate === 'string' && candidate.trim().length > 0) return candidate.trim()
    }
    return null
}

/**
 * A NIP-01 `["EOSE", <subscription id>]` closes the stream. It is the relay
 * saying "there is no such profile", which is an answer, not a silence: waiting
 * out the profile deadline would make every identity without `kind: 0` cost the
 * full wait.
 */
function isEoseFrame(value: unknown, subscriptionId: string): boolean {
    return Array.isArray(value) && value[0] === 'EOSE' && value[1] === subscriptionId
}

/**
 * Prove a relay answers, and read the identity's `kind: 0` profile while the
 * socket is open. A relay with no profile for this key is still a healthy
 * relay: the identity simply shows as its `npub` until it publishes one.
 *
 * Like publishing, the destination is verified first and the socket pinned
 * to the verified address: reading an identity is a read of the relay's
 * state, so the request has to leave for an address this rule confirms.
 */
export function lookupNostrRelayProfile(
    relay: string,
    publicKey: string,
    options: NostrRelaySocketOptions
): Promise<NostrRelayProfileResult> {
    const outcome = settle<NostrRelayProfileResult>()
    let socket: WebSocket | undefined
    let opened = false
    let finished = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const subscriptionId = `postdot-${publicKey.slice(0, 12)}`
    const finish = (result: NostrRelayProfileResult): void => {
        if (finished) return
        finished = true
        clearTimeout(timer)
        options.signal?.removeEventListener('abort', onAbort)
        socket?.removeEventListener('open', onOpen)
        socket?.removeEventListener('message', onMessage)
        socket?.removeEventListener('error', onError)
        socket?.removeEventListener('close', onClose)
        if (socket !== undefined) closeQuietly(socket)
        outcome.resolve(result)
    }
    const arm = (delayMs: number, onTimeout: () => void): void => {
        clearTimeout(timer)
        timer = setTimeout(() => {
            if (!finished) onTimeout()
        }, delayMs)
    }
    arm(options.timeoutMs, () => {
        finish({
            relay,
            reachable: false,
            profileName: null,
            detail: 'The relay did not answer in time',
        })
    })
    const onAbort = (): void => {
        finish({ relay, reachable: false, profileName: null, detail: 'The check was cancelled' })
    }

    function onOpen(): void {
        opened = true
        if (socket === undefined) return
        try {
            socket.send(
                JSON.stringify([
                    'REQ',
                    subscriptionId,
                    { authors: [publicKey], kinds: [0], limit: 1 },
                ])
            )
        } catch {
            finish({
                relay,
                reachable: true,
                profileName: null,
                detail: 'The relay connection dropped',
            })
            return
        }
        // The relay answered the socket, so the identity is verified either way:
        // a profile is a nicety, and its absence falls back to the npub label.
        arm(options.profileWaitMs ?? options.timeoutMs, () => {
            finish({ relay, reachable: true, profileName: null })
        })
    }

    function closeSubscription(): void {
        try {
            socket?.send(JSON.stringify(['CLOSE', subscriptionId]))
        } catch {
            // The relay is closing anyway; the result is already known.
        }
    }

    function onMessage(message: { readonly data: unknown }): void {
        const frame = parseMessageFrame(message.data, options.maxMessageBytes)
        if (frame === null || !frame.known) return
        const profileName = readProfileName(frame.value, subscriptionId, publicKey)
        if (profileName !== null) {
            closeSubscription()
            finish({ relay, reachable: true, profileName })
            return
        }
        if (isEoseFrame(frame.value, subscriptionId)) {
            finish({ relay, reachable: true, profileName: null })
        }
    }

    function onError(): void {
        finish({
            relay,
            reachable: opened,
            profileName: null,
            detail: 'The relay did not accept the connection',
        })
    }

    function onClose(): void {
        finish({
            relay,
            reachable: opened,
            profileName: null,
            ...(opened ? {} : { detail: 'The relay closed the connection' }),
        })
    }

    void (async () => {
        const verdict = await checkNostrRelayDestination(relay, options)
        if (finished) return
        if (verdict.kind !== 'allowed') {
            finish({
                relay,
                reachable: false,
                profileName: null,
                detail: refusedDetail(verdict),
            })
            return
        }
        if (isAborted(options.signal)) {
            onAbort()
            return
        }
        try {
            socket = new WebSocket(relay, relaySocketOptions(verdict, options.maxMessageBytes))
        } catch {
            finish({
                relay,
                reachable: false,
                profileName: null,
                detail: 'The relay address is unusable',
            })
            return
        }
        if (finished) {
            closeQuietly(socket)
            return
        }
        socket.addEventListener('open', onOpen)
        socket.addEventListener('message', onMessage)
        socket.addEventListener('error', onError)
        socket.addEventListener('close', onClose)
        if (isAborted(options.signal)) onAbort()
    })()
    if (isAborted(options.signal)) onAbort()
    else options.signal?.addEventListener('abort', onAbort)

    return outcome.promise
}

import { lookup as dnsLookup } from 'node:dns/promises'
import { createServer, request as httpRequest } from 'node:http'
import { connect as netConnect, isIPv4 } from 'node:net'
import { pathToFileURL } from 'node:url'

const allowedConnectPorts = new Set([80, 443])
const blockedIpsTtlMs = 30_000

function normalizeHostname(hostname) {
    return hostname
        .replace(/^\[|\]$/g, '')
        .replace(/\.+$/, '')
        .toLowerCase()
}

function unwrapIpv4(address) {
    const cleaned = address.trim().toLowerCase()
    if (isIPv4(cleaned)) return cleaned
    if (cleaned.startsWith('::ffff:')) {
        const rest = cleaned.slice(7)
        if (isIPv4(rest)) return rest
        const match = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(rest)
        if (match) {
            const hi = Number.parseInt(match[1], 16)
            const lo = Number.parseInt(match[2], 16)
            return `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`
        }
    }
    return undefined
}

function normalizeIp(address) {
    return unwrapIpv4(address) ?? address.trim().toLowerCase()
}

export function isPublicUnicastIpv4(address) {
    const ipv4 = unwrapIpv4(address)
    if (!ipv4) return false
    const parts = ipv4.split('.').map(Number)
    if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) {
        return false
    }
    const [a, b, c, d] = parts
    if (a === 0) return false // 0.0.0.0/8
    if (a === 10) return false // 10.0.0.0/8
    if (a === 100 && b >= 64 && b <= 127) return false // 100.64.0.0/10 (CGNAT)
    if (a === 127) return false // 127.0.0.0/8 (loopback)
    if (a === 168 && b === 63 && c === 129 && d === 16) return false // Azure wire server
    if (a === 169 && b === 254) return false // 169.254.0.0/16 (link-local / metadata)
    if (a === 172 && b >= 16 && b <= 31) return false // 172.16.0.0/12
    if (a === 192 && b === 0 && c === 0) return false // 192.0.0.0/24
    if (a === 192 && b === 0 && c === 2) return false // 192.0.2.0/24 (TEST-NET-1)
    if (a === 192 && b === 88 && c === 99) return false // 192.88.99.0/24
    if (a === 192 && b === 168) return false // 192.168.0.0/16
    if (a === 198 && (b === 18 || b === 19)) return false // 198.18.0.0/15
    if (a === 198 && b === 51 && c === 100) return false // 198.51.100.0/24 (TEST-NET-2)
    if (a === 203 && b === 0 && c === 113) return false // 203.0.113.0/24 (TEST-NET-3)
    if (a >= 224) return false // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved
    return true
}

export function parseBlockedOrigins(raw) {
    const hosts = new Set()
    if (!raw) return hosts
    for (const token of String(raw).split(/[\s,]+/)) {
        const trimmed = token.trim()
        if (!trimmed) continue
        try {
            const parsed = trimmed.includes('://')
                ? new URL(trimmed)
                : new URL(`https://${trimmed}`)
            const host = normalizeHostname(parsed.hostname)
            if (host) hosts.add(host)
        } catch {
            // Ignore malformed entries rather than crashing proxy startup.
        }
    }
    return hosts
}

export function isAllowedConnectPort(port) {
    return Number.isInteger(port) && allowedConnectPorts.has(port)
}

export function createProxy(options = {}) {
    const resolveLookup = options.lookup ?? dnsLookup
    const openConnection = options.connect ?? netConnect
    const sendRequest = options.request ?? httpRequest
    const blockedHosts = parseBlockedOrigins(
        options.blockedOrigins ?? process.env.POSTDOT_BROWSER_BLOCKED_ORIGINS ?? ''
    )

    let cachedBlockedIps = new Set()
    let cachedBlockedIpsAt = 0

    async function getBlockedIps() {
        if (blockedHosts.size === 0) return cachedBlockedIps
        const now = Date.now()
        if (cachedBlockedIpsAt > 0 && now - cachedBlockedIpsAt < blockedIpsTtlMs) {
            return cachedBlockedIps
        }
        const ips = new Set()
        for (const host of blockedHosts) {
            if (unwrapIpv4(host) || host.includes(':')) {
                ips.add(normalizeIp(host))
                continue
            }
            const records = await resolveLookup(host, { all: true }).catch(() => [])
            for (const record of records) {
                ips.add(normalizeIp(record.address))
            }
        }
        cachedBlockedIps = ips
        cachedBlockedIpsAt = now
        return ips
    }

    async function destination(url) {
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
            throw new Error('Unsupported address')
        }
        const hostname = normalizeHostname(url.hostname)
        if (!hostname || blockedHosts.has(hostname)) {
            throw new Error('Blocked origin')
        }
        const records = await resolveLookup(hostname, { all: true })
        const blockedIps = await getBlockedIps()
        for (const record of records) {
            if (blockedIps.has(normalizeIp(record.address))) {
                throw new Error('Blocked origin address')
            }
        }
        const record = records.find(({ address }) => isPublicUnicastIpv4(address))
        if (!record) throw new Error('Private or unavailable address')
        return unwrapIpv4(record.address)
    }

    const proxy = createServer(async (incoming, outgoing) => {
        try {
            const url = new URL(incoming.url)
            if (url.protocol !== 'http:') throw new Error('Expected HTTP')
            const port = Number(url.port || 80)
            if (!isAllowedConnectPort(port)) throw new Error('Disallowed port')
            const headers = { ...incoming.headers, host: url.host }
            delete headers['proxy-authorization']
            delete headers['proxy-connection']
            const upstream = sendRequest(
                {
                    hostname: await destination(url),
                    port: url.port || 80,
                    path: url.pathname + url.search,
                    method: incoming.method,
                    headers,
                },
                response => {
                    outgoing.writeHead(response.statusCode, response.headers)
                    response.pipe(outgoing)
                }
            )
            upstream.on('error', () => outgoing.destroy())
            upstream.setTimeout(60_000, () => upstream.destroy())
            outgoing.on('close', () => upstream.destroy())
            incoming.pipe(upstream)
        } catch {
            outgoing.writeHead(403).end()
        }
    })

    proxy.on('connect', async (incoming, socket, head) => {
        socket.on('error', () => socket.destroy())
        try {
            const url = new URL(`https://${incoming.url}`)
            const port = Number(url.port || 443)
            if (!isAllowedConnectPort(port)) throw new Error('Disallowed port')
            const host = await destination(url)
            if (socket.destroyed) return
            const upstream = openConnection({ host, port }, () => {
                socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
                upstream.write(head)
                socket.pipe(upstream).pipe(socket)
            })
            upstream.on('error', () => socket.destroy())
            upstream.setTimeout(120_000, () => upstream.destroy())
            upstream.on('close', () => socket.destroy())
            socket.on('close', () => upstream.destroy())
        } catch {
            socket.end('HTTP/1.1 403 Forbidden\r\n\r\n')
        }
    })

    return proxy
}

export function startProxy(options = {}) {
    const proxy = createProxy(options)
    proxy.listen(options.port ?? 3128, options.host ?? '127.0.0.1')
    return proxy
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const proxy = startProxy()
    const shutdown = () => {
        proxy.close(() => process.exit(0))
        setTimeout(() => process.exit(0), 2000).unref()
    }
    process.once('SIGTERM', shutdown)
    process.once('SIGINT', shutdown)
}

import { lookup } from 'node:dns/promises'
import { createServer, request } from 'node:http'
import { connect } from 'node:net'

import ipaddr from 'ipaddr.js'

async function destination(url) {
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
        throw new Error('Unsupported address')
    }
    const hostname = url.hostname.replace(/^\[|\]$/g, '')
    const records = await lookup(hostname, { all: true })
    const record = records.find(({ address }) => {
        const ip = ipaddr.process(address)
        if (address === '168.63.129.16') return false
        return ip.range() === 'unicast' && ip.kind() === 'ipv4'
    })
    if (!record) throw new Error('Private or unavailable address')
    return record.address
}

export function startProxy() {
    const proxy = createServer(async (incoming, outgoing) => {
        try {
            const url = new URL(incoming.url)
            if (url.protocol !== 'http:') throw new Error('Expected HTTP')
            const headers = { ...incoming.headers, host: url.host }
            delete headers['proxy-authorization']
            delete headers['proxy-connection']
            const upstream = request(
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
            const host = await destination(url)
            if (socket.destroyed) return
            const upstream = connect({ host, port: Number(url.port || 443) }, () => {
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
    proxy.listen(3128, '127.0.0.1')
    return proxy
}

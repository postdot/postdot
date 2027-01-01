import { gzipSync } from 'node:zlib'

import type { CustomHttpRequest, CustomHttpResponse } from '@postdot/custom-http'
/** Builds a minimal USTAR `.tar.gz` archive in memory for testing. */
export function makeTarGz(
    entries: readonly {
        readonly name: string
        readonly content?: string | Uint8Array
        readonly typeFlag?: string
    }[]
): Uint8Array {
    const encoder = new TextEncoder()
    const blocks: Uint8Array[] = []
    for (const entry of entries) {
        const data =
            entry.content === undefined
                ? new Uint8Array(0)
                : typeof entry.content === 'string'
                  ? encoder.encode(entry.content)
                  : entry.content
        const header = new Uint8Array(512)
        header.set(encoder.encode(entry.name).subarray(0, 100), 0)
        header.set(encoder.encode('0000644\0'), 100)
        header.set(encoder.encode('0000000\0'), 108)
        header.set(encoder.encode('0000000\0'), 116)
        header.set(encoder.encode(`${data.byteLength.toString(8).padStart(11, '0')}\0`), 124)
        header.set(encoder.encode('00000000000\0'), 136)
        header.set(encoder.encode('        '), 148)
        header[156] = (entry.typeFlag ?? '0').charCodeAt(0)
        header.set(encoder.encode('ustar\0'), 257)
        header.set(encoder.encode('00'), 263)
        let checksum = 0
        for (let i = 0; i < 512; i += 1) checksum += header[i]!
        header.set(encoder.encode(`${checksum.toString(8).padStart(6, '0')}\0 `), 148)
        blocks.push(header)
        if (data.byteLength > 0) {
            const padded = new Uint8Array(Math.ceil(data.byteLength / 512) * 512)
            padded.set(data, 0)
            blocks.push(padded)
        }
    }
    blocks.push(new Uint8Array(1024))
    const total = blocks.reduce((sum, b) => sum + b.byteLength, 0)
    const tar = new Uint8Array(total)
    let offset = 0
    for (const block of blocks) {
        tar.set(block, offset)
        offset += block.byteLength
    }
    return new Uint8Array(gzipSync(tar))
}

export function fakeNetwork(
    handler: (
        url: URL,
        headers: Readonly<Record<string, string>>
    ) =>
        | Promise<{
              status: number
              headers?: Record<string, string | undefined>
              body?: string | Uint8Array
              bodyTruncated?: boolean
          }>
        | {
              status: number
              headers?: Record<string, string | undefined>
              body?: string | Uint8Array
              bodyTruncated?: boolean
          },
    resolveHostname?: (
        hostname: string
    ) => Promise<readonly { readonly address: string; readonly family: 4 | 6 }[]>
) {
    const encoder = new TextEncoder()
    const decoder = new TextDecoder()
    const requester = {
        async request(input: CustomHttpRequest): Promise<CustomHttpResponse> {
            const res = await handler(input.url, input.headers)
            const bytes =
                res.body === undefined
                    ? new Uint8Array(0)
                    : typeof res.body === 'string'
                      ? encoder.encode(res.body)
                      : res.body
            const kept = bytes.subarray(0, input.maxResponseBytes)
            const responseHeaders: Record<string, string> = {}
            for (const [k, v] of Object.entries(res.headers ?? {})) {
                if (v !== undefined) responseHeaders[k] = v
            }
            return {
                status: res.status,
                headers: responseHeaders,
                body: decoder.decode(kept),
                bodyBytes: kept,
                bodyTruncated: res.bodyTruncated ?? bytes.byteLength > input.maxResponseBytes,
            }
        },
    }
    return {
        resolveHostname:
            resolveHostname ??
            (async (host: string) => {
                if (host === 'internal.example')
                    return [{ address: '10.0.0.5', family: 4 as const }]
                if (host === 'loopback.example')
                    return [{ address: '127.0.0.1', family: 4 as const }]
                return [{ address: '93.184.216.34', family: 4 as const }]
            }),
        requester,
    }
}

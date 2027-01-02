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

export function makePdf(texts: string[] = ['Hello Postdot PDF']): Uint8Array {
    // Minimal valid PDF: one page per text, each drawn with the standard font.
    const objects: string[] = [
        '<< /Type /Catalog /Pages 2 0 R >>',
        '',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ]
    const pageIds: number[] = []
    for (const text of texts) {
        const lines = text
            .split('\n')
            .flatMap(line => {
                const chunks: string[] = []
                for (let at = 0; at < line.length || chunks.length === 0; at += 60)
                    chunks.push(line.slice(at, at + 60))
                return chunks
            })
            .map(line => `(${line.replace(/([()\\])/g, '\\$1')}) Tj T*`)
        const stream = `BT /F1 12 Tf 20 720 Td 4 TL ${lines.join(' ')} ET`
        const contentId = objects.length + 1
        objects.push(`<< /Length ${stream.length} >> stream\n${stream}\nendstream`)
        const pageId = objects.length + 1
        objects.push(
            `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`
        )
        pageIds.push(pageId)
    }
    objects[1] = `<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`
    let pdf = '%PDF-1.4\n'
    const offsets: number[] = []
    for (const [index, object] of objects.entries()) {
        offsets.push(pdf.length)
        pdf += `${index + 1} 0 obj ${object} endobj\n`
    }
    const xref = pdf.length
    pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
    pdf += offsets.map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')
    pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
    return new TextEncoder().encode(pdf)
}

/**
 * Enough of S3 for Bun's own client, multipart uploads included: tests send backups over HTTP
 * to a real address instead of replacing the client.
 */
export function startTestBucket(options: {
    readonly bucket: string
    readonly accessKeyId: string
}) {
    const objects = new Map<string, { bytes: Uint8Array<ArrayBuffer>; modifiedAt: Date }>()
    const uploads = new Map<string, Map<number, Uint8Array>>()
    let broken = false
    const failure = (status: number, code: string) =>
        new Response(`<Error><Code>${code}</Code><Message>${code}</Message></Error>`, {
            status,
            headers: { 'content-type': 'application/xml' },
        })
    const server = Bun.serve({
        port: 0,
        hostname: '127.0.0.1',
        maxRequestBodySize: 256 * 1024 * 1024,
        async fetch(request) {
            if (broken) return failure(503, 'ServiceUnavailable')
            const url = new URL(request.url)
            const [bucket, ...rest] = decodeURIComponent(url.pathname).slice(1).split('/')
            const key = rest.join('/')
            const signed = `${request.headers.get('authorization')} ${url.search}`
            if (!signed.includes(`Credential=${options.accessKeyId}`))
                return failure(403, 'InvalidAccessKeyId')
            if (bucket !== options.bucket) return failure(404, 'NoSuchBucket')
            const store = (bytes: Uint8Array) =>
                objects.set(key, { bytes: new Uint8Array(bytes), modifiedAt: new Date() })
            const uploadId = url.searchParams.get('uploadId')
            if (request.method === 'GET' && url.searchParams.has('list-type')) {
                const prefix = url.searchParams.get('prefix') ?? ''
                const contents = [...objects]
                    .filter(([name]) => name.startsWith(prefix))
                    .map(
                        ([name, object]) =>
                            `<Contents><Key>${name}</Key><Size>${object.bytes.byteLength}</Size>` +
                            `<LastModified>${object.modifiedAt.toISOString()}</LastModified></Contents>`
                    )
                return new Response(
                    `<?xml version="1.0"?><ListBucketResult><Name>${bucket}</Name>` +
                        `<KeyCount>${contents.length}</KeyCount><IsTruncated>false</IsTruncated>` +
                        `${contents.join('')}</ListBucketResult>`,
                    { headers: { 'content-type': 'application/xml' } }
                )
            }
            if (request.method === 'POST' && url.searchParams.has('uploads')) {
                const id = crypto.randomUUID()
                uploads.set(id, new Map())
                return new Response(
                    `<InitiateMultipartUploadResult><UploadId>${id}</UploadId></InitiateMultipartUploadResult>`
                )
            }
            if (request.method === 'PUT' && uploadId !== null) {
                const part = Number(url.searchParams.get('partNumber'))
                uploads.get(uploadId)!.set(part, await request.bytes())
                return new Response(null, { headers: { etag: `"${part}"` } })
            }
            if (request.method === 'POST' && uploadId !== null) {
                const parts = [...uploads.get(uploadId)!].sort(([a], [b]) => a - b)
                store(Buffer.concat(parts.map(([, bytes]) => bytes)))
                return new Response(
                    '<CompleteMultipartUploadResult><ETag>"done"</ETag></CompleteMultipartUploadResult>'
                )
            }
            if (request.method === 'PUT') {
                store(await request.bytes())
                return new Response(null, { headers: { etag: '"done"' } })
            }
            if (request.method === 'DELETE') {
                objects.delete(key)
                return new Response(null, { status: 204 })
            }
            const object = objects.get(key)
            if (object === undefined) return failure(404, 'NoSuchKey')
            const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get('range') ?? '')
            const headers = { 'last-modified': object.modifiedAt.toUTCString(), etag: '"done"' }
            if (range === null) return new Response(object.bytes, { headers })
            const start = Number(range[1])
            const end = range[2] === '' ? object.bytes.byteLength - 1 : Number(range[2])
            return new Response(object.bytes.slice(start, end + 1), {
                status: 206,
                headers: {
                    ...headers,
                    'content-range': `bytes ${start}-${end}/${object.bytes.byteLength}`,
                },
            })
        },
    })
    return {
        endpoint: `http://127.0.0.1:${server.port}`,
        objects,
        /** Answers every request with a failure from now on, or stops doing so. */
        breakDown(value: boolean) {
            broken = value
        },
        stop: () => server.stop(true),
    }
}

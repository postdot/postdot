import { beforeEach, describe, expect, mock, test } from 'bun:test'

/** The phone: where a file is written, and what the server answers. */
const phone = {
    status: 200,
    body: '',
    requests: [] as { url: string; headers: Record<string, string>; method?: string }[],
    saved: [] as { name: string; mimeType: string }[],
}

mock.module('expo-file-system', () => ({ Directory: class {}, File: class {}, Paths: {} }))
mock.module('expo-file-system/legacy', () => ({
    downloadAsync: async (
        url: string,
        _target: string,
        { headers }: { headers: Record<string, string> }
    ) => {
        phone.requests.push({ url, headers })
        return { status: phone.status }
    },
}))
const share = await import('./share')
mock.module('./share', () => ({
    ...share,
    saveFile: async (name: string, mimeType: string, fill: (file: unknown) => Promise<void>) => {
        await fill({ uri: 'file:///cache/outgoing', text: async () => phone.body })
        phone.saved.push({ name, mimeType })
        return true
    },
}))
const { openDesignFile, openingRefusal, saveDesignFile } = await import('./design-files')

const server = {
    serverUrl: 'https://postdot.example.test',
    credentials: { kind: 'apiKey', token: 'key' } as const,
}
const design = {
    id: 'design 1',
    projectId: 'project',
    name: 'Été 24/25',
} as Parameters<typeof saveDesignFile>[1]
const picked = {
    upload: async (
        url: string,
        { headers, httpMethod }: { headers: Record<string, string>; httpMethod: string }
    ) => {
        phone.requests.push({ url, headers, method: httpMethod })
        return { status: phone.status, body: phone.body }
    },
} as unknown as Parameters<typeof openDesignFile>[2]

const refused = (work: Promise<unknown>): Promise<unknown> =>
    work.then(
        () => null,
        (error: unknown) => error
    )

beforeEach(() => {
    Object.assign(phone, { status: 200, body: '', requests: [], saved: [] })
})

describe('design files', () => {
    test('a design leaves whole or as a drawing, under its own name', async () => {
        expect(await saveDesignFile(server, design, 'postdot')).toBe(true)
        expect(await saveDesignFile(server, design, 'svg')).toBe(true)
        expect(phone.requests.map(({ url }) => url)).toEqual([
            'https://postdot.example.test/api/projects/project/image-designs/design%201/file',
            'https://postdot.example.test/api/projects/project/image-designs/design%201/picture?format=svg',
        ])
        expect(phone.requests[0]?.headers).toEqual({ authorization: 'Bearer key' })
        expect(phone.saved.map(({ name }) => name)).toEqual(['Été 24-25.postdot', 'Été 24-25.svg'])
    })

    test('a refusal is never saved as if it were the design', async () => {
        phone.status = 404
        phone.body = JSON.stringify({ error: { code: 'not_found', message: 'Design not found.' } })
        expect(await refused(saveDesignFile(server, design, 'postdot'))).toMatchObject({
            status: 404,
            code: 'not_found',
        })
        expect(phone.saved).toEqual([])
    })

    test('a file becomes a design of the project', async () => {
        phone.status = 201
        phone.body = JSON.stringify({ id: 'design-2', name: 'Launch' })
        expect(await openDesignFile(server, 'project', picked)).toMatchObject({ id: 'design-2' })
        expect(phone.requests[0]).toMatchObject({
            url: 'https://postdot.example.test/api/projects/project/image-designs/file',
            method: 'POST',
        })
    })

    test('a file that is not a design is told apart from a server that fails', async () => {
        phone.status = 400
        phone.body = JSON.stringify({ error: { code: 'image_design_invalid', message: '' } })
        const invalid = await refused(openDesignFile(server, 'project', picked))
        expect(openingRefusal(invalid)).toBe('image_design_unreadable_error')

        // A proxy answers with a page of its own.
        phone.status = 502
        phone.body = '<html>Bad gateway</html>'
        const failed = await refused(openDesignFile(server, 'project', picked))
        expect(openingRefusal(failed)).toBe('api_request_failed')
    })
})

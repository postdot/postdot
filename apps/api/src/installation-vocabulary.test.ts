import { expect, test } from 'bun:test'

import { parseSync, Visitor } from 'oxc-parser'

// Wire names such as instance:admin, /api/instance and postdot-public-instance
// are outside the prose match. Phrases such as "instance-level" are prose.
const instanceWording = /(?<![\w/:-])instances?(?![\w/:]|-(?!level\b|wide\b|admin\b))/i

const allowedWording: Record<string, readonly string[]> = {
    'modules/diagnostics/checks.ts': [
        // These template fragments describe Mastodon servers.
        ' connection has an invalid instance URL.',
        ' instance hosts are configured.',
        ' instance host',
        ' instance hosts',
        ' instance hosts failed DNS or TLS checks.',
    ],
    // Scope target used in API key authorization.
    'modules/projects/api-key-permissions.ts': ['instance'],
    'providers/mastodon/routes.ts': [
        'The Mastodon instance must be a valid HTTPS origin',
        'The Mastodon instance is blocked by the server network policy',
        'The Mastodon instance could not register Postdot',
    ],
    'providers/mastodon/video.ts': [
        'The video exceeds this Mastodon instance’s supported format, size or pixel limit',
    ],
    'providers/mastodon/worker.ts': ['The Mastodon instance origin is unavailable'],
    // These describe JavaScript Error objects.
    'providers/linkedin/routes.ts': ['The failure did not provide an Error instance'],
    'providers/x/routes.ts': ['The failure did not provide an Error instance'],
    'shutdown.ts': ['The shutdown step did not provide an Error instance'],
}

test('API copy uses installation terminology', async () => {
    const violations: string[] = []
    const sources = new Bun.Glob('**/*.ts').scan({ cwd: import.meta.dir })
    for await (const path of sources) {
        if (path.endsWith('.test.ts')) continue

        const source = await Bun.file(`${import.meta.dir}/${path}`).text()
        if (!instanceWording.test(source)) continue

        const check = (value: string, offset: number) => {
            if (instanceWording.test(value) && !allowedWording[path]?.includes(value)) {
                const line = source.slice(0, offset).split('\n').length
                violations.push(`${path}:${line}: ${value}`)
            }
        }
        // OpenAPI details and error copy share the same source. Parsing also covers
        // standalone constants and template literals while ignoring comments.
        new Visitor({
            Literal(node) {
                if (typeof node.value === 'string') check(node.value, node.start)
            },
            TemplateElement(node) {
                check(node.value.raw, node.start)
            },
        }).visit(parseSync(path, source).program)
    }
    expect(violations.sort()).toEqual([])
})

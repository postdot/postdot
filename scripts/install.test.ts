import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import {
    chmodSync,
    existsSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    statSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

/**
 * The installer as a person runs it: piped into `sh`, with a Docker and a curl that only write
 * down what they were asked. What the real ones do is checked by the image's own release tests.
 */
const SCRIPT = resolve(import.meta.dir, '../apps/docs/public/install.sh')
const source = readFileSync(SCRIPT, 'utf8')
const version = /^VERSION=(.+)$/m.exec(source)![1]!
const image = /^IMAGE=(.+)$/m.exec(source)![1]!

let home: string
beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'postdot-install-'))
    const tool = (name: string, body: string) => {
        writeFileSync(join(home, name), `#!/bin/sh\n${body}\n`)
        chmodSync(join(home, name), 0o755)
    }
    tool(
        'docker',
        `echo "$*" >> "${home}/asked"
case "$*" in
    "compose version --short") echo "\${COMPOSE_VERSION:-2.40.1}" ;;
    "volume inspect"*) [ -n "\${VOLUME_EXISTS:-}" ] ;;
    *"cat /data/bootstrap-token") echo one-time-token ;;
    *" backup "*) [ -z "\${BACKUP_FAILS:-}" ] ;;
esac`
    )
    // Nothing answers on a port: 7 is how curl says so.
    tool(
        'curl',
        `case "$*" in *127.0.0.1*) case " \${BUSY_PORTS:-} " in *" $(echo "$*" | sed 's/.*127.0.0.1:\\([0-9]*\\).*/\\1/') "*) exit 0 ;; esac; exit 7 ;; esac
while [ $# -gt 0 ]; do [ "$1" = --output ] && echo "services: {}" > "$2"; shift; done`
    )
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

function run(args: readonly string[] = [], env: Record<string, string> = {}) {
    // A session of its own has no terminal to ask on.
    const ran = Bun.spawnSync(['setsid', '-w', 'sh', '-s', '--', ...args], {
        cwd: home,
        env: { PATH: `${home}:${process.env.PATH}`, HOME: home, ...env },
        stdin: Buffer.from(source),
    })
    return { code: ran.exitCode, out: ran.stdout.toString(), err: ran.stderr.toString() }
}
const read = (path: string) => readFileSync(join(home, path), 'utf8')
const settings = (path = 'postdot/.env') =>
    Object.fromEntries(
        read(path)
            .split('\n')
            .filter(line => /^[A-Z_]+=/.test(line))
            .map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)])
    )

describe('a first installation', () => {
    it('writes private settings with secrets of its own, and prints the way in', () => {
        const { code, out } = run()
        expect(code).toBe(0)
        expect(out).toContain('http://127.0.0.1:3000/setup#token=one-time-token')
        const env = settings()
        const secrets = [
            env.BETTER_AUTH_SECRET,
            env.POSTDOT_MEDIA_PUBLIC_URL_SECRET,
            env.POSTDOT_PUBLISHER_ENCRYPTION_KEY,
        ]
        for (const secret of secrets) expect(secret).toMatch(/^[0-9a-f]{64}$/)
        expect(new Set(secrets).size).toBe(3)
        expect(env.POSTDOT_IMAGE).toBe(image)
        expect(statSync(join(home, 'postdot/.env')).mode & 0o777).toBe(0o600)
        expect(out).not.toContain(env.BETTER_AUTH_SECRET!)
    })

    it('takes the next free port, and says so everywhere', () => {
        const { out } = run([], { BUSY_PORTS: '3000 3001' })
        expect(out).toContain('http://127.0.0.1:3002/setup')
        expect(settings()).toMatchObject({
            POSTDOT_HTTP_PORT: '3002',
            BETTER_AUTH_URL: 'http://127.0.0.1:3002',
            POSTDOT_WEB_ORIGIN: 'http://127.0.0.1:3002',
        })
    })

    it('serves a domain over HTTPS', () => {
        expect(run(['--domain', 'posts.example.com']).out).toContain(
            'https://posts.example.com/setup'
        )
        expect(read('postdot/Caddyfile')).toStartWith('posts.example.com {')
        expect(settings().POSTDOT_TRUSTED_PROXIES).toBe('172.30.77.10/32')
        expect(read('postdot/compose.override.yaml')).toContain('ipv4_address: 172.30.77.10\n')
    })

    const refusals: readonly (readonly [
        string,
        readonly string[],
        Record<string, string>,
        string,
    ])[] = [
        ['data written with other keys', [], { VOLUME_EXISTS: '1' }, 'already holds data'],
        ['an old Docker Compose', [], { COMPOSE_VERSION: '2.35.0' }, 'too old'],
        ['a port in use', ['--port', '3000'], { BUSY_PORTS: '3000' }, 'already used'],
        ['an address as a domain', ['--domain', 'https://a.example/x'], {}, 'not a domain name'],
        ['a domain that writes in the proxy file', ['--domain', 'a.b {'], {}, 'not a domain name'],
        ['an unknown option', ['--force'], {}, 'not an option'],
    ]
    for (const [name, args, env, words] of refusals)
        it(`stops before writing anything on ${name}`, () => {
            const { code, err } = run(args, env)
            expect(code).toBe(1)
            expect(err).toContain(words)
            expect(existsSync(join(home, 'postdot/.env'))).toBe(false)
        })

    it('runs nothing when the download was cut', () => {
        const half = source.slice(0, source.indexOf('main "$@"'))
        const ran = Bun.spawnSync(['sh'], {
            cwd: home,
            env: { PATH: `${home}:${process.env.PATH}` },
            stdin: Buffer.from(half),
        })
        expect(ran.exitCode).toBe(0)
        expect(existsSync(join(home, 'asked'))).toBe(false)
    })
})

describe('an update', () => {
    const older = 'ghcr.io/postdot/postdot:0.1.0'
    const age = (to: string) => {
        run()
        writeFileSync(
            join(home, 'postdot/.env'),
            `${read('postdot/.env').replace(/^POSTDOT_IMAGE=.*$/m, `POSTDOT_IMAGE=${to}`)}MINE=kept\n`
        )
        writeFileSync(join(home, 'asked'), '')
    }

    it('copies the database first, then changes the image and nothing else', () => {
        age(older)
        const before = settings()
        expect(run(['--yes']).code).toBe(0)
        expect(settings()).toEqual({ ...before, POSTDOT_IMAGE: image, MINE: 'kept' })
        const asked = read('asked')
        expect(asked.indexOf(' backup ')).toBeGreaterThan(-1)
        expect(asked.indexOf(' backup ')).toBeLessThan(asked.indexOf('compose up'))
    })

    it('changes nothing when the copy fails, or when nobody can answer', () => {
        age(older)
        expect(run(['--yes'], { BACKUP_FAILS: '1' }).err).toContain('nothing was changed')
        expect(run().err).toContain('--yes')
        expect(settings().POSTDOT_IMAGE).toBe(older)
    })

    it('never goes back to an older version, nor replaces an image of somebody else', () => {
        age('ghcr.io/postdot/postdot:99.0.0')
        expect(run(['--yes']).err).toContain('newer than')
        age('registry.example.com/mine:1')
        expect(run(['--yes']).err).toContain('an image of its own')
    })

    it('starts what is already up to date', () => {
        run()
        expect(run().out).toContain(`Postdot ${version} is already installed`)
    })
})

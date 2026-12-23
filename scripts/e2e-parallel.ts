/**
 * Runs the whole Playwright suite the way CI does, in parallel shards on this machine.
 *
 *     bun run test:e2e:parallel            # 4 shards
 *     bun run test:e2e:parallel -- 6       # another shard count
 *
 * Studio is built once, then each shard serves that build with `vite preview`
 * (`POSTDOT_E2E_PRODUCTION_WEB=true`) against its own API, database, media directory and
 * ports, so shards never share state. The editor lab spec, which needs the development server,
 * and the password reset spec, which needs its own Mailpit, run alongside them. On a 16-thread machine, four shards took the suite from about
 * 50 minutes (one worker, development server) to under 10.
 *
 * Logs go to `test-results/parallel/`; the exit code is non-zero when any shard fails.
 */
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'

const root = join(import.meta.dir, '..')
const shards = Number(process.argv[2] ?? 4)
if (!Number.isInteger(shards) || shards < 1) throw new Error('Pass a positive shard count')
const logs = join(root, 'test-results', 'parallel')
// A shorter log would keep the end of the previous one.
await rm(logs, { recursive: true, force: true })
await mkdir(logs, { recursive: true })

const started = performance.now()
const build = Bun.spawn(['bun', 'run', 'build'], {
    cwd: join(root, 'apps/web'),
    stdout: Bun.file(join(logs, 'build.log')),
    stderr: Bun.file(join(logs, 'build.log')),
})
if ((await build.exited) !== 0) throw new Error(`Studio build failed, see ${logs}/build.log`)

function run(name: string, args: string[], env: Record<string, string>, command?: string[]) {
    const log = join(logs, `${name}.log`)
    const child = Bun.spawn(command ?? ['bunx', 'playwright', 'test', '--reporter=list', ...args], {
        cwd: root,
        env: { ...process.env, ...env },
        stdout: Bun.file(log),
        stderr: Bun.file(log),
    })
    return child.exited.then(async code => {
        const text = await Bun.file(log).text()
        const summary = text.match(/^\s+\d+ (?:passed|failed|flaky|skipped).*$/gm) ?? []
        return { name, code, summary: summary.map(line => line.trim()).join(', ') }
    })
}

const results = await Promise.all([
    ...Array.from({ length: shards }, (_, index) =>
        run(`shard-${index + 1}`, [`--shard=${index + 1}/${shards}`], {
            POSTDOT_E2E_PRODUCTION_WEB: 'true',
        })
    ),
    run('editor-lab', ['e2e/editor-experiment.spec.ts'], {}),
    run('password-reset', [], {}, ['bun', 'run', 'test:e2e:password-reset']),
])

for (const result of results)
    console.log(`${result.name}: ${result.summary || `exit ${result.code}`}`)
console.log(`${Math.round((performance.now() - started) / 1000)} s, logs in ${logs}`)
process.exit(results.some(result => result.code !== 0) ? 1 : 0)

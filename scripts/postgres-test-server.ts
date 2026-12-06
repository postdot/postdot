import { spawnSync } from 'node:child_process'

/**
 * Ephemeral PostgreSQL 18 settings for disposable test servers. Durability is
 * unnecessary because every database is created and discarded within one run.
 */
export const POSTGRES_TEST_IMAGE = 'postgres:18'

export const POSTGRES_TEST_TMPFS_MOUNT = '/var/lib/postgresql:rw,size=2g'

export const POSTGRES_TEST_SERVER_FLAGS = [
    '-c',
    'fsync=off',
    '-c',
    'synchronous_commit=off',
    '-c',
    'full_page_writes=off',
    '-c',
    'autovacuum=off',
    '-c',
    'wal_level=minimal',
    '-c',
    'max_wal_senders=0',
    '-c',
    'shared_buffers=64MB',
    '-c',
    'checkpoint_timeout=1h',
    '-c',
    'max_wal_size=4GB',
    '-c',
    'max_connections=300',
] as const

export interface DisposablePostgresServer {
    readonly url: string
    readonly containerName: string
    stop(): void
}

function capture(command: readonly string[]) {
    const result = spawnSync(command[0]!, command.slice(1), { encoding: 'utf8' })
    return { status: result.status ?? 1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' }
}

/**
 * Starts a disposable PostgreSQL 18 server tuned for ephemeral test runs, the
 * same version and tuning CI uses, removed when `stop()` is called.
 */
export function startPostgres(prefix = 'postdot-verify'): DisposablePostgresServer {
    const containerName = `${prefix}-${process.pid}-${Date.now().toString(36)}`
    const started = capture([
        'docker',
        'run',
        '--detach',
        '--rm',
        '--name',
        containerName,
        '--tmpfs',
        POSTGRES_TEST_TMPFS_MOUNT,
        '--env',
        'POSTGRES_USER=postdot',
        '--env',
        'POSTGRES_PASSWORD=postdot',
        '--env',
        'POSTGRES_DB=postdot',
        '--publish',
        '127.0.0.1::5432',
        POSTGRES_TEST_IMAGE,
        ...POSTGRES_TEST_SERVER_FLAGS,
    ])
    if (started.status !== 0) {
        throw new Error(
            `PostgreSQL proof needs Docker or POSTDOT_TEST_POSTGRES_URL: ${started.stderr.trim()}`
        )
    }
    let stopped = false
    const stop = () => {
        if (stopped) return
        stopped = true
        void capture(['docker', 'rm', '--force', containerName])
    }
    const port = capture(['docker', 'port', containerName, '5432/tcp'])
        .stdout.trim()
        .split(':')
        .at(-1)
    for (let attempt = 0; attempt < 240; attempt += 1) {
        // pg_isready answers before the init scripts finish; a real query proves readiness.
        const ready = capture([
            'docker',
            'exec',
            containerName,
            'psql',
            '--username=postdot',
            '--dbname=postdot',
            '--host=127.0.0.1',
            '--command=select 1',
        ])
        if (ready.status === 0) {
            return {
                url: `postgres://postdot:postdot@127.0.0.1:${port}/postdot`,
                containerName,
                stop,
            }
        }
        Bun.sleepSync(250)
    }
    stop()
    throw new Error('The disposable PostgreSQL server did not become ready')
}

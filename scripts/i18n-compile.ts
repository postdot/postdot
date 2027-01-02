import { Database } from 'bun:sqlite'
import { createHash } from 'node:crypto'
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    renameSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import { join, relative, resolve } from 'node:path'

import { splitLocales } from './i18n-split-locales'

const rootDirectory = resolve(import.meta.dir, '..')
const webDirectory = join(rootDirectory, 'apps/web')
const sourceDirectory = join(webDirectory, 'src')
const workDirectory = join(webDirectory, '.i18n')
const stampPath = join(workDirectory, 'catalog.json')
const outputDirectories = ['paraglide', 'locales']

function listFiles(directory: string): string[] {
    return readdirSync(directory, { recursive: true, withFileTypes: true })
        .filter(entry => entry.isFile())
        .map(entry => join(entry.parentPath, entry.name))
}

function fingerprint(): string {
    const project = join(webDirectory, 'project.inlang')
    const inputs = [
        import.meta.path,
        join(import.meta.dir, 'i18n-split-locales.ts'),
        join(rootDirectory, 'bun.lock'),
        ...listFiles(join(webDirectory, 'messages')),
        join(project, 'settings.json'),
        ...readdirSync(project)
            .filter(name => name.startsWith('paraglide.config.'))
            .map(name => join(project, name)),
    ]
    const hash = createHash('sha256')
    for (const path of inputs.sort()) {
        const contents = readFileSync(path)
        hash.update(JSON.stringify([relative(rootDirectory, path), contents.length]))
        hash.update(contents)
    }
    return hash.digest('hex')
}

function isCurrent(digest: string): boolean {
    if (!existsSync(stampPath)) return false
    const stamp: { digest: string; files: string[] } = JSON.parse(readFileSync(stampPath, 'utf8'))
    return (
        stamp.digest === digest &&
        stamp.files.every(file => existsSync(join(sourceDirectory, file)))
    )
}

// Each replacement is atomic. Keep unchanged files in place so Vite only sees real edits.
function publishDirectory(staged: string, destination: string): void {
    if (!existsSync(destination)) {
        renameSync(staged, destination)
        return
    }

    const entries = readdirSync(staged, { withFileTypes: true })
    const names = new Set(entries.map(entry => entry.name))
    for (const entry of entries) {
        const from = join(staged, entry.name)
        const to = join(destination, entry.name)
        if (entry.isDirectory()) {
            publishDirectory(from, to)
        } else if (!existsSync(to) || !readFileSync(to).equals(readFileSync(from))) {
            renameSync(from, to)
        }
    }

    for (const name of readdirSync(destination)) {
        if (!names.has(name)) rmSync(join(destination, name), { recursive: true })
    }
}

function runParaglide(outdir: string): void {
    const result = Bun.spawnSync(
        [
            'bunx',
            'paraglide-js',
            'compile',
            '--project',
            './project.inlang',
            '--outdir',
            outdir,
            '--strategy',
            'localStorage',
            'preferredLanguage',
            'baseLocale',
            '--is-server',
            "import.meta.env?.SSR ?? typeof window === 'undefined'",
            '--emit-ts-declarations',
            '--output-structure',
            'message-modules',
        ],
        { cwd: webDirectory, stdout: 'inherit', stderr: 'inherit' }
    )
    if (result.exitCode !== 0) {
        throw new Error(`Paraglide compile failed with exit code ${result.exitCode}`)
    }
}

mkdirSync(workDirectory, { recursive: true })
const lock = new Database(join(workDirectory, 'compile.sqlite'))
try {
    // The OS releases SQLite's write lock if a compiler process exits unexpectedly.
    lock.run('PRAGMA busy_timeout = 120000')
    lock.run('BEGIN IMMEDIATE')

    for (;;) {
        const digest = fingerprint()
        if (isCurrent(digest)) break

        const stage = mkdtempSync(join(workDirectory, 'compile-'))
        try {
            const paraglide = join(stage, 'paraglide')
            try {
                runParaglide(paraglide)
            } catch (error) {
                // On a busy machine its worker sometimes dies while it opens. A new process with an
                // empty folder starts from nothing, so a second try is safe; a real error stays.
                console.warn(`Trying the message catalog once more: ${String(error)}`)
                rmSync(paraglide, { recursive: true, force: true })
                runParaglide(paraglide)
            }
            await splitLocales(paraglide, join(stage, 'locales'))

            // An edit during compilation must be compiled again before publication.
            if (digest !== fingerprint()) continue

            const files = outputDirectories.flatMap(directory =>
                listFiles(join(stage, directory)).map(path => relative(stage, path))
            )
            rmSync(stampPath, { force: true })
            mkdirSync(sourceDirectory, { recursive: true })
            for (const directory of outputDirectories) {
                publishDirectory(join(stage, directory), join(sourceDirectory, directory))
            }
            const stagedStamp = join(stage, 'catalog.json')
            writeFileSync(stagedStamp, JSON.stringify({ digest, files }))
            renameSync(stagedStamp, stampPath)
            break
        } finally {
            rmSync(stage, { recursive: true, force: true })
        }
    }
} finally {
    lock.close()
}

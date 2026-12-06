import { expect, test } from 'bun:test'
import { cp, mkdir, mkdtemp, readdir, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

test('concurrent compiles leave every locale with the full catalog', async () => {
    const fixture = await mkdtemp(join(tmpdir(), 'postdot-i18n-'))
    const scripts = join(fixture, 'scripts')
    const web = join(fixture, 'apps/web')
    const project = join(import.meta.dir, '../apps/web')

    try {
        await Promise.all([mkdir(scripts), mkdir(join(web, 'project.inlang'), { recursive: true })])
        await Promise.all([
            ...['i18n-compile.ts', 'i18n-split-locales.ts'].map(file =>
                cp(join(import.meta.dir, file), join(scripts, file))
            ),
            ...['messages', 'project.inlang/settings.json', 'package.json'].map(path =>
                cp(join(project, path), join(web, path), { recursive: true })
            ),
            cp(join(import.meta.dir, '../bun.lock'), join(fixture, 'bun.lock')),
            symlink(join(project, 'node_modules'), join(web, 'node_modules'), 'junction'),
        ])

        const compile = async () => {
            const child = Bun.spawn([process.execPath, join(scripts, 'i18n-compile.ts')], {
                stdout: 'pipe',
                stderr: 'pipe',
            })
            return Promise.all([
                child.exited,
                new Response(child.stdout).text(),
                new Response(child.stderr).text(),
            ])
        }

        for (const [status, stdout, stderr] of await Promise.all([compile(), compile()])) {
            expect(status, stdout + stderr).toBe(0)
        }

        const settings: { baseLocale: string; locales: string[] } = await Bun.file(
            join(web, 'project.inlang/settings.json')
        ).json()
        const source = await Bun.file(join(web, 'messages', `${settings.baseLocale}.json`)).json()
        const expected = Object.keys(source)
            .filter(key => key !== '$schema')
            .sort()
        expect(expected.length).toBeGreaterThan(0)

        const modules = await readdir(join(web, 'src/paraglide/messages'))
        const baseKeys = modules
            .filter(name => name.endsWith('.js') && !name.startsWith('_index'))
            .map(name => name.slice(0, -3))
            .sort()
        expect(baseKeys, settings.baseLocale).toEqual(expected)

        for (const locale of settings.locales) {
            if (locale === settings.baseLocale) continue
            const path = join(web, 'src/locales', `${locale}.js`)
            const { default: catalog } = await import(pathToFileURL(path).href)
            expect(Object.keys(catalog).sort(), locale).toEqual(expected)
        }
    } finally {
        await rm(fixture, { recursive: true, force: true })
    }
}, 30_000)

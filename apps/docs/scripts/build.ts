/**
 * Builds the static site: generated content, social images, prerender, then
 * the checks on the output. The prerenderer logs a render failure and still
 * exits 0, shipping a page without its server render, so the log is checked.
 */
import { appendFile, readFile, rm, writeFile } from 'node:fs/promises'

import { parseErrorReportingDsn } from '@postdot/browser-errors/dsn'
import { loadEnv } from 'vite'

import { defaultLocale, translatedLocales } from '../src/lib/i18n'

const env = loadEnv('production', process.cwd(), '')
const docsDsn = env.VITE_SENTRY_DSN
const reporting = docsDsn ? parseErrorReportingDsn(docsDsn) : null
if (docsDsn && !reporting) throw new Error('VITE_SENTRY_DSN must be a valid browser DSN')

const log = 'build.log'
await writeFile(log, '')

async function run(command: string[], capture = false) {
    const process = Bun.spawn(command, { stdout: 'pipe', stderr: 'pipe' })
    const pipe = async (stream: ReadableStream<Uint8Array>, target: typeof Bun.stdout) => {
        for await (const chunk of stream) {
            target.write(chunk)
            if (capture) await appendFile(log, chunk)
        }
    }
    await Promise.all([pipe(process.stdout, Bun.stdout), pipe(process.stderr, Bun.stderr)])
    if ((await process.exited) !== 0) throw new Error(`Failed: ${command.join(' ')}`)
}

await rm('dist', { recursive: true, force: true })
await writeFile(
    'public/_redirects',
    [
        '/compare /alternatives 301',
        '/compare/ /alternatives 301',
        '/compare/:slug /alternatives/:slug 301',
        '/compare/:slug/ /alternatives/:slug 301',
        '/docs/reference/search/searchPostbot /docs/reference/search/searchPostdot 301',
        '/docs/reference/search/searchPostbot/ /docs/reference/search/searchPostdot 301',
        '/docs/reference/configuration/testAssistantSettings /docs/reference/configuration/testAssistantConnection 301',
        '/docs/reference/configuration/testAssistantSettings/ /docs/reference/configuration/testAssistantConnection 301',
        // Localized compare redirects stay inside their locale.
        ...translatedLocales.flatMap(locale => [
            `/${locale}/compare /${locale}/alternatives 301`,
            `/${locale}/compare/ /${locale}/alternatives 301`,
            `/${locale}/compare/:slug /${locale}/alternatives/:slug 301`,
            `/${locale}/compare/:slug/ /${locale}/alternatives/:slug 301`,
        ]),
        // English is served without a prefix, so its prefix is only an alias.
        `/${defaultLocale} / 301`,
        `/${defaultLocale}/ / 301`,
        `/${defaultLocale}/docs /docs 301`,
        `/${defaultLocale}/legal /legal 301`,
        `/${defaultLocale}/privacy /privacy 301`,
        `/${defaultLocale}/blog /blog 301`,
        `/${defaultLocale}/features /features 301`,
        `/${defaultLocale}/alternatives /alternatives 301`,
        `/${defaultLocale}/compare /alternatives 301`,
        // A bare locale is the localized landing page now, so it is prerendered
        // (see vite.config.ts) instead of redirecting to the documentation.
        // The rules with a splat stay last: Cloudflare matches in order.
        `/${defaultLocale}/blog/* /blog/:splat 301`,
        `/${defaultLocale}/features/* /features/:splat 301`,
        `/${defaultLocale}/alternatives/* /alternatives/:splat 301`,
        `/${defaultLocale}/compare/* /alternatives/:splat 301`,
        `/${defaultLocale}/docs/* /docs/:splat 301`,
        '',
    ].join('\n')
)
// Translations and catalogs are checked before anything is built, so a missing
// string fails in seconds instead of after a full prerender.
await run(['bun', 'run', 'check:i18n'])
await run(['bun', 'run', 'sync:content'])
await run(['bun', 'run', 'sync:umami'])
await run(['bun', 'scripts/generate-icons.ts'])
await run(['bun', 'run', 'generate:og'])
await run(['bunx', '--bun', 'vite', 'build'], true)
const output = await Bun.file(log).text()
if (/Error in render|^\[prerender\]\s+(error|failed)\b/im.test(output)) {
    throw new Error(`The prerender reported errors; see ${log}.`)
}
const origins = new Set(["'self'"])
if (reporting) origins.add(reporting.origin)
const analytics = URL.parse(process.env.POSTDOT_UMAMI_URL ?? '')
if (analytics && /^https?:\/\/[\da-z.:[\]-]+$/i.test(analytics.origin))
    origins.add(analytics.origin)
const headersPath = 'dist/client/_headers'
const headers = await readFile(headersPath, 'utf8')
const policy = `Content-Security-Policy: connect-src ${[...origins].join(' ')}`
await writeFile(headersPath, headers.replace('/*\n', `/*\n  ${policy}\n`))
await run(['bun', 'run', 'check:links'])
await run(['bun', 'run', 'check:llms'])
await run(['bun', 'run', 'check:og'])
await run(['bun', 'scripts/check-editorial.ts'])

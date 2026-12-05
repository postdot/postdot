import { resolve } from 'node:path'

const root = resolve(import.meta.dir, '../dist/client')
const headers = await Bun.file(`${root}/_headers`).text()
if (!/^\/llms\.mdx\/\*\n(?:[ \t]+[^\n]+\n)*[ \t]+X-Robots-Tag:\s*noindex\b/m.test(headers)) {
    throw new Error('Missing X-Robots-Tag: noindex header for /llms.mdx/* in _headers')
}
const redirects = await Bun.file(`${root}/_redirects`).text()
for (const line of redirects.split('\n')) {
    const [, target] = line.trim().split(/\s+/)
    if (!target || target.includes(':')) continue
    if (
        !(await Bun.file(`${root}${target}.html`).exists()) &&
        !(await Bun.file(`${root}${target}/index.html`).exists())
    ) {
        throw new Error(`Redirect target missing from export: ${target}`)
    }
}
const index = await Bun.file(`${root}/llms.txt`).text()
const full = await Bun.file(`${root}/llms-full.txt`).text()
let count = 0
for await (const relative of new Bun.Glob('llms.mdx/docs/**/content.md').scan(root)) {
    const text = await Bun.file(`${root}/${relative}`).text()
    const url = /^URL: (\/docs[^\n]*)$/m.exec(text)?.[1]
    if (!url || !text.startsWith('# ') || text.length < 120 || text.includes('<Component ')) {
        throw new Error(`Missing or unrendered Markdown: ${relative}`)
    }
    if (!(await Bun.file(`${root}${url}.html`).exists())) {
        throw new Error(`Markdown has no documentation page: ${url}`)
    }
    if (!index.includes(`](/${relative})`) || !full.includes(text.trim())) {
        throw new Error(`Markdown missing from LLM indexes: ${relative}`)
    }
    if (url.includes('/reference/') && text.includes('```json')) {
        const json = /```json\n([\s\S]*?)\n```/.exec(text)?.[1]
        if (!json || !JSON.parse(json).paths) throw new Error(`Missing API contract: ${relative}`)
    }
    count++
}
let pages = 0
for await (const _file of new Bun.Glob('docs/**/*.html').scan(root)) pages++
if (await Bun.file(`${root}/docs.html`).exists()) pages++
if (count === 0 || count !== pages) throw new Error(`Markdown coverage: ${count}/${pages}`)
const lesson = await Bun.file(`${root}/llms.mdx/docs/first-publication/content.md`).text()
for (const phrase of [
    'Choose a project',
    'Review your draft',
    'Schedule it',
    '/docs/automation#create-a-draft-for-review',
]) {
    if (!lesson.includes(phrase)) throw new Error(`Missing lesson content: ${phrase}`)
}
if (
    !index.includes('## Report a problem') ||
    !index.includes('](/llms.mdx/docs/help/content.md)')
) {
    throw new Error('llms.txt must invite reports through the Get help page')
}
const help = await Bun.file(`${root}/llms.mdx/docs/help/content.md`).text()
for (const phrase of ['Report with your agent', 'template=bug_report.yml', 'Before you submit']) {
    if (!help.includes(phrase)) throw new Error(`Missing help content: ${phrase}`)
}
if (/<\/?Steps?\b/.test(lesson)) throw new Error('Steps must preserve readable Markdown children')
console.log(`LLM export: ${count} pages, complete indexes and readable lesson/API content.`)

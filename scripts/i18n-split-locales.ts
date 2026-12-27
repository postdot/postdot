import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'

const NON_BASE_LOCALES = [
    'fr',
    'es',
    'de',
    'it',
    'pt',
    'nl',
    'pl',
    'ja',
    'zh',
    'ko',
    'id',
    'ru',
    'tr',
    'vi',
    'th',
    'hi',
    'pt-pt',
    'ar',
    'fa',
    'ur',
] as const
type NonBaseLocale = (typeof NON_BASE_LOCALES)[number]

const catalogDeclaration = `declare const catalog: Record<string, Function>
export default catalog
`

/**
 * Paraglide names each catalog constant after the locale, so a hyphenated Studio
 * tag such as `pt-pt` reaches the generated module as the identifier `pt_pt`.
 */
export function localeIdentifier(locale: string) {
    return locale.replaceAll(/[^a-zA-Z0-9_]/g, '_')
}

export async function splitLocales(paraglideDirectory: string, localesDirectory: string) {
    await mkdir(localesDirectory, { recursive: true })

    const messagesDirectory = join(paraglideDirectory, 'messages')
    const entries = await readdir(messagesDirectory)
    const jsFiles = entries
        .filter(entry => entry.endsWith('.js') && !entry.startsWith('_index'))
        .sort()
    if (jsFiles.length === 0) throw new Error('Paraglide generated no message modules')

    const localeCatalogEntries = Object.fromEntries(
        NON_BASE_LOCALES.map(loc => [loc, [] as string[]])
    ) as Record<NonBaseLocale, string[]>

    const needsRegistryForLocale = Object.fromEntries(
        NON_BASE_LOCALES.map(loc => [loc, false])
    ) as Record<NonBaseLocale, boolean>

    for (const filename of jsFiles) {
        const id = filename.replace(/\.js$/, '')
        const filePath = join(messagesDirectory, filename)
        const content = await readFile(filePath, 'utf8')

        // 1. Locate en
        const enPrefix = `const en_${id} = `
        const enStart = content.indexOf(enPrefix)
        if (enStart === -1) throw new Error(`Missing base translation in ${filename}`)

        // Header before en
        const header = content.slice(0, enStart).trimEnd()

        // 2. Locate each non-base locale in declaration order; each body ends where the
        // next one starts.
        const starts: { prefixEnd: number; start: number }[] = []
        let searchFrom = enStart
        for (const loc of NON_BASE_LOCALES) {
            const prefix = `\nconst ${localeIdentifier(loc)}_${id} = `
            const start = content.indexOf(prefix, searchFrom)
            if (start === -1) throw new Error(`Missing ${loc} translation in ${filename}`)
            starts.push({ start, prefixEnd: start + prefix.length })
            searchFrom = start
        }

        const enCode = content
            .slice(enStart + enPrefix.length, starts[0]!.start)
            .trim()
            .replace(/;+$/, '')

        // 3. Locate export section (after the last locale)
        const lastStart = starts.at(-1)!.start
        const exportIdx = content.indexOf(`export const ${id} = `, lastStart)
        if (exportIdx === -1) throw new Error(`Missing message export in ${filename}`)

        // Find the comment right before export const {id}
        const commentStart = content.lastIndexOf('/**', exportIdx)
        const lastEnd = commentStart !== -1 ? commentStart : exportIdx

        // Save translations
        NON_BASE_LOCALES.forEach((loc, index) => {
            const end = index + 1 < starts.length ? starts[index + 1]!.start : lastEnd
            const code = content.slice(starts[index]!.prefixEnd, end).trim().replace(/;+$/, '')
            if (code.includes('registry.')) {
                needsRegistryForLocale[loc] = true
            }
            localeCatalogEntries[loc].push(`    ${JSON.stringify(id)}: ${code},`)
        })

        // Extract export section: from commentStart (or exportIdx) to end
        const exportSection = content.slice(commentStart !== -1 ? commentStart : exportIdx)

        // Replace the body of export const {id}
        const oldBodyPattern = new RegExp(
            NON_BASE_LOCALES.map(
                loc =>
                    `\\tif \\(locale === "${loc}"\\) return ${localeIdentifier(loc)}_${id}\\(inputs\\)\\n`
            ).join('') + `\\treturn en_${id}\\(inputs\\)`
        )

        const dispatch = (args: string) =>
            `if (locale !== "en") {\n` +
            `\t\tconst __fn = getLocaleTranslation(locale, ${JSON.stringify(id)})\n` +
            `\t\tif (__fn) return __fn(${args})\n` +
            `\t}\n` +
            `\treturn en_${id}(${args})`

        let rewrittenExport = exportSection.replace(oldBodyPattern, `\t${dispatch('inputs')}`)

        if (rewrittenExport === exportSection) {
            rewrittenExport = exportSection.replace(
                new RegExp(`if \\(locale === "fr"\\)[\\s\\S]*?return en_${id}\\((.*?)\\)`),
                (_match, args: string) => dispatch(args)
            )
        }
        if (rewrittenExport === exportSection) {
            throw new Error(`Could not rewrite the translation dispatch in ${filename}`)
        }

        const importLoader = "import { getLocaleTranslation } from '@/lib/i18n-store.js';\n"
        const finalHeader = header.includes("from '../runtime.js';")
            ? header.replace("from '../runtime.js';", "from '../runtime.js';\n" + importLoader)
            : header + '\n' + importLoader

        const rewritten = `${finalHeader}\n\nconst en_${id} = ${enCode};\n\n${rewrittenExport}`
        await writeFile(filePath, rewritten, 'utf8')
    }

    // Write catalog files for non-base locales
    for (const loc of NON_BASE_LOCALES) {
        const catContent = [
            '/* eslint-disable */',
            ...(needsRegistryForLocale[loc]
                ? ["import * as registry from '../paraglide/registry.js';"]
                : []),
            "/** @typedef {import('../paraglide/runtime.js').LocalizedString} LocalizedString */",
            '',
            'export default {',
            ...localeCatalogEntries[loc],
            '};',
            '',
        ].join('\n')
        await writeFile(join(localesDirectory, `${loc}.js`), catContent, 'utf8')
        // Without it, the type check infers thousands of functions for each language: minutes.
        await writeFile(join(localesDirectory, `${loc}.d.ts`), catalogDeclaration, 'utf8')
    }

    console.log(
        `[i18n] Successfully decoupled ${jsFiles.length} messages into separate locale chunks`
    )
}

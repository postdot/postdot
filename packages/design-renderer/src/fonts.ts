import { readFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'

/** The faces the renderer writes with: the very files Studio serves to browsers. */
export interface FontManifest {
    readonly faces: readonly Face[]
    /** Families in order of preference, by typeface of the editor. */
    readonly stacks: Readonly<Record<string, readonly string[]>>
}

/** A browser uses the fonts of its machine for these; the server has faces of its own. */
const INSTEAD: Readonly<Record<string, readonly string[]>> = {
    system: ['Inter Variable'],
    serif: ['Lora Variable'],
    mono: ['JetBrains Mono Variable'],
}
/** Letters Studio leaves to the machine of whoever reads it. */
const OWN = [
    '@fontsource-variable/noto-sans-thai/index.css',
    '@fontsource/noto-sans-kr/korean-400.css',
    '@fontsource/noto-sans-kr/korean-700.css',
]
/** For letters a face does not have. The last ones are installed with the system. */
const EVERYWHERE = [
    'Noto Sans Arabic',
    'Inter Variable',
    'Poppins',
    'Noto Sans Thai Variable',
    'Noto Sans KR',
]
const INSTALLED = ['Droid Sans Fallback', 'Noto Color Emoji', 'Twemoji']

interface Face {
    readonly file: string
    readonly family: string
    /** As CSS writes it: one weight, or the first and last of a variable face. */
    readonly weight: string
}

/** Each file of a style sheet, under a name of its own when it only holds some letters. */
function facesOf(sheet: string): Face[] {
    const css = readFileSync(sheet, 'utf8')
    return [...css.matchAll(/@font-face\s*\{([^}]*)\}/gu)].flatMap(([, block = '']) => {
        const family = /font-family:\s*['"]([^'"]+)/u.exec(block)?.[1]
        const url = /url\(\s*['"]?([^'")]+\.woff2)/u.exec(block)?.[1]
        if (family === undefined || url === undefined || /font-style:\s*italic/u.test(block))
            return []
        const subset =
            /-(latin-ext|cyrillic-ext|cyrillic|greek-ext|greek|vietnamese|arabic|devanagari|thai|hebrew|symbols2|symbols|math)(?=[-.])/u.exec(
                basename(url)
            )?.[1]
        // `noto-sans-arabic.woff2` is a whole face whose name happens to end that way.
        const whole = subset === undefined || family.toLowerCase().includes(subset)
        return [
            {
                file: resolve(dirname(sheet), url),
                family: whole ? family : `${family} ${subset}`,
                weight: /font-weight:\s*([\d ]+)/u.exec(block)?.[1]?.trim() ?? '400',
            },
        ]
    })
}

/** Reads the fonts of the editor from the sources of Postdot. */
export function collectFonts(root: string): FontManifest {
    const web = join(root, 'apps/web')
    const sheet = join(web, 'src/components/image-editor/model/fonts.css')
    const css = readFileSync(sheet, 'utf8')
    const packages = [...css.matchAll(/@import '(@fontsource[^']+)'/gu)].map(([, name = '']) =>
        join(web, 'node_modules', name)
    )
    const faces = [
        ...facesOf(join(root, 'packages/ui/src/styles/globals.css')),
        ...packages.flatMap(facesOf),
        ...OWN.flatMap(name => facesOf(join(root, 'packages/design-renderer/node_modules', name))),
    ]
    const families = [...new Set(faces.map(({ family }) => family))]
    const withLetters = (names: readonly string[]) => [
        ...new Set([
            ...names,
            ...names.flatMap(name => families.filter(family => family.startsWith(`${name} `))),
        ]),
    ]
    const known = withLetters(EVERYWHERE)
    const stacks: Record<string, readonly string[]> = {}
    for (const [, typeface = '', value = ''] of css.matchAll(
        /--font-canvas-([\w-]+):\s*([^;]+);/gu
    )) {
        if (typeface === 'script' || typeface in stacks) continue
        const named = [...value.matchAll(/'([^']+)'/gu)].map(([, name = '']) => name)
        const own = INSTEAD[typeface] ?? named.filter(name => families.includes(name))
        stacks[typeface] = [
            ...new Set([...own.flatMap(name => withLetters([name])), ...known, ...INSTALLED]),
        ]
    }
    return { faces, stacks }
}

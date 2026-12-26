import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

import { createManifest } from './manifest'

const root = import.meta.dirname

/** The names browsers give the locales whose Postdot name differs. */
const browserLocales: Readonly<Record<string, string>> = {
    pt: 'pt_BR',
    'pt-pt': 'pt_PT',
    zh: 'zh_CN',
}

/** The manifest, the icons and the words, in the places where the browser looks for them. */
function extensionFiles(): Plugin {
    return {
        name: 'postdot-extension-files',
        generateBundle() {
            const emit = (fileName: string, source: string | Uint8Array) =>
                this.emitFile({ type: 'asset', fileName, source })
            const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
                version: string
            }
            emit('manifest.json', JSON.stringify(createManifest(version), null, 4))
            for (const icon of readdirSync(join(root, 'icons')))
                emit(icon, readFileSync(join(root, 'icons', icon)))
            for (const file of readdirSync(join(root, 'messages'))) {
                const locale = file.replace('.json', '')
                const words = JSON.parse(
                    readFileSync(join(root, 'messages', file), 'utf8')
                ) as Record<string, string>
                emit(
                    `_locales/${browserLocales[locale] ?? locale}/messages.json`,
                    JSON.stringify(
                        Object.fromEntries(
                            Object.entries(words).map(([key, message]) => [key, { message }])
                        )
                    )
                )
            }
        },
    }
}

export default defineConfig({
    plugins: [react(), tailwindcss(), extensionFiles()],
    build: {
        chunkSizeWarningLimit: 700,
        target: 'chrome120',
        modulePreload: { polyfill: false },
        rolldownOptions: {
            input: { panel: join(root, 'panel.html'), worker: join(root, 'src/worker.ts') },
            output: {
                entryFileNames: chunk =>
                    chunk.name === 'worker' ? 'worker.js' : 'assets/[name]-[hash].js',
            },
        },
    },
})

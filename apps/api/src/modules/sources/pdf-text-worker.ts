/**
 * Reads the text of one PDF or Office/document file in a process of its own.
 *
 * Launched by `file-reader.ts` with the file bytes on stdin, optional format
 * argument (`pdf` by default, or `docx`/`xlsx`/`pptx`/`odt`/`ods`/`odp`/
 * `epub`/`html`/`rtf`), and stripped environment variables. The parent kills it
 * at its time and memory limits; a hostile or merely huge document can neither
 * block the server nor outlive its own memory. `unpdf` is imported only here,
 * so the compiled server binary stays free of the PDF parser.
 */
import { extractText } from 'unpdf'

import { extractOfficeDocument, OfficeReadError, type OfficeFormat } from './office-reader'

const officeFormats = new Set<OfficeFormat>([
    'docx',
    'xlsx',
    'pptx',
    'odt',
    'ods',
    'odp',
    'epub',
    'html',
    'rtf',
])

async function main() {
    const format = Bun.argv[2] ?? 'pdf'
    const bytes = new Uint8Array(await new Response(Bun.stdin.stream()).arrayBuffer())
    if (format === 'pdf') {
        const result = await extractText(bytes, { mergePages: false })
        const pages = Array.isArray(result.text) ? result.text : [result.text]
        process.stdout.write(JSON.stringify({ pages }))
        return
    }
    if (officeFormats.has(format as OfficeFormat)) {
        const result = extractOfficeDocument(format as OfficeFormat, bytes)
        process.stdout.write(JSON.stringify(result))
        return
    }
    process.stderr.write(`Unsupported worker format: ${format}`)
    process.exit(1)
}

main().catch(error => {
    if (error instanceof OfficeReadError) {
        process.stderr.write(JSON.stringify({ code: error.code, message: error.message }))
        process.exit(2)
    }
    process.stderr.write(error instanceof Error ? error.message : String(error))
    process.exit(1)
})

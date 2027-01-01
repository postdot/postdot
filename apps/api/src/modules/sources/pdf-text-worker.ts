/**
 * Reads the text of one PDF, page by page, in a process of its own.
 *
 * Launched by `file-reader.ts` with the PDF bytes on stdin and stripped
 * environment variables. The parent kills it at its time and memory limits;
 * a hostile or merely huge PDF can neither block the server nor outlive its
 * own memory. `unpdf` is imported only here, so the compiled server binary
 * stays free of the PDF parser.
 */
import { extractText } from 'unpdf'

async function main() {
    const bytes = new Uint8Array(await new Response(Bun.stdin.stream()).arrayBuffer())
    const result = await extractText(bytes, { mergePages: false })
    const pages = Array.isArray(result.text) ? result.text : [result.text]
    process.stdout.write(JSON.stringify({ pages }))
}

main().catch(error => {
    process.stderr.write(error instanceof Error ? error.message : String(error))
    process.exit(1)
})

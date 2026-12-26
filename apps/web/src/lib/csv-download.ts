/**
 * Gives a CSV document of the server to the person as a file. A spreadsheet reads the mark
 * in front of it to know that the text is UTF-8; reading a response takes that mark away.
 */
export function downloadCsv(filename: string, csv: string): void {
    const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }))
    try {
        const link = document.createElement('a')
        link.href = url
        link.download = filename
        document.body.append(link)
        link.click()
        link.remove()
    } finally {
        window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    }
}

export const performanceCsvName = (projectId: string, at: number): string =>
    `postdot-performance-${projectId}-${new Date(at).toISOString().slice(0, 10)}.csv`

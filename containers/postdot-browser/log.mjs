// Structured, secret-free diagnostics for the browser sidecar.
//
// One JSON object per line: info on stdout, errors on stderr. Fields are
// chosen at the call site: session references are short prefixes and
// timings are numbers. Free text goes through redactForLog first. Never
// log page text, frame bytes, lease or browser tokens, or URLs with
// query strings or fragments.
export function redactForLog(value) {
    if (typeof value !== 'string') return value
    const redacted = value
        .replace(/\bBearer\s+\S+/gi, 'Bearer [redacted]')
        .replace(/\b(authorization)\s*:\s*(?!Bearer\b)\S+/gi, '$1: [redacted]')
        .replace(/\b(?:set-cookie|cookie)\s*:\s*[^\n]*/gi, match => {
            return `${match.slice(0, match.indexOf(':') + 1)} [redacted]`
        })
        .replace(
            /("(?:leaseToken|accessToken|refreshToken|token|secret|password)"\s*:\s*")[^"]*(")/gi,
            '$1[redacted]$2'
        )
        .replace(
            /\b(leaseToken|accessToken|refreshToken|token|secret|password)(\s*[:=]\s*)[^\s&"',}\]]+/gi,
            '$1$2[redacted]'
        )
        .replace(/\bhttps?:\/\/[^\s'"<>]+/gi, url => {
            // Origin only: URL pathnames carry reset tokens, and queries
            // and fragments are never logged.
            try {
                return new URL(url).origin
            } catch {
                return '[redacted url]'
            }
        })
    return redacted.length > 300 ? `${redacted.slice(0, 300)}...` : redacted
}

// Playwright error messages embed page content: aria text nodes, "aka"
// element descriptions and the text of the elements they waited for can
// all carry an email address or other page text. Strip those shapes,
// then run the secret redaction, and bound the length.
export function errorReasonForLog(value) {
    const text = typeof value === 'string' ? value : String(value ?? 'Error')
    const stripped = text
        .replace(/\baka\s+"[^"]*"/gi, 'aka [redacted]')
        .replace(/\baka\s+'[^']*'/gi, "aka '[redacted]'")
        .replace(/^\s*-\s*text:.*$/gim, '[page text redacted]')
        .replace(/\b[\w.+-]+@[\w-]+\.[\w.]+\b/g, '[redacted]')
    return redactForLog(stripped)
}

const sensitiveFieldKey =
    /^(?:lease[_-]?token|access[_-]?token|refresh[_-]?token|token|secret|password|cookie|set-cookie|authorization)$/i

function redactFields(value, seen = new Set()) {
    if (typeof value === 'string') return redactForLog(value)
    if (Array.isArray(value)) return value.map(item => redactFields(item, seen))
    if (value instanceof Error) {
        return { name: value.name, reason: errorReasonForLog(value.message) }
    }
    if (value && typeof value === 'object') {
        if (seen.has(value)) return '[redacted]'
        seen.add(value)
        const out = {}
        for (const [key, entry] of Object.entries(value)) {
            out[key] = sensitiveFieldKey.test(key) ? '[redacted]' : redactFields(entry, seen)
        }
        seen.delete(value)
        return out
    }
    return value
}

function write(level, event, fields) {
    const safe = redactFields(fields)
    const body = safe && typeof safe === 'object' && !Array.isArray(safe) ? safe : { value: safe }
    const line = JSON.stringify({ ts: new Date().toISOString(), level, event, ...body })
    if (level === 'error') {
        console.error(line)
    } else {
        console.info(line)
    }
}

export function logInfo(event, fields = {}) {
    write('info', event, fields)
}

export function logError(event, fields = {}) {
    write('error', event, fields)
}

export function sessionRef(id) {
    return typeof id === 'string' && id.length > 8 ? id.slice(0, 8) : 'unknown'
}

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
        .replace(/\b(?:leaseToken|token|secret|password)=[^\s&]+/gi, match => {
            return `${match.split('=')[0]}=[redacted]`
        })
        .replace(/\bhttps?:\/\/[^\s'"<>]+/gi, url => {
            try {
                const parsed = new URL(url)
                return `${parsed.origin}${parsed.pathname}`
            } catch {
                return url.split('?')[0].split('#')[0]
            }
        })
    return redacted.length > 300 ? `${redacted.slice(0, 300)}...` : redacted
}

function write(level, event, fields) {
    const line = JSON.stringify({ ts: new Date().toISOString(), level, event, ...fields })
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

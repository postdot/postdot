/* cspell:ignore baprs */
/**
 * Turns the redacted diagnostics report into a prompt someone can hand to an agent. The report is
 * already safe on the server; this pass removes anything a person may have pasted into it, so the
 * promise in the dialog ("no password, key, e-mail address, project name or post content") holds
 * for the prompt too.
 *
 * The report leaves the installation when it is pasted into an outside agent, so the default here
 * is removal: a value that might be a secret or name this installation goes even when it reads
 * harmlessly. What survives is the diagnostic meaning: check names, statuses, versions, timestamps
 * and the build identity lines, which are the two values a maintainer needs to place the build.
 */

/** A report line that names the build. Its revision or digest is not a secret and stays. */
const buildIdentityLine =
    /^(?:\s*[-*+]\s*)?(?:revision|commit|image digest|digest)\s*[:=]\s*(.+)$/gimu

const patterns: readonly { readonly pattern: RegExp; readonly replacement: string }[] = [
    // Secrets first: a key is never part of a useful report. An authorization header carries a
    // scheme as well as a value, so the whole rest of the line goes before the scheme rule runs.
    { pattern: /authorization\s*[:=]\s*[^\n]+/giu, replacement: '<credential removed>' },
    {
        pattern: /(?<![A-Za-z])(?:bearer|basic)\s+[A-Za-z0-9._~+/=-]{6,}/giu,
        replacement: '<credential removed>',
    },
    {
        pattern:
            /\b(?:whsec|pdk|pd|sk|pk|ghp|gho|ghu|ghs|ghr|xox[baprs]|postdot_pat|postbot_pat)_[A-Za-z0-9_-]{6,}/giu,
        replacement: '<key removed>',
    },
    {
        pattern: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}[A-Za-z0-9_.-]*/gu,
        replacement: '<token removed>',
    },
    // A named credential loses only its value, so a JSON field, an environment line and a
    // camelCase property all keep their name and the report keeps its meaning.
    {
        pattern:
            /(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|client[_-]?secret|access[_-]?token|refresh[_-]?token|id[_-]?token)\s*["']?\s*[:=]\s*["']?[^\s"',}]+/giu,
        replacement: '<credential removed>',
    },
    {
        pattern: /-----BEGIN [A-Z0-9 ]+-----[\s\S]*?-----END [A-Z0-9 ]+-----/gu,
        replacement: '<key removed>',
    },
    // People: addresses and account names appear in messages and hostnames.
    { pattern: /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/giu, replacement: '<address removed>' },
    // Places: any scheme can carry credentials, a query token or a host name, and local paths name
    // people and hosts too.
    { pattern: /\bfile:\/\/[^\s]+/giu, replacement: '<path removed>' },
    { pattern: /\b[a-z][a-z0-9+.-]*:\/\/[^\s]+/giu, replacement: '<link removed>' },
    {
        pattern: /(?:\/(?:home|Users|var|usr|etc|tmp|app|opt|srv|root)\/\S+)/gu,
        replacement: '<path removed>',
    },
    { pattern: /\b[A-Za-z]:\\[^\s]+/gu, replacement: '<path removed>' },
    { pattern: /\b(?:\d{1,3}\.){3}\d{1,3}\b/gu, replacement: '<address removed>' },
    // An address in its compressed or full form. A clock time is not one, so the rule needs a
    // doubled colon or a complete eight-group address.
    {
        pattern:
            /(?<![\w:])(?:(?:[0-9A-Fa-f]{1,4}:){7}[0-9A-Fa-f]{1,4}|(?:[0-9A-Fa-f]{1,4}:){1,7}:(?:[0-9A-Fa-f]{1,4}(?::[0-9A-Fa-f]{1,4}){0,6})?|::[0-9A-Fa-f]{1,4}(?::[0-9A-Fa-f]{1,4}){0,6})(?![\w:])/gu,
        replacement: '<address removed>',
    },
    // A host name names the installation even with no scheme in front of it.
    {
        pattern: /(?<![\w.-])(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?![\w-])/giu,
        replacement: '<host removed>',
    },
    // Long opaque strings are almost always a credential or a session identifier. The build
    // identity values are already held aside, so a hexadecimal value outside those lines goes too.
    { pattern: /\b[A-Za-z0-9+/_-]{32,}\b/gu, replacement: '<value removed>' },
]

/** Holds the build identity values aside so the strict passes keep them, then puts them back. */
function protectBuildIdentity(report: string) {
    const kept: string[] = []
    const text = report.replace(buildIdentityLine, (line, value: string) => {
        const masked = value.replace(/[0-9a-f]{16,}/gu, hex => {
            kept.push(hex)
            return `<<${kept.length - 1}>>`
        })
        return `${line.slice(0, line.length - value.length)}${masked}`
    })
    function restore(value: string) {
        return value.replace(
            /<<(\d+)>>/gu,
            (placeholder, index: string) => kept[Number(index)] ?? placeholder
        )
    }
    return { text, restore }
}

/** Redacts secrets and personal data that may have reached the report text. */
export function redactDiagnosticsReport(report: string): string {
    const { text, restore } = protectBuildIdentity(report)
    let redacted = text
    for (const { pattern, replacement } of patterns) {
        redacted = redacted.replace(pattern, replacement)
    }
    return restore(redacted)
}

/**
 * A short prompt for an agent, then the redacted report. The instructions ask before acting in
 * public and name the Postdot skill that explains how to read the report.
 */
export function buildAgentReportPrompt(report: string): string {
    return [
        'Here is my Postdot diagnostics report. Help me fix what it shows.',
        '',
        'How to work with me:',
        '- Read the report, say in one or two sentences what looks wrong, and name the fix that matters first.',
        '- Draft any GitHub issue for my review and ask before you post or send anything.',
        '- Never add post content, project or channel names, e-mail addresses, keys or host addresses to what you write.',
        '- The postdot-troubleshoot skill in the Postdot repository explains how to read these checks.',
        '- Ask me for the output of a command you need; do not guess.',
        '',
        'Report:',
        redactDiagnosticsReport(report).trim(),
        '',
    ].join('\n')
}

export const errorReportingDsnMaxLength = 2048

/** The DSN contains a public project key, never a secret or a password. */
export function parseErrorReportingDsn(value: string) {
    if (value.length > errorReportingDsnMaxLength || /[\s?#\\]/.test(value)) return null
    if (!/^https?:\/\/[^/]+\//.test(value)) return null
    const url = URL.parse(value)
    if (!url) return null

    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) return null
    if (!/^(?:[\da-z.-]+|\[[\da-f:]+\])$/i.test(url.hostname)) return null
    if (url.password || !/^[\da-z_-]+$/i.test(url.username)) return null

    const project = /^(\/(?:[\da-z._~-]+\/)*)([1-9]\d*)\/?$/i.exec(url.pathname)
    if (!project) return null

    const [_, prefix, id] = project
    const endpoint = new URL(`${prefix}api/${id}/envelope/`, url.origin)
    endpoint.searchParams.set('sentry_key', url.username)
    endpoint.searchParams.set('sentry_version', '7')
    return { origin: url.origin, endpoint: endpoint.href }
}

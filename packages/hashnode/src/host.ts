import { HASHNODE_MAX_HOST_LENGTH } from './contract'

const HOST_PATTERN =
    /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+(?::\d{1,5})?$/

export function normalizeHashnodePublicationHost(value: string): string {
    let host = value.trim()
    if (host.length === 0 || host.length > HASHNODE_MAX_HOST_LENGTH || /\s/.test(host)) {
        throw new TypeError('Hashnode publication host is invalid')
    }
    if (host.includes('://')) {
        let url: URL
        try {
            url = new URL(host)
        } catch {
            throw new TypeError('Hashnode publication host is invalid')
        }
        if (url.protocol !== 'https:' && url.protocol !== 'http:') {
            throw new TypeError('Hashnode publication host is invalid')
        }
        if (url.username.length > 0 || url.password.length > 0) {
            throw new TypeError('Hashnode publication host is invalid')
        }
        host = url.host
    }
    host = host.toLowerCase().replace(/\/+$/, '')
    if (host.length === 0 || host.length > HASHNODE_MAX_HOST_LENGTH || !HOST_PATTERN.test(host)) {
        throw new TypeError('Hashnode publication host is invalid')
    }
    return host
}

export function normalizeHashnodeAccessToken(value: string): string {
    const token = value.trim()
    if (token.length === 0 || /\s/.test(token)) {
        throw new TypeError(
            'Hashnode Personal Access Token must not be blank or contain whitespace'
        )
    }
    return token
}

export function isHashnodeAccessToken(value: string): boolean {
    try {
        normalizeHashnodeAccessToken(value)
        return true
    } catch {
        return false
    }
}

export function slugifyHashnodeTag(value: string): string | null {
    const slug = value
        .normalize('NFKD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
    return slug.length === 0 ? null : slug
}

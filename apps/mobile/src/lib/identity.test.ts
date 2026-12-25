import { expect, it } from 'bun:test'

import { parseApiError } from './api'
import { identityRefusal, typedWebsite } from './identity'

it('blames the website for its icon, and the picture for itself', () => {
    const refused = (code: string) => parseApiError(422, { error: { code, message: '' } })
    expect(identityRefusal(refused('identity_image_size'), 'favicon')).toBe('identity_error_icon')
    expect(identityRefusal(refused('identity_image_size'), 'upload')).toBe('identity_error_size')
    expect(identityRefusal(refused('identity_network_policy_denied'), 'favicon')).toBe(
        'identity_error_network'
    )
    expect(identityRefusal(refused('identity_remote_timeout'), 'url')).toBe('identity_error_remote')
    expect(identityRefusal(refused('stale_revision'), 'upload')).toBe('api_write_conflict')
})

it('completes a website typed without its scheme, and leaves any other one to be refused', () => {
    expect(typedWebsite(' example.com ')).toBe('https://example.com')
    expect(typedWebsite('http://example.com')).toBe('http://example.com')
    expect(typedWebsite('ftp://example.com')).toBe('ftp://example.com')
    expect(typedWebsite('  ')).toBeNull()
})

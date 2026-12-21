import { describe, expect, it } from 'bun:test'

import {
    browserSmokeFailures,
    containsErrorBoundaryText,
    isAssetPathname,
    parseBrowserSmokeOptions,
    type BrowserSmokeReport,
} from './production-container-browser-smoke'

const cleanReport: BrowserSmokeReport = {
    pageErrors: [],
    consoleErrors: [],
    serverErrors: [],
    failedAssets: [],
    errorBoundaryVisible: false,
    shellRendered: true,
    visitedPaths: ['/login'],
}

describe('browser smoke failure assertions', () => {
    it('passes a clean report with a rendered shell', () => {
        expect(browserSmokeFailures(cleanReport)).toEqual([])
    })

    it('fails on every pageerror', () => {
        expect(
            browserSmokeFailures({ ...cleanReport, pageErrors: ['ChunkLoadError: loading failed'] })
        ).toEqual(['pageerror: ChunkLoadError: loading failed'])
    })

    it('fails on console errors', () => {
        expect(
            browserSmokeFailures({
                ...cleanReport,
                consoleErrors: ['ReferenceError: x is not defined'],
            })
        ).toEqual(['console.error: ReferenceError: x is not defined'])
    })

    it('fails on HTTP 5xx responses', () => {
        expect(
            browserSmokeFailures({
                ...cleanReport,
                serverErrors: [{ url: 'http://127.0.0.1:3000/assets/lazy.js', status: 500 }],
            })
        ).toEqual(['HTTP 500 response: http://127.0.0.1:3000/assets/lazy.js'])
    })

    it('fails on failed asset loads below 500', () => {
        expect(
            browserSmokeFailures({
                ...cleanReport,
                failedAssets: ['http://127.0.0.1:3000/assets/lazy.js (HTTP 404)'],
            })
        ).toEqual(['failed asset load: http://127.0.0.1:3000/assets/lazy.js (HTTP 404)'])
    })

    it('fails when the error boundary is visible even if everything else is clean', () => {
        expect(browserSmokeFailures({ ...cleanReport, errorBoundaryVisible: true })).toEqual([
            'Studio error boundary is visible',
        ])
    })

    it('fails when the shell never rendered', () => {
        expect(browserSmokeFailures({ ...cleanReport, shellRendered: false })).toEqual([
            'Studio shell did not render',
        ])
    })

    it('reports every failure category together', () => {
        const failures = browserSmokeFailures({
            pageErrors: ['boom'],
            consoleErrors: ['bad'],
            serverErrors: [{ url: 'http://x/assets/a.js', status: 502 }],
            failedAssets: ['http://x/assets/b.js (net::ERR_FAILED)'],
            errorBoundaryVisible: true,
            shellRendered: false,
            visitedPaths: ['/login', '/dashboard/settings'],
        })
        expect(failures).toEqual([
            'pageerror: boom',
            'console.error: bad',
            'HTTP 502 response: http://x/assets/a.js',
            'failed asset load: http://x/assets/b.js (net::ERR_FAILED)',
            'Studio error boundary is visible',
            'Studio shell did not render',
        ])
    })
})

describe('browser smoke helpers', () => {
    it('detects the error boundary copy', () => {
        expect(containsErrorBoundaryText('This page could not be loaded. Reload.')).toBe(true)
        expect(containsErrorBoundaryText('Sign in to Postdot')).toBe(false)
    })

    it('classifies only /assets/ pathnames as asset requests', () => {
        expect(isAssetPathname('/assets/app.js')).toBe(true)
        expect(isAssetPathname('/api/projects')).toBe(false)
        expect(isAssetPathname('/favicon.ico')).toBe(false)
    })
})

describe('browser smoke option parsing', () => {
    it('reads flags over environment and strips a trailing slash', () => {
        const options = parseBrowserSmokeOptions(
            ['--url', 'http://127.0.0.1:9999/', '--require-auth'],
            {
                POSTDOT_CONTAINER_BROWSER_URL: 'http://127.0.0.1:3000',
                POSTDOT_CONTAINER_BROWSER_EMAIL: 'smoke@postdot.local',
                POSTDOT_CONTAINER_BROWSER_PASSWORD: 'smoke-password',
            }
        )
        expect(options).toEqual({
            baseUrl: 'http://127.0.0.1:9999',
            email: 'smoke@postdot.local',
            password: 'smoke-password',
            name: undefined,
            bootstrapToken: undefined,
            requireAuth: true,
        })
    })

    it('defaults to the local container port without auth', () => {
        const options = parseBrowserSmokeOptions([], {})
        expect(options.baseUrl).toBe('http://127.0.0.1:3000')
        expect(options.requireAuth).toBe(false)
    })

    it('rejects a malformed base URL', () => {
        expect(() => parseBrowserSmokeOptions(['--url', 'not a url'], {})).toThrow(TypeError)
    })
})

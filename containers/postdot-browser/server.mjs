// cspell:ignore domcontentloaded
import { timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import { networkInterfaces } from 'node:os'
import { pathToFileURL } from 'node:url'

import { createProfiles } from './profiles.mjs'
import { startProxy } from './proxy.mjs'

export function resolveBindHost(options = {}) {
    const controlInterface =
        options.controlInterface ?? process.env.POSTDOT_BROWSER_CONTROL_INTERFACE ?? ''
    if (controlInterface) {
        const interfaces = options.interfaces ?? networkInterfaces()
        const entries = interfaces[controlInterface]
        if (!entries || entries.length === 0) {
            throw new Error(`Control interface ${controlInterface} is unavailable`)
        }
        const ipv4 = entries.find(entry => entry.family === 'IPv4' && !entry.internal)
        const address = ipv4 ?? entries.find(entry => !entry.internal)
        if (!address?.address) {
            throw new Error(`Control interface ${controlInterface} has no usable address`)
        }
        return address.address
    }
    const bindHost = options.bindHost ?? process.env.POSTDOT_BROWSER_BIND_HOST ?? '127.0.0.1'
    if (bindHost === '0.0.0.0' || bindHost === '::') {
        throw new Error('Control server cannot bind to all interfaces')
    }
    return bindHost
}

function text(value, limit = 4000) {
    if (typeof value !== 'string' || value.length > limit) throw new Error('Invalid text')
    return value
}

const operations = {
    async open(page, input) {
        const url = new URL(text(input.url))
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
            throw new Error('Use an HTTP or HTTPS address without credentials')
        }
        await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 20_000 })
        return { url: page.url() }
    },
    async read(page) {
        const body = page.locator('body')
        const [accessibility, visibleText] = await Promise.all([
            body.ariaSnapshot(),
            body.innerText(),
        ])
        return {
            url: page.url(),
            accessibility: accessibility.slice(0, 20_000),
            text: visibleText.slice(0, 10_000),
        }
    },
    async screenshot(page) {
        const frame = await page.screenshot({ type: 'jpeg', quality: 65, timeout: 5000 })
        return { image: frame.toString('base64') }
    },
    async click(page, input) {
        if (input.selector !== undefined) {
            await page.locator(text(input.selector, 500)).click()
        } else {
            if (![input.x, input.y].every(n => Number.isFinite(n) && n >= 0 && n <= 2000)) {
                throw new Error('Invalid coordinates')
            }
            await page.mouse.click(input.x, input.y)
        }
    },
    async type(page, input) {
        await page.keyboard.insertText(text(input.text, 20_000))
    },
    async press(page, input) {
        await page.keyboard.press(text(input.key, 80))
    },
    async scroll(page, input) {
        if (!Number.isFinite(input.delta) || Math.abs(input.delta) > 2000) {
            throw new Error('Invalid scroll distance')
        }
        await page.mouse.wheel(0, input.delta)
    },
    async wait(page, input) {
        await page.locator(text(input.selector, 500)).waitFor()
    },
    async upload(page, input) {
        await page.locator(text(input.selector, 500)).setInputFiles({
            name: text(input.fileName, 255),
            mimeType: text(input.mimeType, 100),
            buffer: Buffer.from(text(input.content, 14_000_000), 'base64'),
        })
    },
}

class RequestError extends Error {
    constructor(status, message) {
        super(message)
        this.status = status
    }
}

async function readInput(request) {
    let length = 0
    const chunks = []
    for await (const chunk of request) {
        length += chunk.length
        if (length > 15_000_000) throw new RequestError(413, 'File is too large')
        chunks.push(chunk)
    }
    try {
        return JSON.parse(Buffer.concat(chunks).toString())
    } catch {
        throw new RequestError(400, 'Invalid request')
    }
}

export function createBrowserServer({ secret, profiles }) {
    if (!secret || secret.length < 32) {
        throw new Error('Set a browser token of at least 32 characters')
    }
    const expected = Buffer.from(`Bearer ${secret}`)

    return createServer(async (request, response) => {
        response.setHeader('content-type', 'application/json')
        response.setHeader('cache-control', 'no-store')
        const supplied = Buffer.from(request.headers.authorization ?? '')
        if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
            response.writeHead(401).end()
            return
        }
        if (request.method !== 'POST' || request.url !== '/command') {
            response.writeHead(404).end()
            return
        }
        try {
            const { id, profileKey, action, actor, ...input } = await readInput(request)
            if (!/^[a-f0-9]{64}$/.test(id) || !/^[a-f0-9]{64}$/.test(profileKey)) {
                throw new RequestError(400, 'Invalid browser session')
            }
            if (!['studio', 'assistant'].includes(actor)) {
                throw new RequestError(400, 'Invalid browser actor')
            }
            const result = await profiles.run(id, Buffer.from(profileKey, 'hex'), async profile => {
                if (actor === 'studio' && action === 'take') {
                    profile.takenUntil = Date.now() + 60_000
                    return {}
                }
                if (actor === 'studio' && action === 'release') {
                    profile.takenUntil = 0
                    return {}
                }
                const operation = Object.hasOwn(operations, action) && operations[action]
                if (!operation) throw new RequestError(400, 'Unknown browser action')
                const taken = profile.takenUntil > Date.now()
                if (actor === 'assistant' && taken) {
                    throw new RequestError(409, 'Studio has control of the browser')
                }
                if (actor === 'studio' && action !== 'screenshot' && !taken) {
                    throw new RequestError(409, 'Take control of the browser first')
                }
                try {
                    const page = await profile.getPage()
                    const output = await operation(page, input)
                    if (actor === 'studio' && action !== 'screenshot') {
                        profile.takenUntil = Date.now() + 60_000
                    }
                    return { ...output, taken }
                } catch (error) {
                    if (!profile.isAlive()) throw error
                    throw new RequestError(422, 'The browser could not complete this action')
                }
            })
            response.end(JSON.stringify(result))
        } catch (error) {
            if (!(error instanceof RequestError)) {
                console.error('Browser command failed:', error.message || error.name)
            }
            const message =
                error instanceof RequestError
                    ? error.message
                    : error?.code === 'SANDBOX_UNAVAILABLE'
                      ? 'Browser sandbox could not start; check postdot-browser logs'
                      : 'Browser is unavailable'
            response.writeHead(error.status ?? 503).end(
                JSON.stringify({
                    error: message,
                })
            )
        }
    })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const secret = process.env.POSTDOT_BROWSER_TOKEN
    delete process.env.POSTDOT_BROWSER_TOKEN
    const bindHost = resolveBindHost()
    const profiles = createProfiles()
    const proxy = process.env.POSTDOT_BROWSER_EXTERNAL_PROXY === '1' ? undefined : startProxy()
    const server = createBrowserServer({ secret, profiles })
    server.listen(8080, bindHost)
    process.once('SIGTERM', () => {
        server.close()
        proxy?.close()
        void profiles.stop().then(saved => process.exit(saved ? 0 : 1))
    })
}

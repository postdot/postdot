import { chromium } from '@playwright/test'

import { seedInboxComments } from './demo-inbox'
import { DEMO_EMAIL, DEMO_PASSWORD, seed, startInstallation } from './product-screenshots'

const installation = await startInstallation()

try {
    const browser = await chromium.launch({ args: ['--disable-gpu'] })
    try {
        await seed(browser, installation.webOrigin, Date.now())
    } finally {
        await browser.close()
    }
    seedInboxComments(installation.databaseFile)
} catch (error) {
    await installation.stop()
    throw error
}

console.log(`Studio URL: ${installation.webOrigin}`)
console.log(`Demo email: ${DEMO_EMAIL}`)
console.log(`Demo password: ${DEMO_PASSWORD}`)
console.log('Press Ctrl+C to stop the disposable installation.')

await new Promise<void>(() => {})

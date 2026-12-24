import { describe, expect, test } from 'bun:test'

import appConfig from '../../app.config.js'
import { signRelease } from '../../plugins/withReleaseSigning.js'

describe('release build', () => {
    test('the number Android compares grows with the version', () => {
        const config = { android: { package: 'app.postdot.mobile' } }
        const codeOf = (version: string) => {
            process.env.POSTDOT_APP_VERSION = version
            try {
                return appConfig({ config }).android.versionCode ?? 0
            } finally {
                delete process.env.POSTDOT_APP_VERSION
            }
        }
        const codes = ['0.13.0', '0.13.1', '0.14.0', '1.0.0'].map(codeOf)
        expect(codes).toEqual([...codes].sort((a: number, b: number) => a - b))
        expect(new Set(codes).size).toBe(codes.length)
        expect(() => codeOf('0.13')).toThrow()
        expect(appConfig({ config })).toBe(config)
    })

    test('a Firebase project is optional', () => {
        process.env.POSTDOT_GOOGLE_SERVICES = '/tmp/google-services.json'
        try {
            const { android } = appConfig({
                config: { android: { package: 'app.postdot.mobile' } },
            })
            expect(android).toEqual({
                package: 'app.postdot.mobile',
                googleServicesFile: '/tmp/google-services.json',
            })
        } finally {
            delete process.env.POSTDOT_GOOGLE_SERVICES
        }
    })

    test('the release is signed with the key given, and a changed template is refused', () => {
        const template = `signingConfigs {
        debug { storeFile file('debug.keystore') }
    }
    buildTypes {
        release {
            // Use your own key.
            signingConfig signingConfigs.debug
        }
    }`
        const signed = signRelease(template)
        expect(signed).toContain(
            "signingConfig System.getenv('POSTDOT_ANDROID_KEYSTORE') ? signingConfigs.release : signingConfigs.debug"
        )
        expect(signRelease(signed)).toBe(signed)
        expect(() => signRelease('android {}')).toThrow('withReleaseSigning')
    })
})

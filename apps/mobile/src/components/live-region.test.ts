import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

describe('mobile live regions do not wrap ticking timers or progress bars', () => {
    test('assistant dictation keeps live region on status text, not on the timer/waveform container', () => {
        const source = readFileSync(join(import.meta.dir, 'assistant/Composer.tsx'), 'utf8')

        // The outer listening container must not hardcode the recording label over transcribing
        // or place accessibilityLiveRegion on the View wrapping levels and elapsed seconds.
        expect(source).not.toMatch(
            /<View[^>]*accessibilityLiveRegion="polite"[^>]*accessibilityLabel=\{say\('assistant_dictation_recording'\)\}/
        )
        expect(source).toMatch(
            /<Text[^>]*accessibilityLiveRegion="polite"[^>]*>[\s\S]*?assistant_dictation_transcribing/
        )
        expect(source).toMatch(
            /<Text[^>]*accessibilityLiveRegion="polite"[^>]*>[\s\S]*?assistant_dictation_recording/
        )
    })

    test('backup restore keeps live region on the phase heading, not the whole view with Progress', () => {
        const source = readFileSync(join(import.meta.dir, 'backups/Restoring.tsx'), 'utf8')

        expect(source).not.toMatch(/<View[^>]*accessibilityLiveRegion="polite"/)
        expect(source).toMatch(
            /<Text[^>]*accessibilityRole="header"[^>]*accessibilityLiveRegion="polite"/
        )
    })
})

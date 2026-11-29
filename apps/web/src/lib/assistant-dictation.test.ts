import { describe, expect, test } from 'bun:test'

import { dictationErrorMessage, formatRecordingTime, recorderMimeType } from './assistant-dictation'

describe('assistant dictation', () => {
    test('records in the first format the browser supports', () => {
        expect(recorderMimeType(() => true)).toBe('audio/webm;codecs=opus')
        expect(recorderMimeType(type => type === 'audio/mp4')).toBe('audio/mp4')
        expect(recorderMimeType(() => false)).toBeUndefined()
    })

    test('shows recording time as minutes and seconds', () => {
        expect(formatRecordingTime(0)).toBe('0:00')
        expect(formatRecordingTime(65.8)).toBe('1:05')
        expect(formatRecordingTime(600)).toBe('10:00')
    })

    test('explains refusals in plain words', () => {
        expect(dictationErrorMessage(413)).toBe('The recording is too long. Record a shorter one.')
        expect(dictationErrorMessage(502)).toBe(
            'The recording could not be transcribed. Try again.'
        )
        expect(dictationErrorMessage(503)).toBe(
            'Dictation is temporarily unavailable. Try again in a moment.'
        )
    })
})

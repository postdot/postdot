import { expect, test } from 'bun:test'

import type { TargetEditorField } from '@/lib/target-editor'

import { formatReadOnlyValue } from './publication-target-editor'

const field = { kind: 'readonly' } as unknown as TargetEditorField

test('read-only values are summarized in plain words, never as JSON', () => {
    expect(formatReadOnlyValue(['morning', 'harbour'], field)).toBe('morning, harbour')
    expect(formatReadOnlyValue([1, 2], field)).toBe('1, 2')
    expect(formatReadOnlyValue([true, null], field)).toBe('Yes, Null')
    expect(formatReadOnlyValue([[1], [2]], field)).toBe('2 selected')
    expect(formatReadOnlyValue({ latitude: 48.85, name: 'Paris' }, field)).toBe(
        'latitude: 48.85\nname: Paris'
    )
    expect(formatReadOnlyValue({ tags: ['a', 'b'] }, field)).toBe('tags: a, b')
    expect(formatReadOnlyValue({ place: { city: 'Paris' } }, field)).toBe('place: 1 selected')
    expect(formatReadOnlyValue([], field)).toBe('No values added.')
    expect(formatReadOnlyValue({}, field)).toBe('No values added.')
    expect(formatReadOnlyValue({ nested: [{ a: 1 }] }, field)).toBe('nested: 1 selected')
})

test('read-only scalars keep their existing wording', () => {
    expect(formatReadOnlyValue(undefined, field)).toBe('Not set')
    expect(formatReadOnlyValue(null, field)).toBe('Null')
    expect(formatReadOnlyValue(true, field)).toBe('Yes')
    expect(formatReadOnlyValue(false, field)).toBe('No')
    expect(formatReadOnlyValue('plain', field)).toBe('plain')
    expect(formatReadOnlyValue(42, field)).toBe('42')
})

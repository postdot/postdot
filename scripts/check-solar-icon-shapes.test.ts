import { describe, expect, test } from 'bun:test'

import { findWrappedSolarIcons } from './check-solar-icon-shapes'

describe('check-solar-icon-shapes', () => {
    test('flags circle and square variants and reports their import line', () => {
        const source = `
import { RefreshCircleIcon } from '@solar-icons/react/linear/refresh-circle'
import { ChartSquareIcon } from '@solar-icons/react/linear/chart-square'
export const icons = [RefreshCircleIcon, ChartSquareIcon]
`
        expect(findWrappedSolarIcons('example.tsx', source)).toEqual([
            { line: 2, name: 'RefreshCircleIcon' },
            { line: 3, name: 'ChartSquareIcon' },
        ])
    })

    test('accepts bare glyphs, other packages, and allowlisted round glyphs', () => {
        const source = `
import { RefreshIcon } from '@solar-icons/react/linear/refresh'
import { InfoCircleIcon, ClockCircleIcon } from '@solar-icons/react/linear/info-circle'
import { Circle } from 'react-native-svg'
export const icons = [RefreshIcon, InfoCircleIcon, ClockCircleIcon, Circle]
`
        expect(findWrappedSolarIcons('example.tsx', source)).toEqual([])
    })

    test('flags a wrapped glyph imported under an alias', () => {
        const source = `
import { RefreshCircleIcon as ReloadIcon } from '@solar-icons/react/linear/refresh-circle'
export const icon = ReloadIcon
`
        expect(findWrappedSolarIcons('example.tsx', source)).toEqual([
            { line: 2, name: 'RefreshCircleIcon' },
        ])
    })
})

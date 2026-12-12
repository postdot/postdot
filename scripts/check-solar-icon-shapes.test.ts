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

    test('flags round-badge variants by name', () => {
        const source = `
import { PenNewRoundIcon } from '@solar-icons/react/linear/pen-new-round'
import { ChatRoundAddIcon } from '@solar-icons/react/linear/chat-round-add'
export const icons = [PenNewRoundIcon, ChatRoundAddIcon]
`
        expect(findWrappedSolarIcons('example.tsx', source)).toEqual([
            { line: 2, name: 'PenNewRoundIcon' },
            { line: 3, name: 'ChatRoundAddIcon' },
        ])
    })

    test('flags wrapped glyphs imported from the package root', () => {
        const source = `
import { PenNewRoundIcon, RefreshCircleIcon } from '@solar-icons/react'
export const icons = [PenNewRoundIcon, RefreshCircleIcon]
`
        expect(findWrappedSolarIcons('example.tsx', source)).toEqual([
            { line: 2, name: 'PenNewRoundIcon' },
            { line: 2, name: 'RefreshCircleIcon' },
        ])
    })

    test('flags re-exports of wrapped glyphs', () => {
        const source = `
export { PenNewRoundIcon } from '@solar-icons/react/linear/pen-new-round'
export * from '@solar-icons/react/linear/refresh-circle'
`
        expect(findWrappedSolarIcons('example.tsx', source)).toEqual([
            { line: 2, name: 'PenNewRoundIcon' },
            { line: 3, name: 'RefreshCircleIcon' },
        ])
    })

    test('flags namespace, default and side-effect imports from Solar', () => {
        const source = `
import * as SolarIcons from '@solar-icons/react'
import ChartSquareIcon from '@solar-icons/react/linear/chart-square'
import '@solar-icons/react/linear/refresh-circle'
`
        expect(findWrappedSolarIcons('example.tsx', source)).toEqual([
            { line: 2, name: 'SolarIcons' },
            { line: 3, name: 'ChartSquareIcon' },
            { line: 4, name: 'RefreshCircleIcon' },
        ])
    })

    test('flags dynamic imports of wrapped glyph paths', () => {
        const source = `
export async function loadIcon(name: string) {
    const pen = await import('@solar-icons/react/linear/pen-new-round')
    const dynamicPen = await import(\`@solar-icons/react/linear/\${name}\`)
    return [pen, dynamicPen]
}
`
        expect(findWrappedSolarIcons('example.tsx', source)).toEqual([
            { line: 3, name: 'PenNewRoundIcon' },
            { line: 4, name: '@solar-icons/react/linear/' },
        ])
    })

    test('flags wrapped glyph paths in string literals', () => {
        const source = `
export const refreshPath = '@solar-icons/react/linear/refresh-circle'
export const penPath = "@solar-icons/react/linear/pen-new-round"
`
        expect(findWrappedSolarIcons('example.tsx', source)).toEqual([
            { line: 2, name: 'RefreshCircleIcon' },
            { line: 3, name: 'PenNewRoundIcon' },
        ])
    })

    test('flags a wrapped glyph named by a string specifier', () => {
        const source = `
import { "pen-new-round" as PenIcon } from '@solar-icons/react/linear/pen-new-round'
export const icon = PenIcon
`
        expect(findWrappedSolarIcons('example.tsx', source)).toEqual([
            { line: 2, name: 'PenNewRoundIcon' },
        ])
    })

    test('accepts allowlisted round glyphs and bare rounded variants', () => {
        const source = `
import { ChatRoundIcon } from '@solar-icons/react/linear/chat-round'
import { UserPlusRoundedIcon } from '@solar-icons/react/linear/user-plus-rounded'
import { UndoLeftRoundIcon } from '@solar-icons/react/linear/undo-left-round'
export const icons = [ChatRoundIcon, UserPlusRoundedIcon, UndoLeftRoundIcon]
`
        expect(findWrappedSolarIcons('example.tsx', source)).toEqual([])
    })

    test('flags a hand-copied glyph wrapped in a badge circle', () => {
        const source = `
const glyphs = {
    close: {
        paths: ['M14.5 9.5L9.5 14.5'],
        circles: [{ cx: 12, cy: 12, r: 10 }],
    },
}
`
        expect(findWrappedSolarIcons('example.tsx', source)).toEqual([{ line: 3, name: 'close' }])
    })

    test('accepts a hand-copied clock face and small glyph dots', () => {
        const source = `
const glyphs = {
    clock: {
        paths: ['M12 8V12L14.5 14.5'],
        circles: [{ cx: 12, cy: 12, r: 10 }],
    },
    gallery: {
        paths: ['M2 12.5L3.7 10.9'],
        circles: [{ cx: 16, cy: 8, r: 2 }],
    },
    settings: {
        paths: ['M12 2C12.9 2 13.4 2 13.8 2.2'],
        circles: [{ cx: 12, cy: 12, r: 3 }],
    },
}
`
        expect(findWrappedSolarIcons('example.tsx', source)).toEqual([])
    })

    test('flags a literal badge-sized Circle element but not a sun dot', () => {
        const source = `
export const badge = <Circle cx={12} cy={12} r={10} />
export const sun = <Circle cx={16} cy={8} r={2} />
`
        expect(findWrappedSolarIcons('example.tsx', source)).toEqual([{ line: 2, name: 'Circle' }])
    })

    test('accepts bare glyph paths in dynamic imports and string literals', () => {
        const source = `
export const penPath = '@solar-icons/react/linear/pen'
export async function loadPen() {
    return import('@solar-icons/react/linear/pen')
}
`
        expect(findWrappedSolarIcons('example.tsx', source)).toEqual([])
    })
})

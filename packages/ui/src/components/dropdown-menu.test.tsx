import { describe, expect, test } from 'bun:test'

import { isValidElement, type ReactElement } from 'react'

import {
    DropdownMenuCheckboxItem,
    DropdownMenuItem,
    DropdownMenuRadioItem,
    DropdownMenuSubTrigger,
} from './dropdown-menu'

function classNameOf(element: ReactElement): string {
    const className = (element.props as { className?: unknown }).className
    return typeof className === 'string' ? className : ''
}

// Batch B (QA1B-9, QA1B-37): menu rows reach 44 px under a coarse pointer
// without changing desktop density, and the submenu chevron mirrors in RTL
// so it points toward the side the submenu opens on.
describe('DropdownMenu coarse-pointer rows', () => {
    test('item rows grow under a coarse pointer', () => {
        const item = DropdownMenuItem({ children: 'Edit' })

        expect(classNameOf(item)).toContain('pointer-coarse:min-h-11')
    })

    test('checkbox rows grow under a coarse pointer', () => {
        const item = DropdownMenuCheckboxItem({ checked: true, children: 'On' })

        expect(classNameOf(item)).toContain('pointer-coarse:min-h-11')
    })

    test('radio rows grow under a coarse pointer', () => {
        const item = DropdownMenuRadioItem({ value: 'a', children: 'A' })

        expect(classNameOf(item)).toContain('pointer-coarse:min-h-11')
    })

    test('submenu trigger row grows and its chevron mirrors in RTL', () => {
        const trigger = DropdownMenuSubTrigger({ children: 'Theme' })
        const [, chevron] = trigger.props.children as unknown[]

        expect(classNameOf(trigger)).toContain('pointer-coarse:min-h-11')
        expect(isValidElement(chevron) && classNameOf(chevron)).toContain('rtl:-scale-x-100')
    })
})

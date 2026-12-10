import { describe, expect, test } from 'bun:test'

import { isValidElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { Button } from './button'
import { Dialog, DialogTrigger } from './dialog'
import { DropdownMenu, DropdownMenuTrigger } from './dropdown-menu'
import { IconButton } from './icon-button'
import { Popover, PopoverTrigger } from './popover'
import { TooltipContent } from './tooltip'

describe('IconButton', () => {
    test('renders a named button with the selected icon size', () => {
        const html = renderToStaticMarkup(<IconButton label="Edit" size="icon-sm" />)

        expect(html).toContain('<button')
        expect(html).toContain('aria-label="Edit"')
        expect(html).toContain('size-7')
    })

    test('uses the accessible name as the tooltip text', () => {
        const tooltip = IconButton({ label: 'Edit', shortcut: 'Alt E' })
        const [, content] = tooltip.props.children as ReactNode[]

        expect(isValidElement(content) && content.type === TooltipContent).toBe(true)
        expect(
            renderToStaticMarkup(
                content && isValidElement<{ children: ReactNode }>(content)
                    ? content.props.children
                    : null
            )
        ).toContain('<span>Edit</span>')
    })

    test('skips its own tooltip when used as another tooltip trigger', () => {
        const button = IconButton({ label: 'Edit', tooltip: false })

        expect(isValidElement(button) && button.type).toBe(Button)
        expect(renderToStaticMarkup(button)).toContain('aria-label="Edit"')
    })

    test.each([
        [
            'menu',
            <DropdownMenu>
                <DropdownMenuTrigger render={<IconButton label="Open" />}>Icon</DropdownMenuTrigger>
            </DropdownMenu>,
            'menu',
        ],
        [
            'popover',
            <Popover>
                <PopoverTrigger render={<IconButton label="Open" />}>Icon</PopoverTrigger>
            </Popover>,
            'dialog',
        ],
        [
            'dialog',
            <Dialog>
                <DialogTrigger render={<IconButton label="Open" />}>Icon</DialogTrigger>
            </Dialog>,
            'dialog',
        ],
    ])('composes a %s trigger into a single button', (_name, trigger, popupRole) => {
        const html = renderToStaticMarkup(trigger)

        expect(html.match(/<button\b/g)).toHaveLength(1)
        expect(html).toContain('aria-label="Open"')
        expect(html).toContain(`aria-haspopup="${popupRole}"`)
        expect(html).toContain('>Icon</button>')
    })
})

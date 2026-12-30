import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test'

import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { RememberOpener, resolveOpenerFocus } from '@postdot/ui/components/opener-focus'
import { act, useRef, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'

beforeAll(() => {
    GlobalRegistrator.register()
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
})

afterAll(() => {
    void GlobalRegistrator.unregister()
    Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT')
})

let container: HTMLDivElement
let root: Root

beforeEach(() => {
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
})

afterEach(async () => {
    await act(async () => {
        root.unmount()
    })
    container.remove()
})

test('opener focus is recorded before an auto-focused field steals focus and returned on close', async () => {
    let openPanel: (value: boolean) => void = () => {}
    let readFocusTarget: () => HTMLElement | boolean = () => true

    function Fixture() {
        const [open, setOpen] = useState(false)
        const opener = useRef<Element | null>(null)
        const panel = useRef<HTMLDivElement | null>(null)
        openPanel = setOpen
        readFocusTarget = () => resolveOpenerFocus(panel.current, opener.current)
        return (
            <div>
                <button data-testid="opener" type="button">
                    Open
                </button>
                <button data-testid="other" type="button">
                    Other
                </button>
                {open ? (
                    <div ref={panel} role="dialog">
                        <RememberOpener opener={opener} />
                        <input autoFocus data-testid="field" />
                    </div>
                ) : null}
            </div>
        )
    }

    await act(async () => {
        root.render(<Fixture />)
    })

    const opener = container.querySelector<HTMLButtonElement>('[data-testid="opener"]')!
    const other = container.querySelector<HTMLButtonElement>('[data-testid="other"]')!
    opener.focus()
    expect(document.activeElement).toBe(opener)

    await act(async () => {
        openPanel(true)
    })

    // The auto-focused field inside the panel now owns focus, yet closing returns to the opener.
    const field = container.querySelector<HTMLInputElement>('[data-testid="field"]')!
    expect(document.activeElement).toBe(field)
    expect(readFocusTarget()).toBe(opener)

    // If focus already moved to another control outside the panel, closing leaves it there.
    other.focus()
    expect(readFocusTarget()).toBe(false)

    // If the opener was removed from the document before closing, fall back to the primitive default.
    field.focus()
    opener.remove()
    expect(readFocusTarget()).toBe(true)
})

test('dialog opened from a dropdown menu item returns focus to the menu trigger when closed', async () => {
    let openDialog: (value: boolean) => void = () => {}
    let closeMenu: () => void = () => {}
    let readFocusTarget: () => HTMLElement | boolean = () => true

    function Fixture() {
        const [menuOpen, setMenuOpen] = useState(true)
        const [dialogOpen, setDialogOpen] = useState(false)
        const opener = useRef<Element | null>(null)
        const panel = useRef<HTMLDivElement | null>(null)
        openDialog = setDialogOpen
        closeMenu = () => setMenuOpen(false)
        readFocusTarget = () => resolveOpenerFocus(panel.current, opener.current)
        return (
            <div>
                <button
                    data-testid="menu-trigger"
                    data-slot="dropdown-menu-trigger"
                    data-popup-open={menuOpen ? '' : undefined}
                    aria-haspopup="menu"
                    aria-expanded={menuOpen}
                    type="button">
                    Actions
                </button>
                {menuOpen ? (
                    <div role="menu">
                        <button data-testid="menu-item" role="menuitem" type="button">
                            Rename
                        </button>
                    </div>
                ) : null}
                {dialogOpen ? (
                    <div ref={panel} role="dialog">
                        <RememberOpener opener={opener} />
                        <input autoFocus data-testid="field" />
                    </div>
                ) : null}
            </div>
        )
    }

    await act(async () => {
        root.render(<Fixture />)
    })

    const trigger = container.querySelector<HTMLButtonElement>('[data-testid="menu-trigger"]')!
    const menuItem = container.querySelector<HTMLButtonElement>('[data-testid="menu-item"]')!
    menuItem.focus()
    expect(document.activeElement).toBe(menuItem)

    await act(async () => {
        openDialog(true)
    })
    await act(async () => {
        closeMenu()
    })

    // The menu item unmounted when the menu closed; focus returns to the surviving menu trigger.
    expect(readFocusTarget()).toBe(trigger)
})

test('deleting the list item that opened a dialog moves focus to the next surviving item', async () => {
    let openDialog: (value: boolean) => void = () => {}
    let removeItem: (id: string) => void = () => {}
    let readFocusTarget: () => HTMLElement | boolean = () => true

    function Fixture() {
        const [items, setItems] = useState(['first', 'second', 'third'])
        const [dialogOpen, setDialogOpen] = useState(false)
        const opener = useRef<Element | null>(null)
        const panel = useRef<HTMLDivElement | null>(null)
        openDialog = setDialogOpen
        removeItem = id => setItems(current => current.filter(item => item !== id))
        readFocusTarget = () => resolveOpenerFocus(panel.current, opener.current)
        return (
            <div>
                <ul>
                    {items.map(id => (
                        <li key={id}>
                            <button data-testid={`delete-${id}`} type="button">
                                Delete {id}
                            </button>
                        </li>
                    ))}
                </ul>
                {dialogOpen ? (
                    <div ref={panel} role="dialog">
                        <RememberOpener opener={opener} />
                        <button autoFocus data-testid="confirm" type="button">
                            Confirm
                        </button>
                    </div>
                ) : null}
            </div>
        )
    }

    await act(async () => {
        root.render(<Fixture />)
    })

    const secondButton = container.querySelector<HTMLButtonElement>(
        '[data-testid="delete-second"]'
    )!
    secondButton.focus()
    await act(async () => {
        openDialog(true)
    })
    await act(async () => {
        removeItem('second')
    })

    const thirdButton = container.querySelector<HTMLButtonElement>('[data-testid="delete-third"]')!
    expect(readFocusTarget()).toBe(thirdButton)
})

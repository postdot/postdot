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

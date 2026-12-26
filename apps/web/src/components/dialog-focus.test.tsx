import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test'

import { GlobalRegistrator } from '@happy-dom/global-registrator'
import type * as DialogNamespace from '@postdot/ui/components/dialog'
import type * as DialogCloseLabelNamespace from '@postdot/ui/components/dialog-close-label'
import type * as SheetNamespace from '@postdot/ui/components/sheet'
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'

let DialogModule: typeof DialogNamespace
let DialogCloseLabelModule: typeof DialogCloseLabelNamespace
let SheetModule: typeof SheetNamespace

beforeAll(async () => {
    GlobalRegistrator.register()
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    // Base UI reads DOM availability when its modules load, so register Happy DOM first.
    DialogModule = await import('@postdot/ui/components/dialog')
    DialogCloseLabelModule = await import('@postdot/ui/components/dialog-close-label')
    SheetModule = await import('@postdot/ui/components/sheet')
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

test('closing a dialog with an auto-focused field returns focus to the button that opened it', async () => {
    const { Dialog, DialogContent, DialogTitle } = DialogModule
    const { DialogCloseLabel } = DialogCloseLabelModule
    let setDialogOpen: (value: boolean) => void = () => {}

    function Fixture() {
        const [open, setOpen] = useState(false)
        setDialogOpen = setOpen
        return (
            <DialogCloseLabel value="Dismiss">
                <button data-testid="opener" onClick={() => setOpen(true)} type="button">
                    Open dialog
                </button>
                <Dialog open={open} onOpenChange={setOpen}>
                    <DialogContent>
                        <DialogTitle>Edit item</DialogTitle>
                        <input autoFocus data-testid="field" />
                    </DialogContent>
                </Dialog>
            </DialogCloseLabel>
        )
    }

    await act(async () => {
        root.render(<Fixture />)
    })

    const opener = container.querySelector<HTMLButtonElement>('[data-testid="opener"]')!
    opener.focus()

    await act(async () => {
        setDialogOpen(true)
    })

    const field = document.querySelector<HTMLInputElement>('[data-testid="field"]')
    const closeButton = document.querySelector<HTMLButtonElement>('button[aria-label="Dismiss"]')
    expect(closeButton).not.toBeNull()
    expect(document.activeElement).toBe(field)

    await act(async () => {
        setDialogOpen(false)
    })
    await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 20))
    })

    expect(document.activeElement).toBe(opener)
})

test('closing a sheet with an auto-focused field uses the localized close label and returns focus to its opener', async () => {
    const { Sheet, SheetContent, SheetTitle } = SheetModule
    const { DialogCloseLabel } = DialogCloseLabelModule
    let setSheetOpen: (value: boolean) => void = () => {}

    function Fixture() {
        const [open, setOpen] = useState(false)
        setSheetOpen = setOpen
        return (
            <DialogCloseLabel value="Dismiss">
                <button data-testid="opener" onClick={() => setOpen(true)} type="button">
                    Open sheet
                </button>
                <Sheet open={open} onOpenChange={setOpen}>
                    <SheetContent>
                        <SheetTitle>Details</SheetTitle>
                        <input autoFocus data-testid="field" />
                    </SheetContent>
                </Sheet>
            </DialogCloseLabel>
        )
    }

    await act(async () => {
        root.render(<Fixture />)
    })

    const opener = container.querySelector<HTMLButtonElement>('[data-testid="opener"]')!
    opener.focus()

    await act(async () => {
        setSheetOpen(true)
    })

    const field = document.querySelector<HTMLInputElement>('[data-testid="field"]')
    const closeButton = document.querySelector<HTMLButtonElement>('button[aria-label="Dismiss"]')
    expect(closeButton).not.toBeNull()
    expect(document.activeElement).toBe(field)

    await act(async () => {
        setSheetOpen(false)
    })
    await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 20))
    })

    expect(document.activeElement).toBe(opener)
})

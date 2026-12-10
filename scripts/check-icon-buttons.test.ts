import { expect, test } from 'bun:test'

import { findRawIconButtons } from './check-icon-buttons'

test('flags raw icon buttons and reports their opening line', () => {
    const source = `
import { Button as Control } from '@postdot/ui/components/button'
export const buttons = <>
    <Button
        onClick={() => {}}
        size="icon-sm"
    />
    <Control size={'icon-xs'} aria-label="Close" />
    <UI.Button size="icon-lg" />
    <Button size="sm">Save</Button>
    <IconButton size="icon" label="Close" />
    {/* <Button size="icon" /> */}
</>
`
    expect(findRawIconButtons('example.tsx', source)).toEqual([4, 8, 9])
})

test('flags raw icon-only native buttons but not labelled text buttons', () => {
    const source = `
export const buttons = <>
    <button type="button" aria-label="Close" onClick={() => {}}>
        <CloseIcon aria-hidden="true" className="size-4" />
    </button>
    <button type="button" aria-label="Close">
        <CloseIcon aria-hidden="true" />
        Close
    </button>
    <button type="button" onClick={() => {}}>
        <CloseIcon aria-hidden="true" />
    </button>
    <IconButton label="Close">
        <CloseIcon aria-hidden="true" />
    </IconButton>
</>`
    expect(findRawIconButtons('example.tsx', source)).toEqual([3])
})

test('allows only the documented occurrence in an exempt file', () => {
    const source = `
export const buttons = <>
    <Button size="icon" data-day={day} />
    <Button size="icon" data-day={day} />
    <Button size="icon" />
</>`
    expect(findRawIconButtons('packages/ui/src/components/calendar.tsx', source)).toEqual([4, 5])
})

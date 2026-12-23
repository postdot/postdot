import { expect, test } from 'bun:test'

import { createHistory } from './history'
import { createBlankDocument, type ImageDocument } from './image-document'

const width = (value: number) => (document: ImageDocument) => ({
    ...document,
    page: { ...document.page, width: value },
})

test('repeats of one interaction undo together, separate changes undo apart', () => {
    const history = createHistory(createBlankDocument())
    history.update(width(1), 'nudge')
    history.update(width(2), 'nudge')
    history.update(width(3))
    history.undo()
    expect(history.read().page.width).toBe(2)
    history.undo()
    expect(history.read().page.width).toBe(1080)
    history.redo()
    expect(history.read().page.width).toBe(2)
})

test('a gesture is one step, and none when it is abandoned', () => {
    const history = createHistory(createBlankDocument())
    history.begin()
    history.preview(width(5))
    history.preview(width(6))
    history.commit()
    history.begin()
    history.preview(width(9))
    history.cancel()
    expect(history.read().page.width).toBe(6)
    history.undo()
    expect(history.read().page.width).toBe(1080)
})

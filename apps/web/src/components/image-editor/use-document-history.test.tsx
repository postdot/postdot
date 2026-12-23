import { expect, test } from 'bun:test'

import { renderToStaticMarkup } from 'react-dom/server'

import { createBlankDocument, type ImageDocument } from './image-document'
import { useDocumentHistory, type DocumentHistory } from './use-document-history'

function open(): DocumentHistory {
    let history: DocumentHistory | undefined
    function Host() {
        history = useDocumentHistory(createBlankDocument())
        return null
    }
    renderToStaticMarkup(<Host />)
    return history!
}

const width = (value: number) => (document: ImageDocument) => ({
    ...document,
    page: { ...document.page, width: value },
})

test('repeats of one interaction undo together, separate changes undo apart', () => {
    const history = open()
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
    const history = open()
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

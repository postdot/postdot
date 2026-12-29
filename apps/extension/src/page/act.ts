import type { LentTabAnswer, LentTabOrder, LentTabRefusal } from '@postdot/core/assistant-browser'
import type { PageAutonomy } from '@postdot/core/page-actions'
import { pageRisk } from '@postdot/core/page-risk'

import type { Gesture } from '../gestures'

/**
 * What the Assistant can do in a lent tab (SPEC-031, step 3). It runs in the page but in a world of
 * its own: the page sees what happens to its elements, never this code nor what it remembers.
 *
 * Each action checks the site, then what the control is, then acts, without a pause in between that
 * the page could use.
 */

export type PageOutcome =
    | { readonly answer: LentTabAnswer }
    | { readonly refusal: LentTabRefusal }
    /** The address to open next, by the browser itself. */
    | { readonly open: string }
    /** Checked and ready: the browser makes the gesture. */
    | { readonly gesture: Gesture; readonly answer: LentTabAnswer }

/** An order as the page gets it: a file comes with its content. */
export type PageOrder = Omit<LentTabOrder, 'media'> & {
    readonly origin: string
    readonly autonomy: PageAutonomy
    /** The browser itself makes the clicks and the keys. */
    readonly native?: boolean
    /** Say what the last action changed. */
    readonly after?: boolean
    /** The page is about to be left. */
    readonly leaving?: boolean
    readonly file?: { readonly name: string; readonly type: string; readonly base64: string }
}

class Refusal extends Error {
    constructor(readonly refusal: LentTabRefusal) {
        super(refusal)
    }
}

/** After the person presses or types, the tab is theirs for this long. */
const personMs = 2_000
const longestText = 10_000
const longestControls = 20_000

const controlSelector = [
    'a[href]',
    'area[href]',
    'button',
    'input:not([type=hidden])',
    'select',
    'textarea',
    'summary',
    'label',
    '[contenteditable=""]',
    '[contenteditable=true]',
    '[contenteditable=plaintext-only]',
    '[role=button]',
    '[role=link]',
    '[role=textbox]',
    '[role=searchbox]',
    '[role=combobox]',
    '[role=tab]',
    '[role=option]',
    '[role=menuitem]',
    '[role=menuitemcheckbox]',
    '[role=menuitemradio]',
    '[role=checkbox]',
    '[role=radio]',
    '[role=switch]',
].join(',')

const pressedInputs = new Set(['submit', 'button', 'image', 'reset'])
const choiceInputs = new Set(['checkbox', 'radio'])
const secretField =
    /^(?:current-password|new-password|one-time-code|cc-(?:number|csc|exp|exp-month|exp-year|name|given-name|additional-name|family-name|type))$/
/** Keys that move, close or erase, and never send. */
const quietKeys = new Set([
    'ArrowUp',
    'ArrowDown',
    'ArrowLeft',
    'ArrowRight',
    'Tab',
    'Escape',
    'Home',
    'End',
    'PageUp',
    'PageDown',
    'Backspace',
    'Delete',
])

const short = (text: string | null | undefined, length: number) =>
    (text ?? '').replace(/\s+/g, ' ').trim().slice(0, length)

const inputType = (element: Element) =>
    element instanceof HTMLInputElement ? element.type.toLowerCase() : ''

function isTextField(element: Element): element is HTMLInputElement | HTMLTextAreaElement {
    if (element instanceof HTMLTextAreaElement) return true
    const type = inputType(element)
    return type !== '' && !pressedInputs.has(type) && !choiceInputs.has(type) && type !== 'file'
}

const isEditable = (element: Element): element is HTMLElement =>
    element instanceof HTMLElement && element.isContentEditable

function isPrivate(element: Element): boolean {
    if (inputType(element) === 'password') return true
    const tokens = (element.getAttribute('autocomplete') ?? '').toLowerCase().split(/\s+/)
    return tokens.some(token => secretField.test(token))
}

function isVisible(element: Element, minSide = 0): boolean {
    const box = element.getBoundingClientRect()
    if (box.width <= minSide || box.height <= minSide) return false
    return element.checkVisibility({ visibilityProperty: true, opacityProperty: true })
}

/** Only the enclosing page's description. A frame is neither a control nor a link. */
function frameLines(): string[] {
    let count = 0
    const addresses: string[] = []
    // The server allows 24,000 characters for controls, including these lines and notices.
    let remaining = 3_700
    for (const frame of document.querySelectorAll('iframe, frame')) {
        if (!isVisible(frame, 32)) continue
        // Inline content takes precedence over any fallback address.
        if (frame.hasAttribute('srcdoc')) {
            if (!frame.matches('[srcdoc=""]')) count++
            continue
        }
        const src = frame.getAttribute('src')?.trim()
        if (!src || !URL.canParse(src, frame.baseURI)) continue
        const url = new URL(src, frame.baseURI)
        if (!/^https?:$/.test(url.protocol) || url.username || url.password) continue
        count++
        // A shortened address could open a different page.
        if (addresses.length >= 5 || url.href.length > 512) continue
        const title = short(frame.getAttribute('title'), 120)
        const line = `frame ${JSON.stringify(title)} ${url.href}`
        if (line.length + 1 > remaining) continue
        remaining -= line.length + 1
        addresses.push(line)
    }
    if (count === 0) return []
    const lines = [`(frames of this page whose content cannot be read: ${count})`]
    if (addresses.length > 0)
        lines.push('You can offer to open these pages with tab_open.', ...addresses)
    return lines
}

/** A control that says so by the hand cursor alone, as many sites make their buttons. */
function looksPressable(element: Element): boolean {
    if (!(element instanceof HTMLElement) || getComputedStyle(element).cursor !== 'pointer')
        return false
    const parent = parentOf(element)
    const outer = parent === null || getComputedStyle(parent).cursor !== 'pointer'
    return outer && closest(element, controlSelector) === null
}

/** The parent, out of a shadow root too. */
function parentOf(element: Element): Element | null {
    if (element.parentElement !== null) return element.parentElement
    const root = element.getRootNode()
    return root instanceof ShadowRoot ? root.host : null
}

function closest(element: Element, selector: string): Element | null {
    for (let at: Element | null = element; at !== null; at = parentOf(at))
        if (at.matches(selector)) return at
    return null
}

/** The name of a control, as somebody who does not see the page would hear it. */
export function nameOf(element: Element): string {
    const root = element.getRootNode() as Document | ShadowRoot
    const labelled = (element.getAttribute('aria-labelledby') ?? '')
        .split(/\s+/)
        .filter(Boolean)
        .map(id => root.getElementById(id)?.textContent ?? '')
        .join(' ')
    const field =
        element instanceof HTMLInputElement ||
        element instanceof HTMLTextAreaElement ||
        element instanceof HTMLSelectElement
    const button = element instanceof HTMLInputElement && pressedInputs.has(inputType(element))
    return (
        [
            labelled,
            element.getAttribute('aria-label'),
            field ? [...(element.labels ?? [])].map(label => label.textContent).join(' ') : '',
            button ? element.value || element.alt || element.type : '',
            field ? element.getAttribute('placeholder') : '',
            // What somebody wrote in an editor is its content, not its name.
            field || isEditable(element)
                ? ''
                : element instanceof HTMLElement
                  ? element.innerText
                  : element.textContent,
            element.querySelector('img[alt]')?.getAttribute('alt'),
            element.getAttribute('title'),
            field ? element.getAttribute('name') : '',
        ]
            .map(name => short(name, 120))
            .find(name => name !== '') ?? ''
    )
}

type Effect = Pick<LentTabAnswer, 'targetLabel' | 'targetKind' | 'risk'> & {
    readonly wouldSubmit: boolean
}

const asks = (element: Element, targetKind: LentTabAnswer['targetKind']): Effect => {
    const targetLabel = nameOf(element)
    const risk = riskOf(element, targetLabel)
    return {
        wouldSubmit: true,
        targetKind,
        ...(targetLabel === '' ? {} : { targetLabel }),
        ...(risk === null ? {} : { risk }),
    }
}

/** What cannot be undone, or pays: the control says so, or the page around it takes a card. */
function riskOf(element: Element, name: string) {
    const form = closest(element, 'form')
    const pays = form?.querySelector('[autocomplete^="cc-"], [autocomplete*=" cc-"]') != null
    if (pays) return 'payment'
    // A question such as "Delete this post?" has a button that only says "Yes".
    const dialog = closest(element, '[role=alertdialog], [role=dialog], dialog')
    const title = dialog?.querySelector('h1, h2, h3, [role=heading]')
    const told = [name, element.getAttribute('data-method') ?? '', title?.textContent ?? '']
    return told.map(pageRisk).find(risk => risk !== null) ?? null
}

const quiet: Effect = { wouldSubmit: false }

/** The site a link opens, or nothing when it runs a script of the page. */
function linkOf(element: Element): URL | null {
    const link = closest(element, 'a[href], area[href]')
    if (!(link instanceof HTMLAnchorElement || link instanceof HTMLAreaElement)) return null
    try {
        const address = new URL(link.href, document.baseURI)
        return /^https?:$/.test(address.protocol) ? address : null
    } catch {
        return null
    }
}

/**
 * Whether a click needs the approval of the person. Following a link, choosing a field and opening
 * a menu do not. Any other thing that looks like a control does.
 */
export function clickEffect(element: Element): Effect {
    const control = closest(element, `${controlSelector}, [onclick]`)
    if (control === null)
        return getComputedStyle(element).cursor === 'pointer'
            ? asks(element, 'submit-button')
            : quiet
    const labelled = control instanceof HTMLLabelElement ? control.control : null
    if (control instanceof HTMLLabelElement)
        return labelled === null ? quiet : clickEffect(labelled)
    const role = control.getAttribute('role') ?? ''
    // A link to nowhere, or that a script turns into a deletion, is a button in disguise.
    const plainLink =
        control.matches('a[href], area[href]') &&
        !/^#?$/.test(control.getAttribute('href') ?? '') &&
        linkOf(control) !== null &&
        (role === '' || role === 'link' || role === 'tab') &&
        !['data-method', 'data-confirm', 'onclick', 'download'].some(name =>
            control.hasAttribute(name)
        )
    if (plainLink) return quiet
    if (role === 'tab' || role === 'option' || control.matches('summary')) return quiet
    const opens = control.getAttribute('aria-haspopup')
    if ((opens !== null && opens !== 'false') || control.hasAttribute('aria-expanded')) return quiet
    if (isTextField(control) || isEditable(control) || control instanceof HTMLSelectElement)
        return quiet
    if (['textbox', 'searchbox', 'combobox'].includes(role)) return quiet
    // A box to tick belongs to its form until the form is sent. Alone, it acts at once.
    if (choiceInputs.has(inputType(control)) && (control as HTMLInputElement).form !== null)
        return quiet
    return asks(control, 'submit-button')
}

function focused(): Element | null {
    let element = document.activeElement
    while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement
    return element === document.body ? null : element
}

interface Key {
    readonly key: string
    readonly control: boolean
    readonly alt: boolean
    readonly shift: boolean
    readonly meta: boolean
}

function readKey(typed: string): Key {
    // "+" is a key too.
    const parts = typed === '+' ? ['+'] : typed.trim().split(/\+(?=.)/)
    const key = parts.pop() ?? ''
    const held = new Set(parts.map(part => part.trim().toLowerCase()))
    const known: Record<string, string> = {
        esc: 'Escape',
        space: ' ',
        return: 'Enter',
        '\r': 'Enter',
    }
    return {
        key: known[key.toLowerCase()] ?? key,
        control: ['control', 'ctrl'].some(name => held.has(name)),
        alt: held.has('alt'),
        shift: held.has('shift'),
        meta: ['meta', 'cmd', 'command'].some(name => held.has(name)),
    }
}

/** Whether a key needs the approval of the person: all but those that move, close or erase. */
export function keyEffect(typed: string, element: Element | null): Effect {
    const { key, control, alt, meta } = readKey(typed)
    if (!control && !alt && !meta && quietKeys.has(key)) return quiet
    if ((control || meta) && key.toLowerCase() === 'a' && element !== null) return quiet
    if (element !== null && key === 'Enter') {
        const search =
            inputType(element) === 'search' ||
            element.getAttribute('role') === 'searchbox' ||
            closest(element, '[role=search], search') !== null
        if (search && !isEditable(element)) return quiet
        if (isTextField(element)) return asks(element, 'enter-in-form')
    }
    if (element !== null && (key === 'Enter' || key === ' ') && !isEditable(element))
        return isTextField(element) ? quiet : clickEffect(element)
    return element === null
        ? { wouldSubmit: true, targetKind: 'post-shortcut' }
        : asks(element, 'post-shortcut')
}

const keyCodes: Readonly<Record<string, number>> = {
    Enter: 13,
    Escape: 27,
    Tab: 9,
    ' ': 32,
    Backspace: 8,
    Delete: 46,
    PageUp: 33,
    PageDown: 34,
    End: 35,
    Home: 36,
    ArrowLeft: 37,
    ArrowUp: 38,
    ArrowRight: 39,
    ArrowDown: 40,
}

/** A key as the browser presses it. */
function keyGesture({ key, control, alt, shift, meta }: Key): Gesture {
    const letter = /^[a-z0-9]$/i.test(key)
    const text = key === 'Enter' ? '\r' : key.length === 1 && !control && !alt && !meta ? key : ''
    return {
        kind: 'key',
        key,
        code: /^[a-z]$/i.test(key)
            ? `Key${key.toUpperCase()}`
            : /^\d$/.test(key)
              ? `Digit${key}`
              : key === ' '
                ? 'Space'
                : key,
        keyCode: keyCodes[key] ?? (letter ? key.toUpperCase().charCodeAt(0) : 0),
        text,
        modifiers: (alt ? 1 : 0) + (control ? 2 : 0) + (meta ? 4 : 0) + (shift ? 8 : 0),
    }
}

/** Written here too: this file is put in pages alone, and shares no code with the others. */
const withoutFragment = (url: string) => url.split('#', 1)[0]

/** Studio, under whatever address: there the Assistant could allow itself what it asks. */
const isStudio = () =>
    document.querySelector('head > meta[name="application-name"][content="Postdot Studio"]') !==
    null

/** What a page shows at one moment. */
interface Survey {
    readonly controls: readonly {
        readonly ref: string
        readonly element: Element
        readonly name: string
        readonly line: string
    }[]
    readonly left: number
    readonly text: string
}

const linesOf = (text: string) =>
    text
        .split('\n')
        .map(line => line.trim())
        .filter(line => line !== '')

/** As many lines as fit, and how many do not. */
function fitting(lines: readonly string[], longest: number): string {
    const kept: string[] = []
    let length = 0
    for (const line of lines) {
        const cut = line.slice(0, 500)
        if (length + cut.length > longest) break
        length += cut.length + 1
        kept.push(cut)
    }
    const more = lines.length - kept.length
    return [...kept, ...(more > 0 ? [`(${more} more)`] : [])].join('\n')
}

/** Words that say which row this is. Counters, dates and what somebody is writing do not. */
function wordsOf(row: Element): string {
    const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT)
    let words = ''
    while (words.length < 160 && walker.nextNode() !== null) {
        const parent = walker.currentNode.parentElement
        if (parent === null || parent.matches('script, style, textarea') || isEditable(parent))
            continue
        words += ` ${walker.currentNode.nodeValue}`
    }
    return short(words.replace(/\p{N}/gu, ''), 160)
}

/** A name as it stays when its counter moves. */
const steadyName = (element: Element) => short(nameOf(element).replace(/\p{N}/gu, ''), 120)

/** What a control was when it was read, to notice that the page now uses it for something else. */
interface Known {
    readonly element: WeakRef<Element>
    readonly name: string
    /** The row around a control that has namesakes, such as one "Reply" for each message. */
    readonly row?: { readonly element: WeakRef<Element>; readonly words: string }
}

/** The largest part of the page around each element that holds none of the others. */
function rowsOf(elements: readonly Element[]): Map<Element, Element> {
    const held = new Map<Element, number>()
    for (const element of elements)
        for (let at: Element | null = element; at !== null; at = parentOf(at))
            held.set(at, (held.get(at) ?? 0) + 1)
    return new Map(
        elements.map(element => {
            let row = element
            for (let at = parentOf(row); at !== null && held.get(at) === 1; at = parentOf(at))
                row = at
            return [element, row]
        })
    )
}

export function createPageActions() {
    /** The controls of the last reading. The page cannot reach them, nor learn which are known. */
    let known = new Map<string, Known>()
    /** A control keeps its reference from one reading to the next. */
    const refs = new WeakMap<Element, string>()
    let given = 0
    /** The page just before the last action; null in a document where nothing was done yet. */
    let before: Survey | null = null
    /** What was written here, to notice a text that would be lost. */
    let written: { readonly element: WeakRef<Element>; readonly text: string }[] = []
    let warned = false
    /** The name of this document. An order for the one before it does nothing here. */
    const documentName = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte =>
        byte.toString(16).padStart(2, '0')
    ).join('')
    let personAt = -Infinity
    /** Until when a real press is the one asked of the browser, not the person's. */
    let ownUntil = -Infinity
    for (const kind of ['pointerdown', 'keydown'] as const)
        window.addEventListener(
            kind,
            event => {
                if (event.isTrusted && performance.now() > ownUntil) personAt = performance.now()
            },
            { capture: true, passive: true }
        )

    function survey(): Survey {
        const controls: { ref: string; element: Element; name: string; line: string }[] = []
        let length = 0
        let left = 0
        const describe = (element: Element) => {
            const file = inputType(element) === 'file'
            // Pages hide their file field behind a button of their own.
            if (!file && !isVisible(element)) return
            if (element instanceof HTMLLabelElement && element.control !== null) return
            const name = nameOf(element)
            const role =
                element.getAttribute('role') ??
                (!element.matches(controlSelector)
                    ? 'button'
                    : inputType(element) || element.tagName.toLowerCase().replace(/^a$/, 'link'))
            const details: string[] = []
            if (isPrivate(element)) details.push('for the person only')
            else if (isTextField(element) || element instanceof HTMLSelectElement) {
                const value =
                    element instanceof HTMLSelectElement
                        ? element.selectedOptions[0]?.text
                        : element.value
                details.push(`holds ${JSON.stringify(short(value, 200))}`)
                if (element instanceof HTMLSelectElement)
                    details.push(
                        `choices ${JSON.stringify([...element.options].slice(0, 30).map(({ text }) => short(text, 60)))}`
                    )
            } else if (isEditable(element))
                details.push(`holds ${JSON.stringify(short(element.innerText, 200))}`)
            const link = linkOf(element)
            if (link !== null)
                details.push(
                    link.origin === location.origin
                        ? `to ${short(link.pathname + link.search, 200)}`
                        : `to another site, ${link.host}`
                )
            const ticked =
                element instanceof HTMLInputElement && choiceInputs.has(inputType(element))
                    ? element.checked
                    : element.getAttribute('aria-checked') === 'true'
            if (ticked) details.push('ticked')
            if (element.matches(':disabled, [aria-disabled=true]')) details.push('disabled')
            if (name === '' && details.length === 0 && !file) return
            const ref = refs.get(element) ?? `e${++given}`
            refs.set(element, ref)
            const line = [ref, role, JSON.stringify(name), ...details].join(' ')
            if (length + line.length > longestControls) {
                left += 1
                return
            }
            length += line.length + 1
            controls.push({ ref, element, name: steadyName(element), line })
        }
        const walk = (root: Document | ShadowRoot) => {
            for (const element of root.querySelectorAll('*')) {
                if (element.matches(controlSelector) || looksPressable(element)) describe(element)
                if (element.shadowRoot !== null) walk(element.shadowRoot)
            }
        }
        walk(document)
        return { controls, left, text: document.body.innerText.replace(/\n{3,}/g, '\n\n') }
    }

    /** Remembers the controls the Assistant is told about, as they are now. */
    function learn({ controls }: Survey, told: (ref: string) => boolean = () => true) {
        for (const alike of Map.groupBy(controls, ({ name }) => name).values()) {
            if (!alike.some(({ ref }) => told(ref))) continue
            const rows = alike.length > 1 ? rowsOf(alike.map(({ element }) => element)) : null
            for (const { ref, element, name } of alike) {
                if (!told(ref)) continue
                const row = rows?.get(element)
                known.set(ref, {
                    element: new WeakRef(element),
                    name,
                    ...(row === undefined
                        ? {}
                        : { row: { element: new WeakRef(row), words: wordsOf(row) } }),
                })
            }
        }
    }

    function read(): LentTabAnswer {
        const now = survey()
        const { left, text } = now
        // A long list of controls can run past the Assistant's tool result limit.
        const lines = [...frameLines(), ...now.controls.map(({ line }) => line)]
        known = new Map()
        learn(now)
        // What is missing is said, or the Assistant would take the rest for the whole.
        if (left > 0) lines.push(`(${left} more controls of this page are not listed)`)
        return {
            ...here(),
            text:
                text.length > longestText
                    ? `${text.slice(0, longestText)}\n(the text of this page goes on)`
                    : text,
            controls: lines.join('\n'),
        }
    }

    /** What the last action changed, so that the Assistant can say what it saw. */
    async function changes(): Promise<string> {
        const last = before
        if (last === null)
            return `Another page is shown now. It begins:\n${fitting(linesOf(document.body.innerText), 1_500)}`
        const until = performance.now() + 1_500
        for (;;) {
            const now = survey()
            const texts = new Set(linesOf(last.text))
            const lines = new Map(last.controls.map(({ ref, line }) => [ref, line]))
            const shown = linesOf(now.text)
            const appeared = shown.filter(line => !texts.has(line))
            const gone = [...texts].filter(line => !shown.includes(line))
            const changed = now.controls.filter(({ ref, line }) => lines.get(ref) !== line)
            if (appeared.length + gone.length + changed.length > 0) {
                const told = new Set(changed.map(({ ref }) => ref))
                learn(now, ref => told.has(ref))
                return [
                    ['Text that is new:', appeared, 1_500],
                    ['Text that is gone:', gone, 500],
                    ['Controls that are new or changed:', changed.map(({ line }) => line), 3_000],
                ]
                    .flatMap(([title, what, longest]) =>
                        (what as string[]).length === 0
                            ? []
                            : [
                                  `${title as string}\n${fitting(what as string[], longest as number)}`,
                              ]
                    )
                    .join('\n')
            }
            // Many pages answer a little later.
            if (performance.now() > until) return 'Nothing changed that can be seen on the page.'
            await new Promise(resolve => setTimeout(resolve, 200))
        }
    }

    /** Whether a text written here is still in its field: nobody sent it, as far as can be seen. */
    const holdsText = () =>
        written.some(({ element, text }) => {
            const field = element.deref()
            if (!field?.isConnected) return false
            if (isTextField(field)) return field.value === text
            return short(field.textContent, 5_000).includes(short(text, 80))
        })

    /** Says once that leaving loses a text. Asked again, it is what the Assistant wants. */
    function leave() {
        if (warned || !holdsText()) return
        warned = true
        throw new Refusal('unsent')
    }

    const here = () => ({
        url: location.href.slice(0, 4_096),
        title: document.title.slice(0, 300),
        // The worker knows the number of the tab.
        page: { tab: 0, document: documentName },
    })

    function find({ ref, x, y }: PageOrder): Element {
        const element =
            ref === undefined
                ? x === undefined || y === undefined
                    ? null
                    : at(x, y)
                : known.get(ref)?.element.deref()
        if (!element?.isConnected) throw new Refusal('not_found')
        const before = ref === undefined ? undefined : known.get(ref)
        // Lists often keep their elements and change what each one is about.
        if (before !== undefined && isAnother(element, before)) throw new Refusal('moved')
        return element
    }

    function isAnother(element: Element, { name, row }: Known): boolean {
        // The name of a field may be what it holds: that changes as it is written.
        const writes = isTextField(element) || isEditable(element)
        if (!writes && steadyName(element) !== name) return true
        const around = row?.element.deref()
        return row !== undefined && (around === undefined || wordsOf(around) !== row.words)
    }

    function at(x: number, y: number): Element | null {
        let element = document.elementFromPoint(x, y)
        while (element?.shadowRoot) {
            const inner = element.shadowRoot.elementFromPoint(x, y)
            if (inner === null || inner === element) break
            element = inner
        }
        return element
    }

    /** Whether this needs the person, under the level they chose. */
    function needsCard({ autonomy }: PageOrder, effect: Effect): boolean {
        if (effect.risk !== undefined || autonomy === 'each') return true
        return autonomy === 'sending' && effect.wouldSubmit
    }

    function permit(order: PageOrder, effect: Effect) {
        if (effect.risk === 'payment') throw new Refusal('payment')
        // What was approved by its name is held to it, even if less is asked since.
        const { approved, expectedLabel } = order
        if (
            approved === true &&
            expectedLabel !== undefined &&
            expectedLabel !== (effect.targetLabel ?? '')
        )
            throw new Refusal('changed')
        if (needsCard(order, effect) && approved !== true) throw new Refusal('needs_approval')
    }

    /** A link to another site: the browser opens it beside, after its own checks. */
    function leads(element: Element): string | null {
        const link = linkOf(element)
        return link === null || link.origin === location.origin ? null : link.href
    }

    /** Whether a press on `top` is a press on this element. */
    function reaches(element: Element, top: Element | null): boolean {
        for (let part = top; part !== null; part = parentOf(part)) {
            if (part === element) return true
            // The label of a box, or what draws it, is pressed for the box.
            if (part instanceof HTMLLabelElement && part.control === element) return true
        }
        const passes = getComputedStyle(element).pointerEvents === 'none'
        return passes && top !== null && top.contains(element)
    }

    /** Where a person could press an element: its middle, or any part that nothing covers. */
    function placeOf(element: Element): { readonly x: number; readonly y: number } | null {
        const parts = [element.getBoundingClientRect(), ...element.getClientRects()].slice(0, 6)
        for (const [across, down] of [
            [0.5, 0.5],
            [0.2, 0.5],
            [0.8, 0.5],
            [0.5, 0.2],
            [0.5, 0.8],
        ] as const)
            for (const box of parts) {
                const x = box.x + box.width * across
                const y = box.y + box.height * down
                if (reaches(element, at(x, y))) return { x, y }
            }
        return null
    }

    /** Presses an element as a mouse would, as far as a script can. */
    function press(element: Element, { native, x, y }: Partial<PageOrder> = {}): Gesture | null {
        if (isPrivate(element)) throw new Refusal('private_field')
        if (inputType(element) === 'file') throw new Refusal('not_a_field')
        if (element.matches(':disabled, [aria-disabled=true]')) throw new Refusal('not_found')
        // A place chosen in a picture is that place: the page must not move under it.
        const chosen = x === undefined || y === undefined ? null : { x, y }
        if (chosen === null) element.scrollIntoView({ block: 'center', behavior: 'instant' })
        const place = chosen ?? placeOf(element)
        if (place === null) throw new Refusal('covered')
        if (native) return { kind: 'click', ...place }
        const link = linkOf(element)
        const mouse = {
            bubbles: true,
            cancelable: true,
            composed: true,
            view: window,
            detail: 1,
            clientX: place.x,
            clientY: place.y,
        }
        element.dispatchEvent(new PointerEvent('pointerdown', { ...mouse, isPrimary: true }))
        element.dispatchEvent(new MouseEvent('mousedown', mouse))
        const field = closest(element, 'input, textarea, select, button, a[href], [tabindex]')
        const editor = isEditable(element) ? element : null
        ;((editor ?? field) as HTMLElement | null)?.focus?.()
        element.dispatchEvent(new PointerEvent('pointerup', { ...mouse, isPrimary: true }))
        element.dispatchEvent(new MouseEvent('mouseup', mouse))
        // One tab for one site: the link opens here.
        const anchor = link === null ? null : closest(element, 'a[href], area[href]')
        const target = anchor?.getAttribute('target') ?? null
        if (target !== null) anchor!.removeAttribute('target')
        element.dispatchEvent(new MouseEvent('click', mouse))
        if (target !== null) anchor!.setAttribute('target', target)
        return null
    }

    /** All that a field holds. Firefox selects the whole page instead while its window is behind. */
    function selectContent(element: Element) {
        if (isTextField(element)) {
            element.select()
            return
        }
        const range = document.createRange()
        range.selectNodeContents(element)
        const selection = getSelection()
        selection?.removeAllRanges()
        selection?.addRange(range)
        // Editors that keep a selection of their own hear of it before the text comes, not after.
        document.dispatchEvent(new Event('selectionchange'))
    }

    /**
     * Writes at the cursor the way the browser itself does, which pages and their frameworks follow
     * as typing. Chromium gives an editor several lines as one, so there they are pasted instead.
     */
    function insert(element: Element, text: string): boolean {
        if (text === '') return document.execCommand('delete')
        if (text.includes('\n') && !isTextField(element)) {
            const clipboardData = new DataTransfer()
            clipboardData.setData('text/plain', text)
            const init = { clipboardData, bubbles: true, cancelable: true, composed: true }
            const paste = new ClipboardEvent('paste', init)
            // Firefox leaves such an event empty, and needs none.
            const carried = paste.clipboardData?.getData('text/plain') === text
            if (carried && !element.dispatchEvent(paste)) return true
        }
        return document.execCommand('insertText', false, text)
    }

    function write(order: PageOrder) {
        const element = order.ref === undefined ? focused() : find(order)
        const text = order.text ?? ''
        if (element === null) throw new Refusal('not_found')
        if (text !== '') {
            written = [...written, { element: new WeakRef(element), text }].slice(-20)
            warned = false
        }
        if (isPrivate(element)) throw new Refusal('private_field')
        if (element instanceof HTMLSelectElement) {
            const wanted = short(text, 200).toLowerCase()
            const option = [...element.options].find(
                ({ text: name, value }) =>
                    short(name, 200).toLowerCase() === wanted || value.toLowerCase() === wanted
            )
            if (option === undefined) throw new Refusal('not_found')
            element.value = option.value
            element.dispatchEvent(new Event('input', { bubbles: true, composed: true }))
            element.dispatchEvent(new Event('change', { bubbles: true, composed: true }))
            return
        }
        if (!isTextField(element) && !isEditable(element)) throw new Refusal('not_a_field')
        element.scrollIntoView({ block: 'center', behavior: 'instant' })
        element.focus()
        if (order.ref !== undefined) selectContent(element)
        if (insert(element, text)) return
        // Some fields, such as a date, only take a value.
        if (!(element instanceof HTMLInputElement)) throw new Refusal('not_a_field')
        element.value = text
        if (element.value !== text) throw new Refusal('not_a_field')
        element.dispatchEvent(new Event('input', { bubbles: true, composed: true }))
        element.dispatchEvent(new Event('change', { bubbles: true, composed: true }))
    }

    function type(order: PageOrder): Gesture | null {
        const held = readKey(order.key ?? '')
        if (order.native === true) return keyGesture(held)
        const element = focused()
        const target = element ?? document.body
        const init = {
            key: held.key,
            code: /^[a-z]$/i.test(held.key) ? `Key${held.key.toUpperCase()}` : held.key,
            // Older pages only look at the number.
            keyCode: held.key === 'Enter' ? 13 : held.key === 'Escape' ? 27 : 0,
            ctrlKey: held.control,
            altKey: held.alt,
            shiftKey: held.shift,
            metaKey: held.meta,
            bubbles: true,
            cancelable: true,
            composed: true,
        }
        const goesOn = target.dispatchEvent(new KeyboardEvent('keydown', init))
        if (goesOn) follow(held, element)
        target.dispatchEvent(new KeyboardEvent('keyup', init))
        return null
    }

    /** What the browser would do after a real key. A key made by a script does nothing itself. */
    function follow({ key, control, meta }: Key, element: Element | null) {
        const writes = element !== null && (isTextField(element) || isEditable(element))
        if ((control || meta) && key.toLowerCase() === 'a') {
            if (writes) selectContent(element)
            else document.execCommand('selectAll')
        } else if (control || meta) return
        else if (key === 'Enter' && element !== null) {
            if (element instanceof HTMLTextAreaElement || isEditable(element))
                document.execCommand('insertLineBreak')
            else if (isTextField(element)) (element as HTMLInputElement).form?.requestSubmit()
            else press(element)
        } else if (key === ' ' && element !== null && !writes) press(element)
        else if (key === 'Backspace' && writes) document.execCommand('delete')
        else if (key === 'Delete' && writes) document.execCommand('forwardDelete')
        else if (!writes) {
            const page = window.innerHeight * 0.9
            const steps: Record<string, number> = {
                PageDown: page,
                PageUp: -page,
                ArrowDown: 60,
                ArrowUp: -60,
                End: document.documentElement.scrollHeight,
                Home: -document.documentElement.scrollHeight,
            }
            if (steps[key] !== undefined) window.scrollBy({ top: steps[key], behavior: 'instant' })
        }
    }

    function attach(order: PageOrder) {
        const element = find(order)
        const { file } = order
        if (inputType(element) !== 'file' || file === undefined) throw new Refusal('not_a_field')
        const bytes = Uint8Array.from(atob(file.base64), letter => letter.charCodeAt(0))
        const transfer = new DataTransfer()
        transfer.items.add(new File([bytes], file.name, { type: file.type }))
        const input = element as HTMLInputElement
        input.files = transfer.files
        input.dispatchEvent(new Event('input', { bubbles: true, composed: true }))
        input.dispatchEvent(new Event('change', { bubbles: true, composed: true }))
    }

    async function appears(text: string) {
        const until = performance.now() + 15_000
        while (!document.body.innerText.toLowerCase().includes(text.toLowerCase())) {
            if (performance.now() > until) throw new Refusal('not_found')
            await new Promise(resolve => setTimeout(resolve, 200))
        }
    }

    /** The answer of a press: done by this script, or left to the browser. */
    function made(gesture: Gesture | null): PageOutcome {
        if (gesture === null) return { answer: here() }
        ownUntil = performance.now() + 1_000
        return { gesture, answer: here() }
    }

    async function carryOut(order: PageOrder): Promise<PageOutcome> {
        if (isStudio()) throw new Refusal('site_off')
        // The viewer of the browser: its page holds none of the words.
        if (document.contentType === 'application/pdf') throw new Refusal('pdf')
        if (location.origin !== order.origin) throw new Refusal('other_site')
        const { page } = order
        if (
            page !== undefined &&
            (page.document !== documentName ||
                withoutFragment(page.url) !== withoutFragment(here().url))
        )
            throw new Refusal('moved')
        const acts = !['read', 'wait', 'probe', 'screenshot'].includes(order.action)
        if (acts && performance.now() - personAt < personMs) throw new Refusal('person_active')
        if (order.leaving) leave()
        if (acts) before = survey()
        switch (order.action) {
            case 'read':
                return { answer: read() }
            case 'probe': {
                if (order.of === 'open') {
                    const wanted = new URL(order.url ?? '', location.href).href
                    const linked = [...document.links].some(({ href }) => href === wanted)
                    return {
                        answer: { ...here(), linked, wouldSubmit: order.autonomy === 'each' },
                    }
                }
                const effect =
                    order.of === 'press'
                        ? keyEffect(order.key ?? '', focused())
                        : order.of === 'type' || order.of === 'upload'
                          ? quiet
                          : clickEffect(find(order))
                return { answer: { ...here(), ...effect, wouldSubmit: needsCard(order, effect) } }
            }
            case 'click':
            case 'submit': {
                const element = find(order)
                permit(order, clickEffect(element))
                const elsewhere = leads(element)
                if (elsewhere !== null) return { open: elsewhere }
                const link = linkOf(element)
                if (link !== null && withoutFragment(link.href) !== withoutFragment(location.href))
                    leave()
                return made(
                    press(element, order.ref === undefined ? order : { native: order.native })
                )
            }
            case 'press':
                permit(order, keyEffect(order.key ?? '', focused()))
                return made(type(order))
            case 'type':
                permit(order, quiet)
                write(order)
                break
            case 'upload':
                permit(order, quiet)
                attach(order)
                break
            case 'wait':
                await appears(order.text ?? '')
                break
            case 'screenshot':
                if (order.after) return { answer: { ...here(), seen: await changes() } }
                break
        }
        return { answer: here() }
    }

    return async (order: PageOrder): Promise<PageOutcome> => {
        try {
            return await carryOut(order)
        } catch (error) {
            return { refusal: error instanceof Refusal ? error.refusal : 'failed' }
        }
    }
}

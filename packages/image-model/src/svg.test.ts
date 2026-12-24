// cspell:words sodipodi cript
import { describe, expect, it } from 'bun:test'

import { cleanSvg, MAX_SVG_LENGTH } from './svg'

const drawn = (inside: string, root = 'viewBox="0 0 24 24"') =>
    cleanSvg(`<svg xmlns="http://www.w3.org/2000/svg" ${root}>${inside}</svg>`)

describe('drawings', () => {
    it('are kept as they look, with their own size', () => {
        const logo = cleanSvg(`<?xml version="1.0" encoding="utf-8"?>
            <!-- Made by a drawing program --><!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://x/svg11.dtd">
            <svg xmlns="http://www.w3.org/2000/svg" xmlns:sodipodi="http://s" sodipodi:docname="a" width="120px" height="60">
                <style type="text/css"><![CDATA[.st0{fill:#E5383B;} g > path{stroke:url(#g)}]]></style>
                <defs><linearGradient id="g"><stop offset="0" stop-color="red"/></linearGradient></defs>
                <g transform="translate(2 2)"><path class="st0" d="M0 0h10v10z" fill="url(#g)"/></g>
                <text x="1">Tide &amp; <tspan>moon</tspan></text>
            </svg>`)
        expect(logo).toMatchObject({ width: 120, height: 60 })
        expect(logo?.svg).toContain('viewBox="0 0 120 60"')
        expect(logo?.svg).toContain('.st0{fill:#E5383B;}')
        // A style counts more than an attribute.
        expect(logo?.svg).toContain('d="M0 0h10v10z" fill="#E5383B"')
        expect(logo?.svg).toContain('stroke:url(#g)')
        expect(logo?.svg).toContain('Tide &amp; <tspan>moon</tspan>')
        expect(logo?.svg).not.toContain('sodipodi')
        expect(cleanSvg(logo!.svg)).toEqual(logo!)
    })

    it('carry their styles on their shapes, for renderers that read no style sheet', () => {
        const logo = drawn(`<style>/* made by hand */
                path, .b { fill: #111111 } .a{fill:#e5383b;stroke-width:2px} .a.b{fill:#ffd60a}
                #top{fill:#2457d6!important}</style>
            <path id="none" d="M0 0"/><circle class="a" fill="#000000" r="1"/>
            <circle class="a b" r="2"/><circle class="b a" id="top" r="3"/>
            <rect class="a" style="fill:#2a9d8f;mix-blend-mode:multiply" x="1"/>`)?.svg
        expect(logo).not.toMatch(/<style|class=/u)
        expect(logo).toContain('<path id="none" d="M0 0" fill="#111111"/>')
        expect(logo).toContain('<circle fill="#e5383b" r="1" stroke-width="2px"/>')
        expect(logo).toMatch(/r="2"[^/]*fill="#ffd60a"/u)
        expect(logo).toMatch(/r="3"[^/]*fill="#2457d6"/u)
        expect(logo).toMatch(/style="mix-blend-mode:multiply"[^/]*fill="#2a9d8f"/u)
        // What cannot be written on one shape stays in the style sheet.
        expect(drawn('<style>g > path{fill:red}</style><g><path d="M0 0"/></g>')?.svg).toContain(
            'g &gt; path{fill:red}'
        )
    })

    it('lose everything that acts or calls outside', () => {
        const hostile = [
            '<script>alert(1)</script>',
            '<g onclick="alert(1)"/>',
            '<foreignObject><body onload="alert(1)"/></foreignObject>',
            '<image href="https://evil.test/pixel.png"/>',
            '<use href="https://evil.test/a.svg#x"/>',
            '<use xlink:href="data:image/svg+xml;base64,AAAA"/>',
            '<a href="java&#x73;cript:alert(1)"><path d="M0 0"/></a>',
            '<rect fill="url(https://evil.test/x)"/>',
            '<rect style="fill:u\\72l(https://evil.test)"/>',
            '<style>@import "https://evil.test/a.css";</style>',
            '<style>rect{fill:url("//evil.test/x")}</style>',
            '<animate attributeName="href" to="javascript:alert(1)"/>',
            '<set attributeName="onclick" to="alert(1)"/>',
        ]
        for (const part of hostile) {
            const svg = drawn(`${part}<circle r="5"/>`)?.svg
            expect(svg).toContain('<circle r="5"/>')
            expect(svg).not.toMatch(/evil|alert|script|data:|onload|onclick|image|foreign/iu)
        }
        // What a link wraps is still drawn.
        expect(drawn('<a href="https://evil.test"><path d="M1 1"/></a>')?.svg).toContain('M1 1')
    })

    it('are refused when they cannot be read whole, or would never end', () => {
        const bomb = Array.from(
            { length: 12 },
            (_, level) => `<g id="a${level + 1}">${`<use href="#a${level}"/>`.repeat(10)}</g>`
        ).join('')
        for (const source of [
            '',
            'hello',
            '<html><svg/></html>',
            '<svg viewBox="0 0 1 1"><g></svg>',
            '<svg viewBox="0 0 1 1"><g',
            '<svg><rect/></svg>',
            '<!DOCTYPE svg [<!ENTITY a "b">]><svg viewBox="0 0 1 1"/>',
            '<svg viewBox="0 0 1 1"><text>&a;</text></svg>',
            `<svg viewBox="0 0 1 1"><path id="a0"/>${bomb}<use href="#a12"/></svg>`,
            '<svg viewBox="0 0 1 1"><g id="a"><use href="#a"/></g></svg>',
            `<svg viewBox="0 0 1 1">${'<g>'.repeat(200)}${'</g>'.repeat(200)}</svg>`,
            `<svg viewBox="0 0 1 1"><path d="${'0'.repeat(MAX_SVG_LENGTH)}"/></svg>`,
        ])
            expect(cleanSvg(source)).toBeNull()
    })

    it('are read in little time, whatever they are made of', () => {
        const size = 1_500_000
        const slow = [
            `<style>${'a'.repeat(size)}</style>`,
            `<style>${'/*'.repeat(size / 2)}</style>`,
            `<style>${'{'.repeat(size)}</style>`,
            `<style>${'.a{fill:red}'.repeat(20_000)}</style>${'<g class="a"/>'.repeat(20_000)}`,
            `<path d="${'url( '.repeat(size / 5)}"/>`,
            `<path style="${'fill:red;'.repeat(size / 9)}"/>`,
            '<g '.repeat(size / 3),
            '&'.repeat(size),
            '<!--'.repeat(size / 4),
        ]
        const start = performance.now()
        for (const part of slow) drawn(part)
        expect(performance.now() - start).toBeLessThan(3_000)
    })
})

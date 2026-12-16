import { describe, expect, test } from 'bun:test'

import { renderToStaticMarkup } from 'react-dom/server'

import { Sidebar, SidebarMenuButton, SidebarProvider } from './sidebar'

function railMarkup(dir?: 'ltr' | 'rtl', side?: 'left' | 'right' | 'start' | 'end') {
    return renderToStaticMarkup(
        <SidebarProvider>
            <Sidebar dir={dir} side={side} collapsible="icon">
                <span>Nav</span>
            </Sidebar>
        </SidebarProvider>
    )
}

describe('sidebar rail side', () => {
    test('the default rail sits at the inline-start edge in LTR', () => {
        const html = railMarkup('ltr')

        expect(html).toContain('data-side="start"')
        expect(html).toContain('data-[side=start]:start-0')
        expect(html).not.toContain('data-[side=left]:left-0')
    })

    test('the default rail mirrors to the inline-start edge in RTL', () => {
        // Logical positioning is what puts the rail on the right in an RTL
        // document: inset-inline-start flips with dir, so the same start
        // classes must serve both directions (QA1B-27/28/29).
        const html = railMarkup('rtl')

        expect(html).toContain('data-side="start"')
        expect(html).toContain('data-[side=start]:start-0')
        expect(html).not.toContain('data-[side=left]:left-0')
    })

    test('an explicit end side puts the rail at the inline-end edge', () => {
        const html = railMarkup('ltr', 'end')

        expect(html).toContain('data-side="end"')
        expect(html).toContain('data-[side=end]:end-0')
    })

    test('menu rows grow to a touch target under a coarse pointer', () => {
        const html = renderToStaticMarkup(
            <SidebarProvider>
                <SidebarMenuButton>Channels</SidebarMenuButton>
            </SidebarProvider>
        )

        expect(html).toContain('pointer-coarse:min-h-11')
    })
})

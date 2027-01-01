import { pageOfLink, type SourcePage } from '@postdot/core'
import Markdown, { type AllowElement, type ExtraProps } from 'react-markdown'

import { AssistantOpenButton } from '@/components/assistant-block'
import {
    AssistantMarkdownLink,
    assistantMarkdownOptions,
} from '@/components/assistant-markdown-link'
import { useAssistantWorkspace } from '@/components/assistant-workspace-context'
import { sourcePageHref } from '@/lib/assistant-block-navigation'
import { linkStudioPaths, studioAnswerLink } from '@/lib/assistant-layout'
import { withFixedSpaces } from '@/lib/typography'
import * as m from '@/paraglide/messages.js'

type MarkdownElement = NonNullable<ExtraProps['node']>
type MarkdownRoot = Extract<NonNullable<Parameters<AllowElement>[2]>, { type: 'root' }>

function placeAssistantActions(origin: string) {
    function actions(links: Set<string>): MarkdownElement {
        return {
            type: 'element',
            tagName: 'div',
            properties: {
                className: ['mt-2', 'mb-3', 'last:mb-0', 'flex', 'flex-wrap', 'gap-2'],
                dataAssistantActions: true,
            },
            children: [...links].map(href => ({
                type: 'element',
                tagName: 'a',
                properties: { href, dataAssistantAction: true },
                children: [],
            })),
        }
    }

    function visit(parent: MarkdownElement | MarkdownRoot, links: Set<string>) {
        for (let index = 0; index < parent.children.length; index++) {
            const child = parent.children[index]
            if (child?.type !== 'element') continue
            const href = child.properties.href
            if (child.tagName === 'a' && typeof href === 'string') {
                const studioHref = studioAnswerLink(href, origin)
                if (studioHref !== null) {
                    links.add(studioHref)
                    child.tagName = 'span'
                    child.properties = {}
                }
                continue
            }
            if (child.tagName === 'p' || child.tagName === 'li' || /^h[1-6]$/.test(child.tagName)) {
                const localLinks = new Set<string>()
                visit(child, localLinks)
                if (localLinks.size === 0) continue
                if (child.tagName === 'li') child.children.push(actions(localLinks))
                else parent.children.splice(++index, 0, actions(localLinks))
            } else {
                visit(child, links)
            }
        }
    }

    return (tree: MarkdownRoot) => {
        const links = new Set<string>()
        visit(tree, links)
        if (links.size > 0) tree.children.push(actions(links))
    }
}

/** No line starts with a sign that belongs to the word before; code stays as it was written. */
function fixSpaces(node: MarkdownElement | MarkdownRoot) {
    for (const child of node.children) {
        if (child.type === 'text') child.value = withFixedSpaces(child.value)
        else if (child.type === 'element' && child.tagName !== 'code' && child.tagName !== 'pre')
            fixSpaces(child)
    }
}

export function AssistantMarkdown({
    text,
    pages,
}: {
    readonly text: string
    /** What the answer stands on: a link to a private one opens its copy in Postdot. */
    readonly pages?: readonly SourcePage[] | undefined
}) {
    const workspace = useAssistantWorkspace()
    return (
        <div
            dir="auto"
            className="min-w-0 break-words text-sm leading-6 [&_p+p]:mt-3 [&_ul]:list-disc [&_ol]:list-decimal [&_ol,&_ul]:ps-5 [&_pre]:my-2 [&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:bg-muted [&_pre]:p-3 [&_code]:font-mono [&_blockquote]:my-3 [&_blockquote]:rounded-md [&_blockquote]:bg-surface-inset/60 [&_blockquote]:px-4 [&_blockquote]:py-2.5 [&_li+li]:mt-1 [&_ol]:my-3 [&_ul]:my-3 [&_:is(h1,h2,h3,h4)]:mt-5 [&_:is(h1,h2,h3,h4)]:mb-2 [&_:is(h1,h2,h3,h4)]:font-semibold [&>:first-child]:mt-0">
            <Markdown
                {...assistantMarkdownOptions}
                rehypePlugins={[
                    [placeAssistantActions, window.location.origin],
                    () => (tree: MarkdownRoot) => fixSpaces(tree),
                ]}
                components={{
                    // An answer or a reading copy sits under the page heading:
                    // its own headings go one level down, never back to the top.
                    h1: ({ children }) => <h2>{children}</h2>,
                    h2: ({ children }) => <h3>{children}</h3>,
                    h3: ({ children }) => <h4>{children}</h4>,
                    h4: ({ children }) => <h5>{children}</h5>,
                    h5: ({ children }) => <h6>{children}</h6>,
                    h6: ({ children }) => <h6>{children}</h6>,
                    // A wide table scrolls on its own; the conversation never does.
                    table: ({ children }) => (
                        <div className="my-3 overflow-x-auto rounded-md bg-surface-raised">
                            <table className="w-full text-start text-[13px] leading-5 [&_:is(td,th)]:px-3 [&_:is(td,th)]:py-2 [&_:is(td,th)]:text-start [&_:is(td,th)]:align-top [&_th]:font-medium [&_th]:text-muted-foreground [&_tbody_tr]:border-t [&_tbody_tr]:border-border/60">
                                {children}
                            </table>
                        </div>
                    ),
                    a: ({ href, children, node }) => {
                        if (href && node?.properties.dataAssistantAction)
                            return <AssistantOpenButton href={href} />
                        const page = pageOfLink(pages, href)
                        if (page !== undefined)
                            return (
                                <button
                                    type="button"
                                    className="cursor-pointer text-start text-primary underline"
                                    onClick={() => void workspace.openBeside(sourcePageHref(page))}>
                                    {children}
                                </button>
                            )
                        return (
                            <AssistantMarkdownLink
                                href={href}
                                origin={window.location.origin}
                                onOpenStudio={workspace.openBeside}
                                openLabel={
                                    workspace.mobile
                                        ? m.assistant_open_page()
                                        : m.assistant_open_beside()
                                }>
                                {children}
                            </AssistantMarkdownLink>
                        )
                    },
                }}>
                {linkStudioPaths(text)}
            </Markdown>
        </div>
    )
}

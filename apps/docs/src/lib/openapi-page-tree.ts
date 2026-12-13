import type { Item } from 'fumadocs-core/page-tree'
import type { LoaderPlugin, PageData } from 'fumadocs-core/source'
import { createElement, Fragment } from 'react'

/** The `_openapi` frontmatter `sync:openapi` writes on every generated page. */
type OpenAPIPage = {
    method?: unknown
    webhook?: unknown
    deprecated?: unknown
}

/** The base `PageData` type does not name the frontmatter fields of a page. */
type OpenAPIPageData = PageData & { _openapi?: OpenAPIPage }

/** Method colors, matching the badges `fumadocs-openapi` draws. */
const methodColor: Record<string, string> = {
    GET: 'text-green-600 dark:text-green-400',
    HEAD: 'text-green-600 dark:text-green-400',
    QUERY: 'text-cyan-600 dark:text-cyan-400',
    POST: 'text-blue-600 dark:text-blue-400',
    PUT: 'text-yellow-600 dark:text-yellow-400',
    PATCH: 'text-orange-600 dark:text-orange-400',
    DELETE: 'text-red-600 dark:text-red-400',
}

function methodLabel(method: string) {
    const normalized = method.toUpperCase()
    const color = methodColor[normalized] ?? 'text-fd-muted-foreground'
    return createElement(
        'span',
        { className: `font-mono font-medium ${color} ms-auto text-xs text-nowrap` },
        normalized
    )
}

/**
 * Sidebar decoration of the generated reference pages: the HTTP method, a
 * webhook badge and a strikethrough on deprecated operations.
 *
 * `openapiPlugin()` of `fumadocs-openapi/server` does the same, but its module
 * also exports the Node-only document loader, so importing it drags
 * `@scalar/json-magic/bundle/plugins/node` and `node:path` into the browser
 * graph. The page tree is built in every renderer, including the browser, so
 * that decoration is reproduced here from the frontmatter alone. Keep this
 * module free of `fumadocs-openapi/server` imports.
 */
export function openapiPageTree(): LoaderPlugin {
    return {
        name: 'postdot:openapi',
        enforce: 'pre',
        transformPageTree: {
            file(node, filePath) {
                if (!filePath) return node
                const file = this.storage.read(filePath)
                if (!file || file.format !== 'page') return node
                const page = (file.data as OpenAPIPageData)._openapi
                if (!page || typeof page !== 'object') return node
                return decorate(node, page)
            },
        },
    }
}

function decorate(node: Item, page: OpenAPIPage): Item {
    if (page.deprecated) {
        node.name = createElement(
            'span',
            { className: 'fd-page-tree-item-name line-through' },
            node.name
        )
    }
    if (page.webhook) {
        node.name = createElement(
            Fragment,
            null,
            node.name,
            ' ',
            createElement(
                'span',
                {
                    className:
                        'ms-auto border border-current px-1 rounded-lg text-xs text-nowrap font-mono',
                },
                'Webhook'
            )
        )
    } else if (typeof page.method === 'string' && page.method.length > 0) {
        node.name = createElement(Fragment, null, node.name, ' ', methodLabel(page.method))
    }
    return node
}

<!-- cspell:ignore webmcp -->

# UI SDK (ui-sdk.dev) for Postdot: study

Date: 2026-11-29. Source: ui-sdk.dev, ui-sdk.dev/docs/agents, github.com/vercel-labs/ui.

## What it is

A beta library (Apache-2.0, no tagged release yet, APIs may change before general
availability) of UI behaviors (`createPopup`, `createListbox`, `createTypeahead`, roving focus,
virtualizer and about fifty more) that agents assemble into components, with adapters for
React, Vue, Svelte, Solid and Web Components. Its agent bridge (`createAgent()` from
`@ui-sdk/react/agent`) lets an agent read a snapshot of components (ref, type, label, value,
actions) and call their actions (`agent.act({ ref, action: 'setValue', args })`) without
screenshots, optionally exposed to the browser through WebMCP, with an `allow` callback and a
`source: 'agent'` flag on change callbacks. The bridge only sees components built with UI SDK.

## Fit for Postdot

- Agents already drive Postdot without the UI: REST API, an MCP server covering Studio
  operations with permissions and approvals, the CLI, and the in-Studio Assistant. That path is
  more robust and auditable than operating widgets, and it is where agent work belongs.
- The bridge would only help agents that operate the web page itself (browser agents). Getting
  it means rebuilding `packages/ui` on UI SDK primitives instead of Base UI: a large, risky
  migration onto a beta without releases.
- Browser agents can already drive Studio through the accessibility tree; label-in-name and
  axe work (ISSUE-230) keeps that reliable.

## Recommendation

Do not migrate. Revisit when UI SDK reaches general availability. If agents operating the open
page become a need (for example the Assistant filling the form on screen, or browsers offering
WebMCP), first try exposing existing MCP tools as page-level WebMCP tools from Studio: same
permissions and approvals, no component rewrite.

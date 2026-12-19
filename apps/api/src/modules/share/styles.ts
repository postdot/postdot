import { reviewPageStyles } from '../review/styles'

/**
 * The public share pages' stylesheet: the review page's own Studio tokens and
 * faces, plus the shapes a calendar and a report need. The pages stand in for
 * the Studio in front of a client, so the background, surfaces, text, borders,
 * actions and radii are the same values; nothing here invents a lookalike
 * palette.
 *
 * The calendar reads as a grid and gets the width; the report and the preview
 * read as a document and keep a measure. State is always one muted word, never
 * a pill; rows are separated by hairlines, not boxed cards. The report prints:
 * a browser's "Print to PDF" drops the navigation, reveals the charts' data
 * tables and keeps every block on one page.
 */

export const sharePageStyles = `
${reviewPageStyles}

/* Layout: the calendar grid takes the width, documents keep a measure. */
main { max-width: 40rem; }
.calendar-page header, .calendar-page main { max-width: 64rem; }
.report-page header, .report-page main { max-width: 44rem; }

/* Provider marks sit on their white tile in both themes, like the Studio. */
.mark {
    display: inline-grid;
    place-items: center;
    inline-size: 1.25rem;
    block-size: 1.25rem;
    border-radius: var(--radius);
    background: #ffffff;
    flex: none;
}
.mark svg { display: block; inline-size: 0.9375rem; block-size: 0.9375rem; }
.mark-tile { fill: #ffffff; }

/* Calendar: the overline, the range as the title between previous and next,
   and the week/month toggle. */
.overline { color: var(--muted-foreground); font-size: 0.8125rem; margin: 0 0 0.25rem; }
.cal-nav {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    margin-block: 0.25rem 0.75rem;
}
.cal-nav h1 { flex: 1; margin: 0; text-align: center; }
.cal-nav a { color: var(--muted-foreground); font-size: 0.8125rem; text-decoration: none; flex: none; }
.cal-nav a:hover { color: var(--foreground); }
.view-toggle { display: flex; gap: 0.25rem; margin-block: 0 1rem; }
.view-toggle a {
    color: var(--muted-foreground);
    font-size: 0.8125rem;
    text-decoration: none;
    padding: 0.25rem 0.625rem;
    border-radius: var(--radius);
}
.view-toggle a:hover { color: var(--foreground); }
.view-toggle a[aria-current='page'] {
    background: var(--surface-inset);
    color: var(--foreground);
    font-weight: 500;
}

/* The grid: seven day columns on desktop, one day per row on a phone. */
.grid { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 0.75rem 0.5rem; }
.cell { min-inline-size: 0; }
.cell h2 {
    display: flex;
    align-items: baseline;
    gap: 0.375rem;
    font-size: 0.75rem;
    font-weight: 600;
    color: var(--muted-foreground);
    margin: 0 0 0.375rem;
}
.cell.outside h2 { opacity: 0.55; }
.cell-outside { font-weight: 400; }
.cell-entries { display: grid; gap: 0.375rem; align-content: start; }

/* One entry: mark and time on the first line, then the title, then the state
   as one muted word. No pill and no border carry the state. */
.entry {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    grid-template-areas:
        'mark time'
        'title title'
        'state state'
        'project project';
    align-items: center;
    column-gap: 0.375rem;
    row-gap: 0.125rem;
    padding: 0.375rem 0.5rem;
    border-radius: var(--radius);
    text-decoration: none;
    color: var(--foreground);
}
.entry:hover { background: var(--surface-inset); }
.entry .mark { grid-area: mark; }
.entry time {
    grid-area: time;
    color: var(--muted-foreground);
    font-size: 0.75rem;
    font-variant-numeric: tabular-nums;
}
.entry .entry-title {
    grid-area: title;
    font-size: 0.8125rem;
    font-weight: 500;
    line-height: 1.35;
    overflow-wrap: anywhere;
}
.entry.compact .entry-title {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
}
.entry .entry-state { grid-area: state; color: var(--muted-foreground); font-size: 0.6875rem; }
.entry .entry-project {
    grid-area: project;
    color: var(--muted-foreground);
    font-size: 0.6875rem;
    overflow-wrap: anywhere;
}

@media (max-width: 640px) {
    .grid { grid-template-columns: minmax(0, 1fr); gap: 1.25rem; }
    .cell h2 { font-size: 0.8125rem; }
    .cell-entries { gap: 0; }
    .entry {
        grid-template-columns: auto auto minmax(0, 1fr) auto;
        grid-template-areas:
            'mark time title state'
            'project project project project';
        row-gap: 0.25rem;
        padding: 0.5rem 0.25rem;
        border-block-end: 1px solid var(--border);
        border-radius: 0;
    }
    .entry:last-child { border-block-end: none; }
    .entry .entry-title { font-size: 0.90625rem; }
    .entry .entry-state { font-size: 0.75rem; }
}

/* The report's header: the client's avatar and name large, the period beneath. */
.report-header { gap: 0.875rem; padding-block: 2rem 1.25rem; }
.avatar.large {
    inline-size: 3rem;
    block-size: 3rem;
    font-size: 1.25rem;
    border-radius: calc(var(--radius) * 2);
}
.report-heading { display: grid; gap: 0.125rem; min-inline-size: 0; }
.report-name {
    font-size: 1.375rem;
    font-weight: 600;
    letter-spacing: -0.01em;
    line-height: 1.25;
    overflow-wrap: anywhere;
}
.report-header .period { color: var(--muted-foreground); font-size: 0.875rem; }
.report-header .subtitle { color: var(--muted-foreground); font-size: 0.8125rem; }

/* The KPI strip: large numerals on hairline dividers, no boxed cards. */
.kpis {
    display: flex;
    flex-wrap: wrap;
    margin-block: 0.5rem 1.5rem;
    border-block: 1px solid var(--border);
}
.kpi { flex: 1 1 7rem; padding: 1rem 1.25rem; border-inline-start: 1px solid var(--border); }
.kpi:first-child { border-inline-start: none; padding-inline-start: 0; }
.kpi-value {
    display: block;
    font-size: 1.75rem;
    font-weight: 600;
    letter-spacing: -0.02em;
    line-height: 1.15;
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
}
/* A name rather than a numeral sits smaller, so the strip keeps its height. */
.kpi-value.name {
    font-size: 1.0625rem;
    letter-spacing: normal;
    line-height: 1.3;
    font-variant-numeric: normal;
}
.kpi-label {
    display: block;
    color: var(--muted-foreground);
    font-size: 0.8125rem;
    margin-block-start: 0.25rem;
}

/* Report sections and the plain-SVG charts. The data table beside each chart
   carries the same numbers for screen readers and for print. */
section.report { margin-block: 1.75rem; }
section.report h2 {
    font-size: 0.8125rem;
    font-weight: 600;
    color: var(--muted-foreground);
    margin: 0 0 0.5rem;
}
section.report p { margin: 0 0 0.375rem; overflow-wrap: anywhere; }
.chart { display: block; inline-size: 100%; block-size: auto; margin-block: 0.25rem; }
.chart-label { fill: var(--foreground); font-family: var(--font-body); font-size: 13px; }
.chart-count {
    fill: var(--muted-foreground);
    font-family: var(--font-body);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
}
.chart-track { fill: var(--surface-inset); }
.chart-bar { fill: var(--action); }
.spark-line {
    stroke: var(--action);
    stroke-width: 2;
    stroke-linejoin: round;
    stroke-linecap: round;
}
.spark-dot { fill: var(--action); }
.data {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    clip-path: inset(50%);
    white-space: nowrap;
    border: 0;
}

/* Best posts as rows on hairlines, with the media thumbnail when there is one. */
.best-rows { border-block-start: 1px solid var(--border); }
.best-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.75rem;
    padding: 0.625rem 0.25rem;
    border-block-end: 1px solid var(--border);
    text-decoration: none;
    color: var(--foreground);
}
.best-row:hover { background: var(--surface-inset); }
.best-row .thumb {
    inline-size: 2.5rem;
    block-size: 2.5rem;
    object-fit: cover;
    border-radius: var(--radius);
    flex: none;
    background: var(--surface-inset);
}
.best-title { flex: 1; min-inline-size: 0; font-weight: 500; overflow-wrap: anywhere; }
.best-meta {
    display: flex;
    align-items: center;
    gap: 0.375rem;
    flex: none;
    color: var(--muted-foreground);
    font-size: 0.8125rem;
}
.best-meta .mark { inline-size: 1rem; block-size: 1rem; }
.best-meta .mark svg { inline-size: 0.75rem; block-size: 0.75rem; }

.back {
    display: inline-block;
    margin-bottom: 1rem;
    color: var(--muted-foreground);
    font-size: 0.8125rem;
    text-decoration: none;
}
.back:hover { color: var(--foreground); }
header .subtitle { color: var(--muted-foreground); font-size: 0.8125rem; }
.expires { margin-block-start: 1.5rem; }

/* Print: a clean one or two pages. Navigation goes, the charts' data tables
   come out of hiding, and no block splits across pages. */
@media print {
    :root {
        --background: #ffffff;
        --surface-raised: #ffffff;
        --surface-inset: #f4f4f4;
        --foreground: #000000;
        --muted-foreground: #444444;
        --border: #d4d4d4;
        --action: #000000;
    }
    @page { margin: 1.5cm; }
    body { background: #ffffff; font-size: 0.8125rem; }
    header, main,
    .calendar-page header, .calendar-page main,
    .report-page header, .report-page main {
        max-inline-size: none;
        padding-inline: 0;
    }
    .cal-nav a, .view-toggle, .back { display: none; }
    .cal-nav h1 { text-align: start; }
    .data {
        position: static;
        inline-size: 100%;
        block-size: auto;
        margin: 0.5rem 0 0;
        overflow: visible;
        clip: auto;
        clip-path: none;
        white-space: normal;
        border-collapse: collapse;
        font-size: 0.75rem;
    }
    .data caption { text-align: start; color: var(--muted-foreground); padding-block-end: 0.25rem; }
    .data th, .data td {
        text-align: start;
        padding: 0.1875rem 0.5rem;
        border-block-end: 1px solid var(--border);
    }
    .kpis { break-inside: avoid; }
    .kpi-value { font-size: 1.375rem; }
    section.report, .best-row, .entry, .cell { break-inside: avoid; }
    .chart { max-inline-size: 100%; }
    .best-row .thumb { inline-size: 2rem; block-size: 2rem; }
    .entry:hover, .best-row:hover { background: transparent; }
}
`.trim()

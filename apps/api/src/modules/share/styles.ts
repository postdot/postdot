import { reviewPageStyles } from '../review/styles'

/**
 * The public share pages' stylesheet: the review page's own Studio tokens and
 * faces, plus the few shapes a calendar and a report need. The pages stand in
 * for the Studio in front of a client, so the background, surfaces, text,
 * borders, actions and radii are the same values; nothing here invents a
 * lookalike palette.
 *
 * Only post cards and day groups carry a border or a raised surface.
 * Everything else is type, spacing and muted labels, which keeps the page
 * quiet next to the content itself.
 */

export const sharePageStyles = `
${reviewPageStyles}
main { max-width: 36rem; }
.day { margin-bottom: 1.25rem; }
.day h2 {
    font-size: 0.8125rem;
    font-weight: 600;
    color: var(--muted-foreground);
    margin: 0 0 0.5rem;
}
.project-group h2 {
    font-size: 0.9375rem;
    font-weight: 600;
    margin: 1.5rem 0 0.75rem;
}
.entry {
    display: flex;
    align-items: baseline;
    gap: 0.625rem;
    padding: 0.5rem 0.75rem;
    background: var(--surface-raised);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    margin-bottom: 0.375rem;
    text-decoration: none;
    color: var(--foreground);
}
.entry:hover { border-color: var(--muted-foreground); }
.entry time {
    color: var(--muted-foreground);
    font-size: 0.8125rem;
    flex: none;
    font-variant-numeric: tabular-nums;
}
.entry .entry-title { font-weight: 500; overflow-wrap: anywhere; flex: 1; }
.entry .entry-channel { color: var(--muted-foreground); font-size: 0.8125rem; flex: none; }
.entry .entry-state {
    color: var(--muted-foreground);
    font-size: 0.75rem;
    flex: none;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0 0.375rem;
}
.nav { display: flex; gap: 1rem; margin-block: 1rem; }
.nav a { color: var(--muted-foreground); font-size: 0.8125rem; text-decoration: none; }
.nav a:hover { color: var(--foreground); }
section.report { margin-block: 1.5rem; }
section.report h2 {
    font-size: 0.8125rem;
    font-weight: 600;
    color: var(--muted-foreground);
    margin: 0 0 0.5rem;
}
section.report p { margin: 0 0 0.375rem; overflow-wrap: anywhere; }
.top-post {
    padding: 0.625rem 0.75rem;
    background: var(--surface-raised);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    margin-bottom: 0.375rem;
}
.top-post a { color: var(--foreground); text-decoration: none; font-weight: 500; overflow-wrap: anywhere; }
.top-post a:hover { text-decoration: underline; }
.top-post .metric { color: var(--muted-foreground); font-size: 0.8125rem; margin-top: 0.125rem; }
.back { display: inline-block; margin-bottom: 1rem; color: var(--muted-foreground); font-size: 0.8125rem; text-decoration: none; }
.back:hover { color: var(--foreground); }
header .subtitle { color: var(--muted-foreground); font-size: 0.8125rem; }
.avatar.hue { color: #ffffff; }
`.trim()

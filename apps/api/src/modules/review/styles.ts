import { reviewFontFacesCss } from './fonts'

/**
 * The public review page's whole stylesheet, inline in the document.
 *
 * The values are Studio's own tokens rather than lookalikes: the page stands in
 * for the Studio in front of a client, so its background, raised surface, text,
 * border, action and radius come from `packages/ui/src/styles/globals.css`. The
 * page is served outside the Studio bundle, which is why the handful it needs
 * are repeated here instead of imported; one page's worth is smaller than a
 * design-system stylesheet.
 *
 * Only the post card carries a border. Everything else is type, spacing and the
 * raised surface, which keeps the page quiet next to the post itself.
 */

export const reviewPageStyles = `
${reviewFontFacesCss}
:root {
    color-scheme: light dark;
    --background: #f4f4f4;
    --surface-raised: #ffffff;
    --surface-inset: #ededed;
    --foreground: #1c1c1c;
    --muted-foreground: #666666;
    --border: #e2e2e2;
    --input: #dcdcdc;
    --action: #1c1c1c;
    --action-foreground: #ffffff;
    --focus: #2457d6;
    --radius: 3px;
    --font-body: 'Host Grotesk', 'Noto Sans Arabic', ui-sans-serif, system-ui, sans-serif;
}
@media (prefers-color-scheme: dark) {
    :root {
        --background: #171717;
        --surface-raised: #202020;
        --surface-inset: #252525;
        --foreground: #f4f4f4;
        --muted-foreground: #aaaaaa;
        --border: #2e2e2e;
        --input: #383838;
        --action: #f4f4f4;
        --action-foreground: #1c1c1c;
        --focus: #94b5ff;
    }
}
/* Host Grotesk has no Arabic glyphs, so each script locale appends its face:
   the unicode-range on every @font-face keeps Latin text on Host Grotesk. */
:lang(ar),
:lang(ur) {
    --font-body: 'Host Grotesk', 'Noto Sans Arabic', ui-sans-serif, system-ui, sans-serif;
}
:lang(fa) {
    --font-body: 'Host Grotesk', 'Vazirmatn', ui-sans-serif, system-ui, sans-serif;
}
* { box-sizing: border-box; }
body {
    margin: 0;
    background: var(--background);
    color: var(--foreground);
    font-family: var(--font-body);
    font-size: 0.90625rem;
    line-height: 1.55;
    -webkit-font-smoothing: antialiased;
}
header, main { max-width: 32rem; margin-inline: auto; padding-inline: 1.25rem; }
header { display: flex; align-items: center; gap: 0.5rem; padding-block: 1.75rem 1.25rem; }
.avatar {
    display: grid;
    place-items: center;
    inline-size: 2rem;
    block-size: 2rem;
    border-radius: var(--radius);
    background: var(--surface-inset);
    color: var(--muted-foreground);
    font-size: 0.8125rem;
    font-weight: 600;
    flex: none;
}
.avatar.round { border-radius: 999px; }
.avatar.small { inline-size: 1.5rem; block-size: 1.5rem; font-size: 0.6875rem; }
.project { font-weight: 600; overflow-wrap: anywhere; }
h1 { font-size: 1.25rem; line-height: 1.25; font-weight: 600; letter-spacing: -0.01em; margin: 0 0 0.375rem; }
p { margin: 0 0 0.75rem; }
.lede { color: var(--foreground); margin-bottom: 1.25rem; }
.post {
    background: var(--surface-raised);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 1rem;
    margin-bottom: 0.75rem;
}
.author { display: flex; align-items: center; gap: 0.5rem; margin-bottom: 0.75rem; }
.author-name { font-weight: 600; overflow-wrap: anywhere; }
.author-platform { color: var(--muted-foreground); font-size: 0.8125rem; }
.post-title { font-size: 1rem; font-weight: 600; margin: 0 0 0.375rem; overflow-wrap: anywhere; }
.post-body { white-space: pre-wrap; overflow-wrap: anywhere; margin: 0; }
.media { display: grid; gap: 0.5rem; grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr)); margin-top: 0.875rem; }
.media img { inline-size: 100%; block-size: auto; border-radius: var(--radius); display: block; background: var(--surface-inset); }
.muted { color: var(--muted-foreground); font-size: 0.8125rem; }
.actions { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-block: 1.25rem 0.5rem; }
button, .button {
    font: inherit;
    font-size: 0.90625rem;
    font-weight: 500;
    line-height: 1.5;
    border-radius: var(--radius);
    border: 1px solid transparent;
    padding: 0.5rem 0.875rem;
    cursor: pointer;
    text-decoration: none;
    display: inline-block;
}
button.primary { background: var(--action); color: var(--action-foreground); }
button.secondary, .button.secondary { background: transparent; color: var(--foreground); border-color: var(--border); }
:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
.panel { display: none; margin-block: 1rem 0; }
.panel:target, .panel.open { display: block; }
.panel label { display: block; font-size: 0.8125rem; font-weight: 500; margin-bottom: 0.375rem; }
.panel textarea {
    font: inherit;
    inline-size: 100%;
    min-block-size: 5.5rem;
    resize: vertical;
    padding: 0.5rem 0.625rem;
    border-radius: var(--radius);
    border: 1px solid var(--input);
    background: var(--surface-raised);
    color: var(--foreground);
}
.panel .submit { margin-top: 0.625rem; }
.notice { background: var(--surface-inset); border-radius: var(--radius); padding: 0.875rem 1rem; margin-block: 1.25rem; }
.decision { font-weight: 600; margin-bottom: 0.25rem; }
.comment { white-space: pre-wrap; overflow-wrap: anywhere; margin: 0; }
.comments { margin-block: 1.75rem 0; }
.comments h2 { font-size: 1rem; font-weight: 600; margin: 0 0 0.75rem; }
.comment-item { padding-block: 0.75rem; }
.comment-item + .comment-item { border-top: 1px solid var(--border); }
.comment-meta { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0.5rem; margin-bottom: 0.25rem; }
.comment-author { font-weight: 600; overflow-wrap: anywhere; }
.comment-resolved { color: var(--muted-foreground); font-size: 0.75rem; }
.comment-body { white-space: pre-wrap; overflow-wrap: anywhere; margin: 0; }
.comment-item.resolved .comment-body { color: var(--muted-foreground); }
.comment-controls { display: flex; flex-wrap: wrap; gap: 0.375rem 1rem; margin-top: 0.5rem; }
.comment-controls form { display: inline; }
.comment-controls button, .comment-controls .button {
    background: none;
    border: none;
    padding: 0;
    color: var(--muted-foreground);
    font-size: 0.8125rem;
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
}
.comment-form { margin-top: 1rem; }
.comment-form label { display: block; font-size: 0.8125rem; font-weight: 500; margin-bottom: 0.375rem; }
.comment-form textarea {
    font: inherit;
    inline-size: 100%;
    min-block-size: 4rem;
    resize: vertical;
    padding: 0.5rem 0.625rem;
    border-radius: var(--radius);
    border: 1px solid var(--input);
    background: var(--surface-raised);
    color: var(--foreground);
}
.comment-form .submit { margin-top: 0.5rem; }
.error { color: #b3261e; font-size: 0.8125rem; margin-top: 0.5rem; }
@media (prefers-color-scheme: dark) { .error { color: #f2b8b5; } }
`.trim()

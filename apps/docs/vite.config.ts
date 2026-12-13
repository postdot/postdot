import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import tailwindcss from '@tailwindcss/vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import viteReact from '@vitejs/plugin-react'
import { fumadocsMdx } from 'fumadocs-mdx/vite'
import Icons from 'unplugin-icons/vite'
import { defineConfig } from 'vite'

import { latestPublishedRelease, parseReleaseSections } from '../../scripts/release/pins'
import {
    collectDocsSlugs,
    collectEditorialPages,
    collectLocalizedDocsSlugs,
    collectLocalizedEditorialPages,
    markdownOutputPath,
} from './scripts/docs-paths'
import { fetchGitHubStars } from './scripts/github-stars'
import { translatedLocales } from './src/lib/i18n'
import { githubRepository } from './src/lib/project-links'

const slugs = collectDocsSlugs()
const githubStars = await fetchGitHubStars(githubRepository)
// The releases page is the one place that names versions; the site reads the latest from it.
const releasesPage = readFileSync(
    new URL('./content/docs/(self-hosting)/(deployment)/releases.mdx', import.meta.url),
    'utf8'
)
const latestVersion = latestPublishedRelease(releasesPage).version
const latestRelease = {
    version: latestVersion,
    released:
        parseReleaseSections(releasesPage).find(section => section.version === latestVersion)
            ?.released ?? null,
}

export default defineConfig({
    server: { port: 5174 },
    define: {
        'import.meta.env.VITE_SITE_URL': JSON.stringify(
            process.env.POSTDOT_SITE_URL ?? 'http://127.0.0.1:5174'
        ),
        'import.meta.env.VITE_UMAMI_ID': JSON.stringify(process.env.POSTDOT_UMAMI_ID ?? ''),
        'import.meta.env.VITE_UMAMI_URL': JSON.stringify(process.env.POSTDOT_UMAMI_URL ?? ''),
        'import.meta.env.VITE_LATEST_RELEASE': JSON.stringify(JSON.stringify(latestRelease)),
        'import.meta.env.VITE_GITHUB_STARS': JSON.stringify(githubStars?.toString() ?? ''),
    },
    resolve: {
        // Two copies of Fumadocs or React mean two router providers, and links
        // would silently fall back to plain anchors.
        dedupe: ['fumadocs-core', 'fumadocs-ui', 'fumadocs-mdx', 'react', 'react-dom'],
        alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
    },
    plugins: [
        tailwindcss(),
        // Icons are imported as components (`~icons/<set>/<name>`) and inlined at build
        // time; a missing set is installed on demand during development.
        Icons({ compiler: 'jsx', jsx: 'react', autoInstall: true }),
        fumadocsMdx(),
        tanstackStart({
            prerender: {
                enabled: true,
                crawlLinks: true,
                autoSubfolderIndex: false,
                failOnError: true,
                // Anchors and query strings do not change the static output, and a
                // trailing slash names the same page as the path without it.
                filter: ({ path }) =>
                    !/[#?]|%23|%3F/i.test(path) && (path === '/' || !path.endsWith('/')),
            },
            pages: [
                { path: '/', prerender: { enabled: true } },
                // The localized landing pages, one per prefixed language.
                ...translatedLocales.map(locale => ({
                    path: `/${locale}`,
                    prerender: { enabled: true },
                })),
                { path: '/legal', prerender: { enabled: true } },
                { path: '/privacy', prerender: { enabled: true } },
                ...['blog', 'alternatives', 'features'].map(section => ({
                    path: `/${section}`,
                    prerender: { enabled: true },
                })),
                ...collectEditorialPages().flatMap(page => [
                    { path: page.url, prerender: { enabled: true } },
                    {
                        path: `/llms-page/editorial/${page.section}/${page.slug}`,
                        prerender: { enabled: true, outputPath: `${page.url}.md` },
                    },
                ]),
                // Localized public pages: indexes, legal/privacy, editorial
                // articles and their Markdown exports, per prefixed locale.
                ...translatedLocales.flatMap(locale => [
                    { path: `/${locale}/legal`, prerender: { enabled: true } },
                    { path: `/${locale}/privacy`, prerender: { enabled: true } },
                    ...['blog', 'alternatives', 'features'].map(section => ({
                        path: `/${locale}/${section}`,
                        prerender: { enabled: true },
                    })),
                    ...collectLocalizedEditorialPages(locale).flatMap(page => [
                        { path: page.url, prerender: { enabled: true } },
                        {
                            path: `/llms-page/${locale}/editorial/${page.section}/${page.slug}`,
                            prerender: { enabled: true, outputPath: `${page.url}.md` },
                        },
                    ]),
                ]),
                { path: '/feed-rss', prerender: { enabled: true, outputPath: '/blog/rss.xml' } },
                { path: '/404', prerender: { enabled: true, outputPath: '/404.html' } },
                { path: '/llms-txt', prerender: { enabled: true, outputPath: '/llms.txt' } },
                {
                    path: '/llms-full-txt',
                    prerender: { enabled: true, outputPath: '/llms-full.txt' },
                },
                { path: '/sitemap-xml', prerender: { enabled: true, outputPath: '/sitemap.xml' } },
                { path: '/api-search', prerender: { enabled: true, outputPath: '/api/search' } },
                ...slugs.flatMap(slug => [
                    { path: `/docs${slug ? `/${slug}` : ''}`, prerender: { enabled: true } },
                    {
                        path: `/llms-page/docs${slug ? `/${slug}` : ''}`,
                        prerender: { enabled: true, outputPath: markdownOutputPath(slug) },
                    },
                ]),
                // Localized trees: every page renders (English fallback where
                // untranslated), but only real translations export Markdown.
                ...translatedLocales.flatMap(locale => [
                    ...slugs.map(slug => ({
                        path: `/${locale}/docs${slug ? `/${slug}` : ''}`,
                        prerender: { enabled: true },
                    })),
                    ...collectLocalizedDocsSlugs(locale).map(slug => ({
                        path: `/llms-page/${locale}/docs${slug ? `/${slug}` : ''}`,
                        prerender: {
                            enabled: true,
                            outputPath: markdownOutputPath(slug, locale),
                        },
                    })),
                ]),
            ],
        }),
        viteReact(),
    ],
})

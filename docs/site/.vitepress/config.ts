import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { withMermaid } from 'vitepress-plugin-mermaid';

// GitHub Pages project site — served at /docforum-core/, not domain root.
// Only set when building for Pages (see .github/workflows/deploy-docs.yml)
// so local `npm run dev`/`preview` still work at plain "/".
const base = process.env.GITHUB_PAGES ? '/docforum-core/' : '/';

// Issue #537: "Edit this page" links to each page's real source, written by
// scripts/sync-docs.mjs (run before every dev/build — see package.json) as
// it syncs content in. Keyed by page path relative to docs/site/, same as
// the `filePath` VitePress's `editLink.pattern` receives. Read synchronously
// since `defineConfig` itself isn't async; empty if sync hasn't run yet
// (e.g. a config-only edit), which just means no page gets an edit link
// until the next sync — never a wrong one.
const editLinksPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'edit-links.json');
const editLinks: Record<string, string> = existsSync(editLinksPath)
  ? JSON.parse(readFileSync(editLinksPath, 'utf8'))
  : {};

// VitePress serializes `themeConfig.editLink.pattern` with `.toString()` to
// ship it to the client, which drops any outer closure (an unrelated
// `ReferenceError: editLinks is not defined` at build time otherwise) — so
// the manifest has to be baked into the function's own source text, not
// captured from a surrounding `const`.
const editLinkPattern = new Function(
  'payload',
  `const editLinks = ${JSON.stringify(editLinks)}; return editLinks[payload.filePath] || 'https://github.com/DocForum';`,
) as (payload: { filePath: string }) => string;

// Issue #539: renders the ```mermaid fences in docs/module-graph.md (and any
// future Mermaid diagram) client-side. GitHub renders the same fences
// natively, so no change was needed there.
export default withMermaid({
  base,
  title: 'DocForum Docs',
  description:
    'Documentation for the DocForum organization — docforum-core, docforum-web, docforum-escrow.',
  cleanUrls: true,
  lastUpdated: true,
  // Dead internal links fail `vitepress build` (issue #347). Left explicit as
  // `false` because a broken link otherwise silently ships: `deploy-docs.yml`
  // only runs on `main`, so the first build that sees one is the deploy that
  // it stops. `build-docs.yml` runs the same build on every PR.
  // (sync-docs.mjs rewrites repo-relative links to GitHub URLs for the same
  // reason — relative paths mean nothing inside this site's tree.)
  ignoreDeadLinks: false,

  // Issue #537: pages with no entry in the manifest (generated pages like
  // api/reference.md and api/errors.md, whose source is a build artifact,
  // not a repo file) get no edit link — `pattern` alone can't suppress a
  // link per page, so unmappable pages are opted out via frontmatter here.
  transformPageData(pageData) {
    if (!editLinks[pageData.relativePath]) {
      pageData.frontmatter.editLink = false;
    }
  },

  head: [
    ['link', { rel: 'icon', type: 'image/svg+xml', href: `${base}favicon.svg` }],
    [
      'link',
      {
        href: 'https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,500;9..144,600;9..144,700&family=IBM+Plex+Sans:wght@400;500;600;700&display=swap',
        rel: 'stylesheet',
      },
    ],
  ],

  themeConfig: {
    logo: '/favicon.svg',

    // Issue #537. `filePath` is relative to docs/site/, matching the
    // manifest's keys. Falls back to the org page only if `pattern` is ever
    // reached for a page `transformPageData` didn't already opt out above —
    // belt and braces, not expected to render.
    editLink: {
      pattern: editLinkPattern,
      text: 'Edit this page on GitHub',
    },

    nav: [
      { text: 'Product', link: '/product/prd' },
      { text: 'Architecture', link: '/architecture/overview' },
      { text: 'API', link: '/api/reference' },
      { text: 'Roadmap', link: '/roadmap/core' },
      { text: 'Glossary', link: '/glossary' },
      { text: 'Runbooks', link: '/runbooks/escrow-event-alerts' },
      { text: 'Repos', link: '/repos/core' },
    ],

    sidebar: {
      '/product/': [{ text: 'Product', items: [{ text: 'PRD', link: '/product/prd' }] }],

      '/architecture/': [
        {
          text: 'Architecture',
          items: [
            { text: 'Overview', link: '/architecture/overview' },
            { text: 'Essentials (quick reference)', link: '/architecture/essentials' },
            { text: 'Module dependency graph', link: '/architecture/module-graph' },
          ],
        },
        {
          text: 'Architecture Decision Records',
          items: [
            { text: '0001 — Modular monolith', link: '/architecture/adr/0001-modular-monolith' },
            {
              text: '0002 — Stellar escrow as a library',
              link: '/architecture/adr/0002-stellar-escrow-for-fulfillment-payout',
            },
            {
              text: '0003 — Render preview deployment',
              link: '/architecture/adr/0003-render-preview-deployment',
            },
            {
              text: '0004 — Custodial payments v1',
              link: '/architecture/adr/0004-custodial-payments-v1',
            },
            {
              text: '0005 — Non-custodial payments v2 (proposed)',
              link: '/architecture/adr/0005-non-custodial-patient-payments',
            },
          ],
        },
      ],

      '/api/': [
        {
          text: 'API',
          items: [
            { text: 'Reference', link: '/api/reference' },
            { text: 'Error catalogue', link: '/api/errors' },
          ],
        },
      ],

      '/roadmap/': [
        {
          text: 'Roadmap',
          items: [
            { text: 'docforum-core', link: '/roadmap/core' },
            { text: 'docforum-web', link: '/repos/web/roadmap' },
            { text: 'docforum-escrow', link: '/repos/escrow/roadmap' },
          ],
        },
      ],

      '/runbooks/': [
        {
          text: 'Operator runbooks',
          items: [
            { text: 'Escrow event alerts', link: '/runbooks/escrow-event-alerts' },
            { text: 'Outbox dead letters', link: '/runbooks/outbox-dead-letters' },
          ],
        },
      ],

      '/repos/': [
        {
          text: 'The three repos',
          items: [
            { text: 'Overview', link: '/repos/core' },
            { text: 'docforum-core', link: '/repos/core' },
            { text: 'docforum-web', link: '/repos/web/overview' },
            { text: 'docforum-escrow', link: '/repos/escrow/overview' },
          ],
        },
        {
          text: 'docforum-web docs',
          items: [
            { text: 'README', link: '/repos/web/readme' },
            { text: 'Architecture essentials', link: '/repos/web/architecture' },
            { text: 'Roadmap', link: '/repos/web/roadmap' },
          ],
        },
        {
          text: 'docforum-escrow docs',
          items: [
            { text: 'README', link: '/repos/escrow/readme' },
            { text: 'Architecture essentials', link: '/repos/escrow/architecture' },
            { text: 'Roadmap', link: '/repos/escrow/roadmap' },
            { text: 'ADR 0001 — Generic escrow', link: '/repos/escrow/adr-0001' },
            { text: 'ADR 0002 — Per-escrow releaser', link: '/repos/escrow/adr-0002' },
            { text: 'ADR 0003 — SDK distribution', link: '/repos/escrow/adr-0003' },
          ],
        },
      ],
    },

    socialLinks: [{ icon: 'github', link: 'https://github.com/DocForum' }],

    search: { provider: 'local' },

    footer: {
      message: 'Docs are synced from each repo\'s own files at build time — see docs/site/scripts/sync-docs.mjs.',
      copyright: 'DocForum · Apache-2.0',
    },
  },
});

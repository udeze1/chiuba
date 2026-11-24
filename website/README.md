# CHiUBA Website

The public marketing/landing site for CHiUBA. Fully isolated from the mobile
app, backend, and `ops-dashboard` — its own `package.json`, `node_modules`,
and build. Nothing outside this folder is required to build or deploy it,
and it does not import from anywhere outside `website/`.

Vite + React + TypeScript. No router, no CSS framework, no state library —
this is a single static landing page, so none of that is needed.

## Develop

```
cd website
npm install
npm run dev
```

## Build

```
npm run build
```

Outputs to `website/dist/`. One static HTML entry point (`index.html`).

## Deploy

Point Vercel or Netlify at this repo with:

- **Root/base directory:** `website`
- **Build command:** `npm run build`
- **Output directory:** `dist`

## Structure

- `src/components/` — the landing-page sections (Hero, Everyday Money,
  Group Savings, The Idea, Closing, Header, Footer) and original SVG assets
  (`BrandMark`, `CircleMotif`, icon set).
- `src/styles/tokens.css` — CHiUBA brand design tokens (colors, type scale,
  spacing), sourced from `CLAUDE.md` §11/§16.

## Known follow-ups

- No public Privacy/Terms pages currently exist on this site — removed
  because the underlying legal content (`src/content/legal/*.ts` in the main
  app, unchanged, still the source of truth) has unresolved placeholders and
  hasn't completed final legal review. Re-add once that content is finalized.

Domain (`chiuba.com`) is confirmed real and set throughout — `index.html`'s
canonical/OG tags, `public/robots.txt`, `public/sitemap.xml`. The footer's
Support link uses the temporary support email `chiuba369@gmail.com` (no
`chiuba.com` mailbox is accessible yet); sending/receiving is still to be
verified.

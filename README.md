# ryehowardstone.com

Personal homepage for Rye Howard-Stone — an editorial, project-dense single page
built with [Astro](https://astro.build/).

## Develop

```bash
npm install
npm run dev      # local dev server
npm run build    # static build to dist/
npm run preview  # preview the production build
```

## Structure

- `src/pages/index.astro` — the page and all global styles
- `src/layouts/BaseLayout.astro` — `<head>`, meta, favicon, social card
- `src/components/ProjectCard.astro` — project card with screenshot
- `src/data/projects.ts` — project/publication content (edit here to update the site)
- `public/shots/` — project screenshots used on the cards
- `public/og.jpg` — social share image · `public/favicon.svg` — favicon

## Deploy

Static build published on Netlify (`netlify.toml`). Apex domain
`ryehowardstone.com`; CaseStack lives at the `casestack.ryehowardstone.com`
subdomain.

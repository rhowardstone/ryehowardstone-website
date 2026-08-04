# ryehowardstone.com

Astro 5 static site, self-hosted on a Hetzner VPS behind Cloudflare. **Not on Netlify** — that migration happened 2026-08-03.

## Deploying

Push to `main`. GitHub Actions builds and rsyncs to the server, then swaps a symlink. ~30s. Watch with `gh run watch`. There is no manual deploy step and no Netlify.

## Where things live

- `src/data/projects.ts` — **edit this for content changes**: projects, publications, links
- `src/pages/index.astro` — page structure + all global CSS (~1300 lines)
- `src/layouts/BaseLayout.astro` — head, meta, social card
- `public/shots/` — project screenshots

## Contact form

Posts to `/api/contact` on a self-hosted service, **not** Netlify Forms. The form's `action` and the JS `fetch` target must stay in sync — the JS sends JSON, a no-JS submit sends urlencoded and gets a 303 to `/thanks`. Don't reintroduce `data-netlify` attributes.

## Related

- Server operations, deploying other subdomains, rollback, troubleshooting: **`~/src/rhs-server/RUNBOOK.md`**
- Migration design and what went wrong: `docs/superpowers/specs/2026-07-31-netlify-to-hetzner-migration-design.md`
- Sibling site `casestack.ryehowardstone.com` lives in `github.com/rhowardstone/casestack-site`

## Notes

- `docs/` is gitignored except `docs/superpowers/` — private planning artifacts (resume, research map) stay local
- This repo's git `user.email` is the GitHub noreply address; pushing with the Gmail address is rejected by GitHub's email privacy setting

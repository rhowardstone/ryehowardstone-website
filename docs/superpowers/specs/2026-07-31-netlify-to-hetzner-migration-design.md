# Netlify → Hetzner Migration: Design

- **Date:** 2026-07-31
- **Owner:** Rye Howard-Stone
- **Status:** Draft, pending approval

## Goals

1. Move `ryehowardstone.com` and `casestack.ryehowardstone.com` off Netlify onto a self-hosted Hetzner VPS.
2. Provide `lab.ryehowardstone.com` — a password-protected host for a ~50 GB data project with a web app over it, shared with one external collaborator.
3. Preserve push-to-deploy. Editing `src/data/projects.ts` and pushing to `main` must publish, with no manual step.
4. Replace Netlify Forms with a self-hosted contact intake.
5. Make the whole server reproducible from a repo, so it can be rebuilt or handed to a client.

## Non-goals

- Migrating `epstein-data.com` or anything on the `epstein-datasette` box. That server is explicitly out of scope and **must not be rescaled or rebuilt** (see Risks).
- Building the `lab` data application itself. This spec provisions the host, TLS, access control, and storage it will run on.
- Email hosting. The domain has no MX records and none are being added.

## Current state

| Property | Value |
|---|---|
| Site source | `github.com/rhowardstone/ryehowardstone-website`, Astro 5 static |
| CaseStack source | `github.com/rhowardstone/casestack-site`, plain HTML/CSS, no build |
| Hosting | Netlify, auto-deploy from `main` |
| Live commit | `c9ac986` (verified byte-identical to local `dist/`) |
| DNS | Netlify DNS (NS1 nameservers `dns[1-4].p09.nsone.net`) |
| Registrar | GoDaddy |
| MX records | None |
| Contact form | Netlify Forms + `/thanks` fallback |
| Booking | Calendly inline embed (unchanged by this migration) |

**Reference architecture** — the existing `epstein-datasette` box (178.156.220.163, Ubuntu 24.04, Ashburn), which this design deliberately mirrors: nginx, Cloudflare Origin CA certificate, Authenticated Origin Pulls, `ufw` restricting 443 to Cloudflare ranges, `fail2ban`, and small single-purpose services on localhost ports behind nginx.

## Target architecture

```
GitHub: ryehowardstone-website · casestack-site
   │  push to main
   ▼
GitHub Actions — build, rsync over SSH as unprivileged `deploy` user
   │
   ▼
Hetzner CPX22 · Ubuntu 24.04 · ash-dc1 (Ashburn)
   nginx :443 only
   ├── /srv/sites/ryehowardstone.com/current
   ├── /srv/sites/casestack.ryehowardstone.com/current
   ├── /srv/sites/lab.ryehowardstone.com  → app on 127.0.0.1:8020
   └── contact-service (systemd) on 127.0.0.1:8010
   /srv/data  ← 100 GB volume, corpus + analysis output
   │  Origin CA cert + Authenticated Origin Pulls
   ▼
Cloudflare — DNS, proxy, public TLS, edge cache, www→apex redirect,
              Zero Trust Access on lab.* only
   ▼
visitors
```

## Decisions

| Decision | Choice | Rationale |
|---|---|---|
| Server | New CPX22, not reuse of `epstein-datasette` | Keeps a politically sensitive project from sharing an origin IP and a fate with the professional homepage. Separate access control per project. |
| Instance size | CPX22 (2 vCPU / 4 GB), start small | This box is new at post-increase pricing, so there is no grandfathered rate to lose by rescaling up later. Starting bigger is the reversible-in-theory option nobody reverses. |
| Storage | Separate 100 GB volume, not a larger instance | Decouples storage growth from CPU/RAM. ~$5.50/mo versus ~$19/mo to step up an instance tier. Volume survives server rebuild and detaches cleanly for handoff. |
| TLS | Cloudflare Origin CA, 15-year, wildcard | No certbot, no renewal cron, no ACME on port 80. One cert covers apex and every current and future subdomain. |
| Origin key handling | CSR generated on server; only the signed public cert comes back | The private key never leaves the box and is never transmitted. |
| Web server | nginx | Matches the reference box. No new operational model. |
| Deploy | GitHub Actions → rsync → atomic symlink swap | Preserves the Netlify push-to-deploy property. Symlink swap gives instant rollback. |
| Deploy identity | Unprivileged `deploy` user, no sudo | A leaked CI secret can rewrite site content but cannot touch the system. The reference box deploys as root; not repeated here. |
| Contact form | Port existing `contact-service.py` | 319 lines of stdlib Python already solving rate limiting, hashed IPs, honeypot, SQLite, ntfy and SMTP. Better than writing fresh. |
| `lab` auth | Cloudflare Access (Zero Trust) | Email allowlist, no shared secret in a chat log, per-person revocation, rejects unauthenticated traffic at the edge before it reaches the server. |
| Configuration | Reproducible provisioning repo | Enables client handoff, and makes the box rebuildable — which is why no paid backups are needed. |
| Backups | None paid | Sites are reproducible from GitHub; server is reproducible from the provisioning repo. See Risks for the one exception. |

## Components

### 1. Server and storage

- Hetzner **CPX22** (2 vCPU AMD / 4 GB RAM / 80 GB NVMe), Ubuntu 24.04 LTS, location `ash-dc1`, IPv4 + IPv6, existing `id_ed25519` public key installed at creation.
- Hetzner **Volume**, 100 GB, same location, formatted ext4, mounted at `/srv/data` via `/etc/fstab` using the stable `/dev/disk/by-id/` path with the `nofail` option so a detached volume cannot block boot.

### 2. OS baseline and security

- `ufw`: 22 inbound; 443 inbound **from Cloudflare IP ranges only**. Port 80 is never opened — Cloudflare's "Always Use HTTPS" performs the redirect at the edge, so nothing needs to listen on 80.
- **Hetzner Cloud Firewall** mirroring those rules, filtering at the network edge before packets reach the VM. This is an addition over the reference box.
- `fail2ban` on the SSH jail.
- `unattended-upgrades` for security patches.
- SSH: password authentication disabled, key-only.
- Users: an admin user with sudo for interactive work, and a separate unprivileged `deploy` user owning only `/srv/sites`, used exclusively by CI.

### 3. Filesystem layout

```
/srv/sites/<domain>/releases/<git-sha>/   rsync target
/srv/sites/<domain>/current -> releases/<git-sha>
/srv/apps/contact-service/{contact-service.py,contact-service.env,contacts.db}
/srv/data/                                100 GB volume: corpus + analysis output
```

Releases are directories; `current` is a symlink. A deploy is an atomic swap; a rollback is one `ln -sfn` to a prior SHA. The five most recent releases are retained and older ones pruned.

### 4. nginx and TLS

One server block per site, generated from a shared template, plus three shared snippets:

- `cloudflare-origin.conf` — `ssl_certificate`, `ssl_certificate_key`, `ssl_client_certificate`, `ssl_verify_client on`
- `security-headers.conf` — HSTS, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`
- `cloudflare-realip.conf` — `set_real_ip_from` for each Cloudflare range plus `real_ip_header CF-Connecting-IP`

The real-IP snippet is load-bearing, not cosmetic: without it every request appears to originate from Cloudflare, which would make the contact service's per-IP rate limiting throttle all visitors as a single client.

Caching: `/_astro/*` is content-hashed by Astro and gets `immutable, max-age=31536000`. HTML gets a short TTL so deploys appear promptly.

TLS uses a single Cloudflare Origin CA certificate covering `ryehowardstone.com` and `*.ryehowardstone.com`, with Authenticated Origin Pulls enabled and Cloudflare SSL mode set to **Full (strict)**. The origin refuses any connection not originating from Cloudflare even if its IP is discovered.

### 5. DNS and Cloudflare

Zone added to Cloudflare manually (zone creation needs account-level permission; the API token issued to automation is scoped to this single zone).

| Record | Type | Value | Proxied |
|---|---|---|---|
| `@` | A | new server IPv4 | yes |
| `@` | AAAA | new server IPv6 | yes |
| `www` | A | new server IPv4 | yes |
| `casestack` | A | new server IPv4 | yes |
| `lab` | A | new server IPv4 | yes |

`www → apex` becomes a Cloudflare Redirect Rule, replacing the equivalent in `netlify.toml`. Nameservers are changed at **GoDaddy** as the final cutover step.

API token scopes, restricted to this zone: Zone:Read, DNS:Edit, Zone Settings:Edit, Dynamic Redirect:Edit.

### 6. Deploy pipeline

One workflow per repo, triggered on push to `main`:

- **ryehowardstone-website**: checkout → Node 24 → `npm ci` → `npm run build` → rsync `dist/` → swap symlink → prune.
- **casestack-site**: checkout → rsync tracked files → swap symlink → prune. No build step.

Secrets: `SSH_HOST`, `SSH_USER`, `SSH_KNOWN_HOSTS`, and `SSH_DEPLOY_KEY` — a **newly generated ed25519 keypair dedicated to CI**, not the personal key.

### 7. Contact service

`contact-service.py` ported to `/srv/apps/contact-service`, run by systemd bound to `127.0.0.1:8010`, with nginx proxying `POST /api/contact`. Secrets live in `contact-service.env`, mode 0600, owned by root, populated by the operator — the ntfy topic and SMTP credentials are never transmitted to or read by automation.

Defense in depth against spam: the honeypot field, the service's own per-IP rate limit, and an nginx `limit_req` zone.

### 8. `lab.ryehowardstone.com`

nginx server block reverse-proxying the data application on `127.0.0.1:8020`, covered by the existing wildcard certificate. A Cloudflare Access application protects the hostname with an email allowlist containing the owner and the one external collaborator.

Two constraints on serving files through the proxy: Cloudflare's free plan caps request bodies at **100 MB** (relevant only if the app accepts uploads), and Cloudflare's terms discourage using the CDN primarily to serve bulk large files. Occasional document downloads are within normal use; if the workload shifts toward whole-corpus transfer, this needs revisiting rather than quietly leaning on the proxy.

### 9. Provisioning repo

A new repository containing idempotent setup scripts, nginx templates, systemd units, and a README. Everything is parameterized by a config file — domain, subdomains, app ports, contact address. **No hostname is hardcoded.** A documented Let's Encrypt variant of the nginx config is included for deployments that will not sit behind Cloudflare.

## Site code changes

1. `src/pages/index.astro` — remove `data-netlify` and `netlify-honeypot` attributes; keep the honeypot input; point the existing `fetch` at `/api/contact` instead of `/`; and change the form's `action` from `/thanks` to `/api/contact`. The current `action="/thanks"` only worked because Netlify intercepted the POST, so leaving it would silently break the no-JS path.
2. `netlify.toml` — delete once Netlify is decommissioned.
3. `casestack-site/index.html` — replace stale `casestack.netlify.app` Open Graph and Twitter URLs with `casestack.ryehowardstone.com`.
4. `.gitignore` — narrow `docs/` to `docs/*` plus a `!docs/superpowers/` exception so specs are tracked while private planning artifacts stay ignored.

`astro.config.mjs` needs no change; `site` is already the apex domain. `/thanks` is retained as the no-JS fallback, reached by a 303 from the contact service.

## Cutover plan

1. Provision server and volume; run provisioning; deploy both sites.
2. **Verify before touching DNS**: `curl --resolve ryehowardstone.com:443:<new-ip> -k` plus a hosts-file browser pass, exercising both sites and the contact form end to end while Netlify still serves the public.
3. **Export Netlify Forms submissions.** This is the only artifact permanently lost if skipped.
4. Add the zone to Cloudflare, create records, configure SSL mode, redirect rule, and Access.
5. Change nameservers at GoDaddy.
6. Monitor for 48 hours with Netlify still live and serving identical content.
7. Decommission Netlify sites and delete `netlify.toml`.

Nameserver propagation is governed by the TLD's NS TTL, typically up to 48 hours. Both hosts serve identical content throughout, so the dual-serving window is harmless.

## Rollback

| Stage | Rollback |
|---|---|
| Before step 5 | Nothing to undo; Netlify is still authoritative. |
| Steps 5–6 | Point nameservers back to NS1 at GoDaddy. |
| After step 7 | `ln -sfn releases/<previous-sha> current` on the server. |

## Handoff model

Two supported paths for giving a client a system built here:

1. **Transfer the machine.** Client creates a Hetzner project and invites the builder; the server is moved into their project; the builder is removed. No data migration. Caveat: outbound ports 25/465 are blocked on the receiving account until its first invoice is paid, and port-blocking rules follow the new owner. Volume behavior during transfer must be verified rather than assumed.
2. **Rebuild from the provisioning repo.** Client provisions their own server; the repo is run against it with their config; data is rsynced.

## Risks and open questions

| Risk | Mitigation |
|---|---|
| Rescaling `epstein-datasette` would forfeit its grandfathered pre-June-2026 rate (≈€21 → €62/mo) | Documented here; that box is out of scope and must not be resized, rebuilt, or recreated. |
| Netlify Forms history lost at decommission | Export in cutover step 3, before step 7. |
| `contacts.db` is the only non-reproducible state | Submissions are also delivered by ntfy/email on arrival, so the DB is a convenience log rather than a system of record. Revisit if that stops being true. |
| Multiple clients' corpora accumulating on one `lab` box | Not an issue today. Before the second client project: one volume per client, and a dedicated server when material is confidential. |
| Cloudflare becomes a new single dependency | Accepted; replaces the Netlify dependency rather than adding to it. A Let's Encrypt path is documented for Cloudflare-free deployments. |
| Hetzner US traffic allowance is far lower than EU (1–8 TB vs 20–60 TB) | Adequate for current use; monitor if `lab` download volume grows. |

**Open:** whether an attached volume follows a server through an inter-account transfer. To be confirmed with Hetzner before the first client handoff, not before this migration.

## Cost

| Item | ~Monthly |
|---|---|
| CPX22 | $23.00 |
| IPv4 address | $0.60 |
| 100 GB volume | $5.50 |
| **Total** | **~$29** (~$350/yr) |

Prices reflect the 15 June 2026 Hetzner increase and should be confirmed in the console at order time.

## Execution notes (2026-08-03)

Corrections discovered while building. The design above is left as written; this section records where reality differed.

| Assumption | Reality |
|---|---|
| CPX22 in Ashburn, ~$23/mo | **No CPX22 in US.** Hetzner still uses CPX11/21/31 naming there. Built on **cpx11** (2 vCPU / 2 GB / 40 GB) at $20.49. Volume is $0.0767/GB, not ~$0.055. Actual total **$28.76/mo**. |
| Origin cert first, nameservers last | **Impossible.** Cloudflare refuses to sign an origin certificate for a `pending` zone, reporting it as "not part of your account". Nameservers must move first. Made safe by importing the existing Netlify records as DNS-only, so the zone was inert at switchover. Net benefit: with Cloudflare authoritative, the Netlify→Hetzner switch became a record edit propagating in minutes rather than a 48-hour nameserver change. |
| Cloudflare's DNS scan imports everything | **It missed `casestack`.** Only apex and `www` were imported. Added manually before cutover; had it gone unnoticed, CaseStack would have gone dark. |
| `http2 on;` | nginx 1.25+ syntax. Ubuntu 24.04 ships **1.24**, which needs `listen 443 ssl http2;`. |
| `try_files ... /404.html` | Neither site ships a 404 page, so every 404 became a **500** via redirect cycle. Now `=404`. |
| Security headers inherit into locations | **They do not.** nginx discards all inherited `add_header` directives in any block declaring its own, so `Cache-Control` in `location /` silently removed HSTS et al. The snippet is now repeated per-location. |
| Authenticated Origin Pulls closes the origin | **Unresolved — see below.** |

### Open issue: Authenticated Origin Pulls

Enabling `ssl_verify_client on` caused Cloudflare to receive 400s (~30s of downtime before revert), because Cloudflare presents no client certificate. The zone-level AOP setting reads `enabled: true` via the API, and 20 minutes of logging `$ssl_client_verify` on live traffic showed `verify=NONE` throughout.

Confounding evidence: `epstein-data.com` reports AOP **disabled** yet runs `ssl_verify_client on` successfully, and its CA bundle is byte-identical (md5 `935eb8e2…`) to the one installed here. That inversion is unexplained and warrants a Cloudflare support ticket rather than further trial and error against a live site.

**Compensating control implemented:** a catch-all `default_server` returning `444` for any unmatched Host. Without it, nginx falls back to the first server block, which would let anyone point their own Cloudflare zone at this origin IP and serve our content under their hostname. Combined with 443 being restricted to Cloudflare ranges at both the Hetzner cloud firewall and `ufw`, the residual gap AOP would close is narrow. `ssl_verify_client` remains `optional` via `snippets/verify-mode.conf`; flipping to `locked` is one command once AOP is understood.

## Acceptance criteria

1. `https://ryehowardstone.com` and `https://casestack.ryehowardstone.com` serve from Hetzner with a valid public certificate and no mixed-content or console errors.
2. `https://www.ryehowardstone.com` 301s to the apex.
3. A push to `main` in either site repo publishes within a few minutes with no manual step.
4. A contact form submission arrives by the configured channel and is persisted; `/thanks` works with JavaScript disabled.
5. `lab.ryehowardstone.com` is unreachable without passing Cloudflare Access, and reachable by both allowlisted accounts.
6. Direct connection to the server's IP on 443, bypassing Cloudflare, is refused.
7. `/srv/data` is mounted, holds the corpus, and survives a reboot.
8. Running the provisioning repo against a fresh Ubuntu 24.04 host reproduces the full stack.

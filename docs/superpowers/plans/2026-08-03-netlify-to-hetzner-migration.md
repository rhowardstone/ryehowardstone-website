# Netlify → Hetzner Migration Implementation Plan

> **For agentic workers:** Steps use checkbox (`- [ ]`) syntax for tracking. Work top to bottom; tasks marked **[USER]** require the operator and block progress. Tasks marked **[SPEND]** incur charges and require explicit confirmation immediately before running.

**Goal:** Move `ryehowardstone.com` and `casestack.ryehowardstone.com` off Netlify onto a self-hosted Hetzner CPX22, add a password-protected `lab.ryehowardstone.com` for a ~50 GB data project, and leave behind a provisioning repo that can rebuild the box or hand it to a client.

**Architecture:** nginx serving static releases from `/srv/sites/<domain>/current` behind Cloudflare, with a Cloudflare Origin CA certificate and Authenticated Origin Pulls so the origin refuses non-Cloudflare traffic. GitHub Actions builds and rsyncs as an unprivileged `deploy` user. Small services (contact intake, lab app) run as systemd units on localhost ports. The server is built *by* the provisioning repo, not hand-configured and documented afterward.

**Tech Stack:** Ubuntu 24.04, nginx, systemd, `ufw`, `fail2ban`, `hcloud` CLI, Cloudflare API, GitHub Actions, Astro 5, Python 3 stdlib.

**Spec:** `docs/superpowers/specs/2026-07-31-netlify-to-hetzner-migration-design.md`

**Conventions used throughout:**
- `$SERVER_IP` — new server's IPv4, known after Task 4.
- Provisioning repo lives at `~/src/rhs-server` locally, published as `github.com/rhowardstone/rhs-server`.
- All scripts are idempotent: safe to re-run. Every task ends with a verification command and its expected output.

---

## Phase 0 — Repository preparation

### Task 1: Track specs and plans in git

**Files:**
- Modify: `.gitignore:10`

- [ ] **Step 1: Narrow the docs ignore rule**

Git cannot re-include a path whose parent directory is excluded, so `docs/` must become `docs/*` before the negation works.

Replace line 10 (`docs/`) with:

```gitignore
# private planning artifacts (research map + resume with contact details)
docs/*
!docs/superpowers/
```

- [ ] **Step 2: Verify the spec is now tracked and private docs still are not**

```bash
git check-ignore -v docs/superpowers/specs/2026-07-31-netlify-to-hetzner-migration-design.md; echo "exit=$?"
git check-ignore -v docs/Resume.tex
```

Expected: first command prints nothing and `exit=1` (not ignored); second prints a match on `docs/*` (still ignored).

- [ ] **Step 3: Commit**

```bash
git add .gitignore docs/superpowers/
git commit -m "docs: track migration spec and plan, keep private docs ignored"
```

---

### Task 2: Create the provisioning repo skeleton

**Files:**
- Create: `~/src/rhs-server/{README.md,config.env.example,provision.sh,scripts/,nginx/,systemd/}`

- [ ] **Step 1: Scaffold**

```bash
mkdir -p ~/src/rhs-server/{scripts,nginx/snippets,nginx/sites,systemd}
cd ~/src/rhs-server && git init
```

- [ ] **Step 2: Write `config.env.example`**

Every hostname is a variable — this is what makes the repo reusable for a client.

```bash
# Copy to config.env and fill in. config.env is gitignored.
APEX_DOMAIN=ryehowardstone.com
SITE_DOMAINS="ryehowardstone.com casestack.ryehowardstone.com"
LAB_DOMAIN=lab.ryehowardstone.com
LAB_APP_PORT=8020
CONTACT_PORT=8010
ADMIN_USER=rye
DEPLOY_USER=deploy
DATA_MOUNT=/srv/data
```

- [ ] **Step 3: Write `.gitignore`**

```gitignore
config.env
*.key
*.pem
!authenticated_origin_pull_ca.pem
```

- [ ] **Step 4: Write `provision.sh`**

```bash
#!/usr/bin/env bash
# Run all provisioning steps in order. Idempotent.
set -euo pipefail
cd "$(dirname "$0")"
[ -f config.env ] || { echo "config.env missing — copy config.env.example"; exit 1; }
# shellcheck disable=SC1091
source config.env
for s in scripts/[0-9]*.sh; do
  echo "==> $s"
  bash "$s"
done
echo "Provisioning complete."
```

```bash
chmod +x provision.sh
```

- [ ] **Step 5: Verify and commit**

```bash
bash -n provision.sh && echo "syntax OK"
git add -A && git commit -m "chore: provisioning repo skeleton"
```

Expected: `syntax OK`.

---

## Phase 1 — Provision infrastructure

### Task 3: Install and authenticate the hcloud CLI

**Files:** none (local tooling)

- [ ] **Step 1: Install**

```bash
curl -fsSL https://github.com/hetznercloud/cli/releases/latest/download/hcloud-linux-amd64.tar.gz \
  | tar xz -C /tmp hcloud
sudo mv /tmp/hcloud /usr/local/bin/hcloud && hcloud version
```

Expected: a version string.

- [ ] **Step 2: Authenticate [USER provides token]**

```bash
hcloud context create rhs-web
```

Paste the Hetzner Cloud API token when prompted. It is stored in `~/.config/hcloud/cli.toml`, not in shell history.

- [ ] **Step 3: Verify the token reaches an empty project**

```bash
hcloud server list
```

Expected: empty list. **If `epstein-datasette` appears, stop** — the token is scoped to the wrong project and must be reissued in a separate one.

- [ ] **Step 4: Upload the SSH key**

```bash
hcloud ssh-key create --name rye-primary --public-key-from-file ~/.ssh/id_ed25519.pub
hcloud ssh-key list
```

---

### Task 4: Create the server and volume **[SPEND]**

**Files:** none

> Confirm with the operator before running. This begins recurring charges of roughly $29/month.

- [ ] **Step 1: Create the server**

```bash
hcloud server create \
  --name rhs-web \
  --type cpx22 \
  --image ubuntu-24.04 \
  --location ash \
  --ssh-key rye-primary
```

- [ ] **Step 2: Create and attach the volume**

```bash
hcloud volume create --name rhs-data --size 100 --location ash --format ext4
hcloud volume attach --server rhs-web rhs-data
```

Attached without `--automount` deliberately; Task 9 writes the fstab entry with `nofail`.

- [ ] **Step 3: Capture the IP**

```bash
hcloud server ip rhs-web
```

Record as `$SERVER_IP`. Add to `~/.ssh/config`:

```
Host rhs-web
    HostName <SERVER_IP>
    User root
    ServerAliveInterval 10
```

- [ ] **Step 4: Verify SSH and the attached disk**

```bash
ssh rhs-web 'hostname; lsblk | grep -i disk'
```

Expected: hostname `rhs-web`, and a ~100 GB device alongside the ~80 GB system disk.

---

### Task 5: Hetzner Cloud Firewall

**Files:**
- Create: `~/src/rhs-server/scripts/00-cloud-firewall.sh`

- [ ] **Step 1: Write the script**

```bash
#!/usr/bin/env bash
set -euo pipefail
FW=rhs-web-fw
hcloud firewall describe "$FW" >/dev/null 2>&1 || hcloud firewall create --name "$FW"

# SSH from anywhere (key-only auth; fail2ban guards it)
hcloud firewall add-rule "$FW" --direction in --protocol tcp --port 22 \
  --source-ips 0.0.0.0/0 --source-ips ::/0 2>/dev/null || true

# 443 from Cloudflare only
V4=$(curl -fsSL https://www.cloudflare.com/ips-v4)
V6=$(curl -fsSL https://www.cloudflare.com/ips-v6)
ARGS=()
for ip in $V4 $V6; do ARGS+=(--source-ips "$ip"); done
hcloud firewall add-rule "$FW" --direction in --protocol tcp --port 443 "${ARGS[@]}" 2>/dev/null || true

hcloud firewall apply-to-resource "$FW" --type server --server rhs-web 2>/dev/null || true
```

- [ ] **Step 2: Run and verify**

```bash
bash ~/src/rhs-server/scripts/00-cloud-firewall.sh
hcloud firewall describe rhs-web-fw
```

Expected: rules for 22 and 443, applied to `rhs-web`. Port 80 must be absent.

- [ ] **Step 3: Commit**

```bash
cd ~/src/rhs-server && git add -A && git commit -m "feat: cloud firewall, 443 restricted to Cloudflare"
```

---

## Phase 2 — Base server configuration

### Task 6: Users and SSH hardening

**Files:**
- Create: `~/src/rhs-server/scripts/10-users.sh`

- [ ] **Step 1: Write the script**

```bash
#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/../config.env"

id "$ADMIN_USER" &>/dev/null || adduser --disabled-password --gecos "" "$ADMIN_USER"
usermod -aG sudo "$ADMIN_USER"
install -d -m 700 -o "$ADMIN_USER" -g "$ADMIN_USER" "/home/$ADMIN_USER/.ssh"
cp /root/.ssh/authorized_keys "/home/$ADMIN_USER/.ssh/authorized_keys"
chown "$ADMIN_USER:$ADMIN_USER" "/home/$ADMIN_USER/.ssh/authorized_keys"
chmod 600 "/home/$ADMIN_USER/.ssh/authorized_keys"

id "$DEPLOY_USER" &>/dev/null || adduser --disabled-password --gecos "" "$DEPLOY_USER"
install -d -m 700 -o "$DEPLOY_USER" -g "$DEPLOY_USER" "/home/$DEPLOY_USER/.ssh"
touch "/home/$DEPLOY_USER/.ssh/authorized_keys"
chown "$DEPLOY_USER:$DEPLOY_USER" "/home/$DEPLOY_USER/.ssh/authorized_keys"
chmod 600 "/home/$DEPLOY_USER/.ssh/authorized_keys"

cat > /etc/ssh/sshd_config.d/99-hardening.conf <<'EOF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
EOF
sshd -t && systemctl reload ssh
```

`$DEPLOY_USER` gets **no sudo** — a leaked CI key can rewrite site content but not touch the system.

- [ ] **Step 2: Copy repo to server and run**

```bash
rsync -az --exclude .git ~/src/rhs-server/ rhs-web:/opt/rhs-server/
ssh rhs-web 'bash /opt/rhs-server/scripts/10-users.sh'
```

- [ ] **Step 3: Verify — open a second session before trusting this**

```bash
ssh rye@rhs-web 'sudo -n true && echo "admin sudo OK"'
ssh rhs-web 'sshd -T | grep -E "^(passwordauthentication|permitrootlogin)"'
```

Expected: `admin sudo OK`, `passwordauthentication no`, `permitrootlogin prohibit-password`.
**Do not close the existing root session until the admin login is confirmed working.**

---

### Task 7: Host firewall

**Files:**
- Create: `~/src/rhs-server/scripts/20-ufw.sh`

- [ ] **Step 1: Write the script**

```bash
#!/usr/bin/env bash
set -euo pipefail
ufw --force reset
ufw default deny incoming
ufw default allow outgoing
ufw allow 22/tcp
for ip in $(curl -fsSL https://www.cloudflare.com/ips-v4) $(curl -fsSL https://www.cloudflare.com/ips-v6); do
  ufw allow from "$ip" to any port 443 proto tcp
done
ufw --force enable
```

Port 80 is never opened; Cloudflare's "Always Use HTTPS" redirects at the edge.

- [ ] **Step 2: Run and verify**

```bash
ssh rhs-web 'bash /opt/rhs-server/scripts/20-ufw.sh && ufw status | head -20'
```

Expected: status active, 22 allowed, many 443 rules scoped to Cloudflare ranges, no port 80.

---

### Task 8: fail2ban and unattended upgrades

**Files:**
- Create: `~/src/rhs-server/scripts/30-hardening.sh`

- [ ] **Step 1: Write the script**

```bash
#!/usr/bin/env bash
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y fail2ban unattended-upgrades

cat > /etc/fail2ban/jail.d/sshd.local <<'EOF'
[sshd]
enabled = true
maxretry = 5
bantime = 1h
EOF

systemctl enable --now fail2ban
dpkg-reconfigure -f noninteractive unattended-upgrades
```

- [ ] **Step 2: Run and verify**

```bash
ssh rhs-web 'bash /opt/rhs-server/scripts/30-hardening.sh && fail2ban-client status sshd | head -5'
```

Expected: jail `sshd` reported as active.

---

### Task 9: Mount the data volume

**Files:**
- Create: `~/src/rhs-server/scripts/40-volume.sh`

- [ ] **Step 1: Write the script**

```bash
#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/../config.env"

DEV=$(ls /dev/disk/by-id/scsi-0HC_Volume_* | head -1)
[ -n "$DEV" ] || { echo "no Hetzner volume found"; exit 1; }

blkid "$DEV" >/dev/null 2>&1 || mkfs.ext4 -F "$DEV"
mkdir -p "$DATA_MOUNT"
grep -q "$DATA_MOUNT" /etc/fstab || \
  echo "$DEV $DATA_MOUNT ext4 discard,nofail,defaults 0 0" >> /etc/fstab
mount -a
```

`nofail` is deliberate: a detached volume must not prevent the server from booting.

- [ ] **Step 2: Run and verify it survives a reboot**

```bash
ssh rhs-web 'bash /opt/rhs-server/scripts/40-volume.sh && df -h /srv/data'
ssh rhs-web 'reboot' || true
sleep 45
ssh rhs-web 'df -h /srv/data | tail -1'
```

Expected: ~98 GB mounted at `/srv/data`, still mounted after reboot.

- [ ] **Step 3: Commit**

```bash
cd ~/src/rhs-server && git add -A && git commit -m "feat: base server config — users, ufw, fail2ban, volume"
```

---

## Phase 3 — TLS

### Task 10: Generate the CSR **[USER signs]**

**Files:**
- Create: `~/src/rhs-server/scripts/50-csr.sh`

- [ ] **Step 1: Write the script**

```bash
#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/../config.env"
install -d -m 700 /etc/ssl/private
[ -f /etc/ssl/private/origin.key ] || \
  openssl req -new -newkey rsa:2048 -nodes \
    -keyout /etc/ssl/private/origin.key \
    -out /root/origin.csr \
    -subj "/CN=$APEX_DOMAIN"
chmod 600 /etc/ssl/private/origin.key
cat /root/origin.csr
```

The private key is generated on the server and never transmitted.

- [ ] **Step 2: Run and capture the CSR**

```bash
ssh rhs-web 'bash /opt/rhs-server/scripts/50-csr.sh'
```

- [ ] **Step 3: [USER] Sign it in Cloudflare**

Dashboard → **SSL/TLS → Origin Server → Create Certificate** → *"I have my own private key and CSR"* → paste the CSR → set hostnames to `ryehowardstone.com` **and** `*.ryehowardstone.com` → validity 15 years → Create. Copy the returned **Origin Certificate** (public; safe to paste back).

- [ ] **Step 4: Install the signed certificate**

```bash
ssh rhs-web 'cat > /etc/ssl/certs/origin.pem' <<'EOF'
<paste signed certificate here>
EOF
ssh rhs-web 'curl -fsSL https://developers.cloudflare.com/ssl/static/authenticated_origin_pull_ca.pem \
  -o /etc/ssl/certs/cf-origin-pull-ca.pem'
```

- [ ] **Step 5: Verify the certificate matches the key and covers both names**

```bash
ssh rhs-web '
  openssl x509 -in /etc/ssl/certs/origin.pem -noout -text | grep -A1 "Subject Alternative Name"
  diff <(openssl x509 -in /etc/ssl/certs/origin.pem -noout -modulus) \
       <(openssl rsa  -in /etc/ssl/private/origin.key -noout -modulus) && echo "KEY MATCHES CERT"
'
```

Expected: SAN lists `ryehowardstone.com` and `*.ryehowardstone.com`; `KEY MATCHES CERT`.

---

## Phase 4 — nginx

### Task 11: Shared snippets

**Files:**
- Create: `~/src/rhs-server/nginx/snippets/{cloudflare-origin,security-headers,cloudflare-realip}.conf`
- Create: `~/src/rhs-server/scripts/60-nginx-base.sh`

- [ ] **Step 1: `cloudflare-origin.conf`**

```nginx
ssl_certificate     /etc/ssl/certs/origin.pem;
ssl_certificate_key /etc/ssl/private/origin.key;
ssl_client_certificate /etc/ssl/certs/cf-origin-pull-ca.pem;
include /etc/nginx/snippets/verify-mode.conf;
ssl_protocols TLSv1.2 TLSv1.3;
```

**Why `ssl_verify_client` is indirected through a second file:** once it is `on`, the origin rejects every client that cannot present a certificate signed by Cloudflare's origin-pull CA — which includes your own laptop and every testing tool. Combined with `ufw` allowing 443 only from Cloudflare, that makes the server untestable until DNS has already been cut over, which is exactly the wrong order.

So the build runs in **verify mode `optional`** with a temporary firewall allowance for the operator's IP, and a dedicated task (Task 21a) flips it to `on` and removes that allowance once verification passes. The toggle lives in `scripts/65-verify-mode.sh`:

```bash
#!/usr/bin/env bash
# Usage: 65-verify-mode.sh open|locked
set -euo pipefail
MODE="${1:?open or locked}"
MY_IP="${MY_IP:-}"
case "$MODE" in
  open)
    echo "ssl_verify_client optional;" > /etc/nginx/snippets/verify-mode.conf
    [ -n "$MY_IP" ] && ufw allow from "$MY_IP" to any port 443 proto tcp
    ;;
  locked)
    echo "ssl_verify_client on;" > /etc/nginx/snippets/verify-mode.conf
    [ -n "$MY_IP" ] && ufw delete allow from "$MY_IP" to any port 443 proto tcp || true
    ;;
esac
nginx -t && systemctl reload nginx
```

The Hetzner Cloud Firewall from Task 5 needs the same temporary allowance; add your IP to the 443 rule there and remove it in Task 21a.

- [ ] **Step 2: `security-headers.conf`**

```nginx
add_header Strict-Transport-Security "max-age=31536000" always;
add_header X-Content-Type-Options "nosniff" always;
add_header X-Frame-Options "SAMEORIGIN" always;
add_header Referrer-Policy "strict-origin-when-cross-origin" always;
```

- [ ] **Step 3: `cloudflare-realip.conf` — generated, not hand-written**

```bash
#!/usr/bin/env bash
# fragment of 60-nginx-base.sh
{
  for ip in $(curl -fsSL https://www.cloudflare.com/ips-v4) $(curl -fsSL https://www.cloudflare.com/ips-v6); do
    echo "set_real_ip_from $ip;"
  done
  echo "real_ip_header CF-Connecting-IP;"
} > /etc/nginx/snippets/cloudflare-realip.conf
```

Without this, every request appears to come from Cloudflare and per-IP rate limiting throttles all visitors as one client.

- [ ] **Step 4: `60-nginx-base.sh` installs nginx, copies snippets, adds the rate-limit zone**

```bash
#!/usr/bin/env bash
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
apt-get install -y nginx
install -d /etc/nginx/snippets
cp "$(dirname "$0")/../nginx/snippets/"*.conf /etc/nginx/snippets/
# (realip generation from Step 3 goes here)
grep -q "zone=contact" /etc/nginx/nginx.conf || \
  sed -i '/http {/a \    limit_req_zone $binary_remote_addr zone=contact:1m rate=10r/m;' /etc/nginx/nginx.conf
rm -f /etc/nginx/sites-enabled/default
nginx -t && systemctl reload nginx
```

- [ ] **Step 5: Run and verify**

```bash
ssh rhs-web 'bash /opt/rhs-server/scripts/60-nginx-base.sh && nginx -t'
```

Expected: `syntax is ok` / `test is successful`.

---

### Task 12: Site directories and the static-site template

**Files:**
- Create: `~/src/rhs-server/nginx/sites/static-site.conf.tmpl`
- Create: `~/src/rhs-server/scripts/70-sites.sh`

- [ ] **Step 1: Write the template**

```nginx
server {
    listen 443 ssl;
    http2 on;
    server_name __DOMAIN__;
    root /srv/sites/__DOMAIN__/current;
    index index.html;

    include /etc/nginx/snippets/cloudflare-origin.conf;
    include /etc/nginx/snippets/security-headers.conf;
    include /etc/nginx/snippets/cloudflare-realip.conf;

    location /_astro/ {
        add_header Cache-Control "public, max-age=31536000, immutable";
    }
    location / {
        try_files $uri $uri/ $uri.html /404.html;
        add_header Cache-Control "public, max-age=300";
    }
}
```

- [ ] **Step 2: Write `70-sites.sh`**

```bash
#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/../config.env"
TMPL="$(dirname "$0")/../nginx/sites/static-site.conf.tmpl"

for d in $SITE_DOMAINS; do
  install -d -o "$DEPLOY_USER" -g "$DEPLOY_USER" "/srv/sites/$d/releases"
  install -d -o "$DEPLOY_USER" -g "$DEPLOY_USER" "/srv/sites/$d/releases/bootstrap"
  [ -e "/srv/sites/$d/current" ] || ln -s "releases/bootstrap" "/srv/sites/$d/current"
  chown -h "$DEPLOY_USER:$DEPLOY_USER" "/srv/sites/$d/current"
  echo "<h1>$d placeholder</h1>" > "/srv/sites/$d/releases/bootstrap/index.html"
  sed "s/__DOMAIN__/$d/g" "$TMPL" > "/etc/nginx/sites-available/$d"
  ln -sf "/etc/nginx/sites-available/$d" "/etc/nginx/sites-enabled/$d"
done
nginx -t && systemctl reload nginx
```

- [ ] **Step 3: Put the server in verify mode `open`, then confirm both sites answer over TLS**

```bash
MY_IP=$(curl -fsSL https://api.ipify.org)
ssh rhs-web "MY_IP=$MY_IP bash /opt/rhs-server/scripts/65-verify-mode.sh open"
ssh rhs-web 'bash /opt/rhs-server/scripts/70-sites.sh'

for d in ryehowardstone.com casestack.ryehowardstone.com; do
  echo "== $d"
  ssh rhs-web "curl -sk --resolve $d:443:127.0.0.1 https://$d/ | head -1"
done
```

Expected: the placeholder heading for each domain. `-k` is required because the Origin CA certificate is not signed by a publicly trusted root — that is normal and is what Cloudflare validates against, not browsers.

- [ ] **Step 4: Commit**

```bash
cd ~/src/rhs-server && git add -A && git commit -m "feat: nginx base, TLS snippets, static site template"
```

---

## Phase 5 — Deploy pipeline

### Task 13: CI deploy key

**Files:** none committed (key material)

- [ ] **Step 1: Generate a dedicated key — not the personal one**

```bash
ssh-keygen -t ed25519 -f /tmp/rhs-deploy -N "" -C "github-actions-deploy"
```

- [ ] **Step 2: Install the public half for the deploy user**

```bash
ssh rhs-web "cat >> /home/deploy/.ssh/authorized_keys" < /tmp/rhs-deploy.pub
```

- [ ] **Step 3: Verify the deploy user can write sites but not escalate**

```bash
ssh -i /tmp/rhs-deploy deploy@$SERVER_IP 'touch /srv/sites/ryehowardstone.com/.probe && echo "write OK"; sudo -n true 2>&1 | head -1'
```

Expected: `write OK`, followed by a sudo failure. A CI key that can sudo would defeat the isolation.

- [ ] **Step 4: [USER] Add GitHub secrets**

In **both** `ryehowardstone-website` and `casestack-site` → Settings → Secrets and variables → Actions:

| Secret | Value |
|---|---|
| `SSH_DEPLOY_KEY` | contents of `/tmp/rhs-deploy` |
| `SSH_HOST` | `$SERVER_IP` |
| `SSH_USER` | `deploy` |
| `SSH_KNOWN_HOSTS` | output of `ssh-keyscan $SERVER_IP` |

- [ ] **Step 5: Shred the local copy**

```bash
shred -u /tmp/rhs-deploy /tmp/rhs-deploy.pub
```

---

### Task 14: Deploy workflow for the Astro site

**Files:**
- Create: `.github/workflows/deploy.yml` in `ryehowardstone-website`

- [ ] **Step 1: Write the workflow**

```yaml
name: Deploy
on:
  push:
    branches: [main]
  workflow_dispatch:

concurrency:
  group: deploy
  cancel-in-progress: false

jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: '24'
          cache: npm
      - run: npm ci
      - run: npm run build

      - name: Configure SSH
        run: |
          install -d -m 700 ~/.ssh
          echo "${{ secrets.SSH_DEPLOY_KEY }}" > ~/.ssh/id_ed25519
          chmod 600 ~/.ssh/id_ed25519
          echo "${{ secrets.SSH_KNOWN_HOSTS }}" > ~/.ssh/known_hosts

      - name: Upload release
        env:
          DOMAIN: ryehowardstone.com
        run: |
          TARGET="/srv/sites/$DOMAIN/releases/${GITHUB_SHA}"
          ssh ${{ secrets.SSH_USER }}@${{ secrets.SSH_HOST }} "mkdir -p $TARGET"
          rsync -az --delete dist/ \
            ${{ secrets.SSH_USER }}@${{ secrets.SSH_HOST }}:"$TARGET/"

      - name: Activate and prune
        env:
          DOMAIN: ryehowardstone.com
        run: |
          ssh ${{ secrets.SSH_USER }}@${{ secrets.SSH_HOST }} bash -s <<EOF
            set -euo pipefail
            cd /srv/sites/$DOMAIN
            test -f releases/${GITHUB_SHA}/index.html
            ln -sfn releases/${GITHUB_SHA} current.tmp && mv -Tf current.tmp current
            ls -1dt releases/*/ | tail -n +6 | xargs -r rm -rf
          EOF
```

`mv -Tf` makes the symlink swap atomic — no request ever sees a half-updated `current`. The `test -f` guard refuses to activate a release that failed to upload.

- [ ] **Step 2: Push and watch it run**

```bash
git add .github/workflows/deploy.yml
git commit -m "ci: deploy to Hetzner on push to main"
git push
gh run watch
```

Expected: green run.

- [ ] **Step 3: Verify the real site is now served**

```bash
ssh rhs-web 'ls -l /srv/sites/ryehowardstone.com/current; ls /srv/sites/ryehowardstone.com/current/ | head'
```

Expected: symlink points at the commit SHA; `index.html`, `_astro/`, `shots/` present.

---

### Task 15: Deploy workflow for CaseStack, plus OG tag fix

**Files:**
- Create: `.github/workflows/deploy.yml` in `casestack-site`
- Modify: `index.html` in `casestack-site`

- [ ] **Step 1: Fix the stale Netlify URLs**

```bash
cd ~/src/casestack-site  # or wherever it is checked out
sed -i 's#https://casestack\.netlify\.app#https://casestack.ryehowardstone.com#g' index.html
grep -c 'casestack.netlify.app' index.html
```

Expected: `0`.

- [ ] **Step 2: Write the workflow**

Same as Task 14 but with `DOMAIN: casestack.ryehowardstone.com`, no Node/build steps, and rsync sourcing `./` with `--exclude` for `.git` and `.github`.

- [ ] **Step 3: Push and verify**

```bash
git add -A && git commit -m "ci: deploy to Hetzner; fix stale netlify OG urls" && git push
gh run watch
ssh rhs-web 'grep -o "og:url[^>]*" /srv/sites/casestack.ryehowardstone.com/current/index.html'
```

Expected: the OG URL shows `casestack.ryehowardstone.com`.

---

## Phase 6 — Contact form

### Task 16: Port the contact service

**Files:**
- Create: `~/src/rhs-server/systemd/contact-service.service`
- Create: `~/src/rhs-server/scripts/80-contact.sh`

- [ ] **Step 1: Copy the existing implementation**

```bash
mkdir -p ~/src/rhs-server/apps
scp root@178.156.220.163:/opt/datasette-data/contact-service.py ~/src/rhs-server/apps/contact-service.py
```

Copy the code only — **not** the `.env`. The old box's secrets stay on the old box.

- [ ] **Step 2: Adjust for this deployment**

Confirm it honours `CONTACT_PORT`, and that the no-JS path returns `303` to `/thanks`. Add if missing:

```python
self.send_response(303)
self.send_header("Location", "/thanks")
self.end_headers()
```

- [ ] **Step 3: Write the unit**

```ini
[Unit]
Description=Contact Form Intake
After=network.target

[Service]
ExecStart=/usr/bin/python3 /srv/apps/contact-service/contact-service.py
WorkingDirectory=/srv/apps/contact-service
EnvironmentFile=/srv/apps/contact-service/contact-service.env
Restart=always
RestartSec=5
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ReadWritePaths=/srv/apps/contact-service

[Install]
WantedBy=multi-user.target
```

- [ ] **Step 4: Write `80-contact.sh`** — installs the app, writes an `.env` template at mode 0600 if absent, enables the unit.

- [ ] **Step 5: [USER] Fill in secrets**

```bash
ssh rhs-web 'nano /srv/apps/contact-service/contact-service.env'
ssh rhs-web 'chmod 600 /srv/apps/contact-service/contact-service.env && systemctl restart contact-service'
```

- [ ] **Step 6: Verify it is listening on localhost only**

```bash
ssh rhs-web 'systemctl is-active contact-service; ss -tlnp | grep 8010'
```

Expected: `active`, bound to `127.0.0.1:8010` — **not** `0.0.0.0`.

---

### Task 17: Wire nginx to the contact service

**Files:**
- Modify: `~/src/rhs-server/nginx/sites/static-site.conf.tmpl`

- [ ] **Step 1: Add the location block, apex only**

```nginx
    location = /api/contact {
        limit_req zone=contact burst=3 nodelay;
        proxy_pass http://127.0.0.1:8010/;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header Host $host;
    }
```

- [ ] **Step 2: Re-run and verify end to end**

```bash
ssh rhs-web 'bash /opt/rhs-server/scripts/70-sites.sh'
ssh rhs-web 'curl -s -o /dev/null -w "%{http_code}\n" -X POST \
  -d "name=test&email=test@example.com&message=plan+verification&bot-field=" \
  http://127.0.0.1:8010/'
```

Expected: `200` or `303`, and the notification arrives on the configured channel.

---

### Task 18: Update the site's form

**Files:**
- Modify: `src/pages/index.astro:151-176` (form) and `:352-395` (submit script)

- [ ] **Step 1: Change the form element**

Remove `data-netlify="true"` and `netlify-honeypot="bot-field"`; change `action="/thanks"` to `action="/api/contact"`. Keep the `bot-field` input and the `form-name` hidden input.

The `action` change is essential: it only pointed at `/thanks` because Netlify intercepted the POST. Left as-is, the no-JS path would POST to a static page.

- [ ] **Step 2: Change the fetch target**

In the submit handler, replace `fetch("/", {` with `fetch("/api/contact", {`.

- [ ] **Step 3: Verify locally**

```bash
npm run build && grep -c 'data-netlify' dist/index.html
grep -o 'action="[^"]*"' dist/index.html
```

Expected: `0` occurrences of `data-netlify`; action is `/api/contact`.

- [ ] **Step 4: Commit and let CI deploy**

```bash
git add src/pages/index.astro
git commit -m "feat: post contact form to self-hosted intake instead of Netlify"
git push && gh run watch
```

- [ ] **Step 5: Verify with JavaScript disabled**

Load the site through the hosts-file override (Task 21), submit with JS off, and confirm the browser lands on `/thanks`.

---

## Phase 7 — lab subdomain

### Task 19: nginx block and Cloudflare Access

**Files:**
- Create: `~/src/rhs-server/nginx/sites/proxy-app.conf.tmpl`
- Create: `~/src/rhs-server/scripts/90-lab.sh`

- [ ] **Step 1: Write the proxy template** — same TLS/header/realip includes as the static template, but `proxy_pass http://127.0.0.1:__PORT__;` with `proxy_set_header Host $host;` and `X-Forwarded-For`.

- [ ] **Step 2: Serve a placeholder until the real app exists**

A one-line `python3 -m http.server 8020` unit rooted at `/srv/data`, so access control can be verified before the app is written.

- [ ] **Step 3: [USER] Create the Cloudflare Access application**

Zero Trust → Access → Applications → Add → Self-hosted → domain `lab.ryehowardstone.com` → policy *Allow* → include **Emails**: your address and Pat's.

- [ ] **Step 4: Verify — this is the security-critical check**

After DNS is live (Task 23), from a logged-out private window:

```bash
curl -sI https://lab.ryehowardstone.com/ | head -3
```

Expected: a redirect to a Cloudflare Access login, **not** any content from `/srv/data`.

---

## Phase 8 — Cutover

### Task 20: Cloudflare zone and DNS records

**Files:**
- Create: `~/src/rhs-server/scripts/95-dns.sh`

- [ ] **Step 1: [USER] Add the zone**

Cloudflare dashboard → Add a site → `ryehowardstone.com` → Free. Record the two assigned nameservers. **Do not change GoDaddy yet.**

- [ ] **Step 2: Write the DNS script**

```bash
#!/usr/bin/env bash
set -euo pipefail
: "${CF_TOKEN:?export CF_TOKEN first}"
source "$(dirname "$0")/../config.env"
API=https://api.cloudflare.com/client/v4
ZONE=$(curl -s -H "Authorization: Bearer $CF_TOKEN" \
  "$API/zones?name=$APEX_DOMAIN" | jq -r '.result[0].id')

for name in "$APEX_DOMAIN" www casestack lab; do
  curl -s -X POST "$API/zones/$ZONE/dns_records" \
    -H "Authorization: Bearer $CF_TOKEN" -H "Content-Type: application/json" \
    -d "{\"type\":\"A\",\"name\":\"$name\",\"content\":\"$SERVER_IP\",\"proxied\":true}" \
    | jq -r '.success, .errors[]?.message'
  [ -n "${SERVER_IPV6:-}" ] && curl -s -X POST "$API/zones/$ZONE/dns_records" \
    -H "Authorization: Bearer $CF_TOKEN" -H "Content-Type: application/json" \
    -d "{\"type\":\"AAAA\",\"name\":\"$name\",\"content\":\"$SERVER_IPV6\",\"proxied\":true}" \
    | jq -r '.success, .errors[]?.message'
done

curl -s -X PATCH "$API/zones/$ZONE/settings/ssl" \
  -H "Authorization: Bearer $CF_TOKEN" -H "Content-Type: application/json" \
  -d '{"value":"strict"}' | jq -r '.success'
curl -s -X PATCH "$API/zones/$ZONE/settings/always_use_https" \
  -H "Authorization: Bearer $CF_TOKEN" -H "Content-Type: application/json" \
  -d '{"value":"on"}' | jq -r '.success'
```

- [ ] **Step 3: Run and verify**

```bash
export CF_TOKEN=...   # leading space keeps it out of history
SERVER_IP=<ip> bash ~/src/rhs-server/scripts/95-dns.sh
```

Expected: `true` for each record and setting.

- [ ] **Step 4: [USER] Add the www → apex redirect rule**

Rules → Redirect Rules → Create → hostname equals `www.ryehowardstone.com` → dynamic redirect to `https://ryehowardstone.com${http.request.uri.path}`, status 301.

---

### Task 21: Full verification before touching DNS

**Files:** none

- [ ] **Step 1: Override DNS locally**

Add to `/etc/hosts` (and the Windows hosts file for browser testing):

```
<SERVER_IP> ryehowardstone.com casestack.ryehowardstone.com
```

- [ ] **Step 2: Walk the acceptance criteria**

Confirm in a browser: homepage renders with images, fonts, hero canvas, and no console errors; project cards and links intact; CaseStack loads; contact form succeeds and the notification arrives; `/thanks` works with JS disabled.

- [ ] **Step 4: Remove the hosts entries** before proceeding.

Note this testing only works because the server is still in verify mode `open` with your IP allowed through both firewalls. Task 21a closes that window.

---

### Task 21a: Lock the origin down

> Run only after Task 21 passes. This is the step that makes the server unreachable except through Cloudflare — and therefore untestable by hand.

- [ ] **Step 1: Flip to locked mode**

```bash
MY_IP=$(curl -fsSL https://api.ipify.org)
ssh rhs-web "MY_IP=$MY_IP bash /opt/rhs-server/scripts/65-verify-mode.sh locked"
```

- [ ] **Step 2: Remove the operator allowance from the Hetzner Cloud Firewall**

Delete your IP from the 443 rule created in Task 5 so only Cloudflare ranges remain.

- [ ] **Step 3: Verify the origin now refuses direct traffic**

```bash
curl -sv --resolve ryehowardstone.com:443:$SERVER_IP https://ryehowardstone.com/ 2>&1 \
  | grep -iE "alert|handshake|timed out|refused"
```

Expected: a TLS handshake failure or a connection timeout. **A `200` here means the lockdown did not take effect** — do not proceed to the nameserver switch until this fails.

- [ ] **Step 4: Confirm nginx still serves correctly from Cloudflare's perspective**

```bash
ssh rhs-web 'grep -r ssl_verify_client /etc/nginx/snippets/verify-mode.conf; nginx -t'
```

Expected: `ssl_verify_client on;` and a successful config test.

---

### Task 22: Export Netlify Forms submissions

**Files:** none

- [ ] **Step 1: [USER] Download**

Netlify dashboard → the site → Forms → `contact` → export CSV. Save outside the repo (it contains third-party personal data).

- [ ] **Step 2: Verify the file is non-empty and readable.** This is the only artifact permanently lost if the Netlify site is deleted first.

---

### Task 23: Switch nameservers **[USER]**

- [ ] **Step 1: Change at GoDaddy**

Domain Portfolio → `ryehowardstone.com` → Nameservers → Change → "I'll use my own nameservers" → enter the two Cloudflare nameservers.

- [ ] **Step 2: Watch propagation**

```bash
watch -n 60 'dig +short NS ryehowardstone.com; dig +short A ryehowardstone.com'
```

Expected within minutes to 48 hours: nameservers become `*.ns.cloudflare.com`, and the A record returns Cloudflare proxy IPs (`104.x`/`172.x`) rather than Netlify's `18.208.88.157`.

- [ ] **Step 3: Verify publicly once propagated**

```bash
for h in ryehowardstone.com www.ryehowardstone.com casestack.ryehowardstone.com; do
  echo "== $h"; curl -sI "https://$h/" | grep -iE '^(HTTP|server|location)'
done
```

Expected: apex and casestack `200` with `server: cloudflare`; www `301` to the apex.

---

### Task 24: Decommission Netlify

> Do not start until Task 23 has been stable for 48 hours and Task 22 is complete.

- [ ] **Step 1: Remove the Netlify config**

```bash
git rm netlify.toml
git commit -m "chore: remove Netlify config after migration to Hetzner"
git push
```

- [ ] **Step 2: [USER] Delete both Netlify sites** and, if nothing else uses it, close the account.

- [ ] **Step 3: Final acceptance pass** — re-run every check in the spec's Acceptance Criteria section and record the results.

---

### Task 25: Publish the provisioning repo

- [ ] **Step 1: Write the README** — prerequisites, `config.env` reference, run order, the Let's Encrypt variant for non-Cloudflare deployments, and the two client handoff paths (server transfer versus rebuild).

- [ ] **Step 2: Confirm no secrets are tracked**

```bash
cd ~/src/rhs-server
git ls-files | grep -E '\.(key|env)$' || echo "no secrets tracked"
```

Expected: `no secrets tracked`.

- [ ] **Step 3: Push as a private repo**

```bash
gh repo create rhowardstone/rhs-server --private --source=. --push
```

- [ ] **Step 4: Prove reproducibility** — the claim that justifies skipping paid backups.

Create a throwaway CPX22, run `provision.sh` against it with the same config, confirm nginx serves placeholders on all three hostnames, then destroy it.

```bash
hcloud server delete rhs-verify
```

---

## Deferred

Tracked here so they are not silently dropped:

- Confirm with Hetzner whether an attached volume follows a server through an inter-account transfer. Needed before a first client handoff, not before this migration.
- Decide data segregation before a **second** client project lands on `lab` — one volume per client, dedicated server for confidential material.
- Revisit if `lab` download volume grows toward bulk corpus transfer: Cloudflare's terms discourage it and US traffic allowance is 1–8 TB.

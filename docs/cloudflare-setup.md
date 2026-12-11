# Put Cloudflare (free plan) in front of GitHub Pages

Audit item **M1** (website audit of 11 Dec 2026). GitHub Pages cannot send custom response headers, cache rules or TLS
settings, so these need a CDN in front of it. Cloudflare's free plan does all of it. The site and the repository stay
exactly as they are: GitHub Pages keeps building and serving the files, and Cloudflare sits in between.

**What you get**

| Before (GitHub Pages only) | After (Cloudflare in front) |
|---|---|
| `Cache-Control: max-age=600` on every file, so repeat visitors download ~1.1 MB again on the home page | Versioned files (`?v=…`) cached for a year in the browser and at the edge |
| gzip only | Brotli (≈15–20 % smaller JS/CSS) |
| HTTP/2 | HTTP/2 + HTTP/3 (QUIC), faster on mobile networks |
| No HSTS, no `X-Content-Type-Options`, no `X-Frame-Options`/`frame-ancestors`, no `Permissions-Policy` | All of them |
| SSL Labs grade **B** (two weak TLS 1.2 suites) | Grade **A** expected (TLS 1.2 minimum, modern ciphers only) |

Time needed: about 30–45 minutes, plus waiting for the domain's nameservers to switch (usually under 1 hour, at most 24 h).
The site stays online during the switch.

> Before you start, write down where the domain `knockoutboxinggear.com` is registered (the registrar where you pay for
> it) and log in there; you will change its nameservers in step 3. Have a calm moment: do not run new ads during the switch.

---

## 1. Create the Cloudflare account and add the site

1. Go to <https://dash.cloudflare.com/sign-up> and create a free account (use the shop's e-mail).
2. Click **Add a domain** → type `knockoutboxinggear.com` → **Continue**.
3. Choose the **Free** plan → **Continue**.
4. Cloudflare scans the existing DNS records. Check that you see the records below (add any that are missing with
   **Add record**). They are GitHub Pages' official addresses:

   | Type | Name | Content | Proxy status |
   |---|---|---|---|
   | A | `@` | `185.199.108.153` | **Proxied** (orange cloud) |
   | A | `@` | `185.199.109.153` | **Proxied** |
   | A | `@` | `185.199.110.153` | **Proxied** |
   | A | `@` | `185.199.111.153` | **Proxied** |
   | CNAME | `www` | `slahmaid.github.io` | **Proxied** |

   Keep every other record that was found (e-mail **MX** records, **TXT** records for Google/Meta verification…) exactly
   as they are, and leave MX records **DNS only** (grey cloud).
5. Click **Continue**. Cloudflare shows two nameservers (for example `ada.ns.cloudflare.com` and `bob.ns.cloudflare.com`).

## 2. Set SSL to "Full (strict)" BEFORE switching

Do this first, otherwise visitors can get a redirect loop.

1. In the Cloudflare dashboard for the site: **SSL/TLS** → **Overview** → choose **Full (strict)**.
   (GitHub Pages already has a valid certificate, so strict works.)
2. **SSL/TLS** → **Edge Certificates**:
   - **Always Use HTTPS**: On
   - **Minimum TLS Version**: **TLS 1.2**
   - **TLS 1.3**: On
   - **Automatic HTTPS Rewrites**: On
   - **Opportunistic Encryption**: On

## 3. Switch the nameservers at the registrar

1. At the registrar, open the domain's **Nameservers** (or "DNS servers") setting.
2. Replace the current nameservers with the two Cloudflare ones from step 1.5. Save.
3. Back in Cloudflare, click **Check nameservers now**. You get an e-mail when the site is **Active** (usually < 1 h).

GitHub Pages keeps working during the switch. In the repository's **Settings → Pages**, the custom domain stays
`knockoutboxinggear.com` and **Enforce HTTPS** stays ticked. (If GitHub ever shows a DNS warning there after the switch,
it is because it now sees Cloudflare's addresses; the site still works. You can ignore it.)

## 4. Speed: Brotli, HTTP/3, early hints

**Speed** → **Optimization** (the names move around a little in Cloudflare's menus; use the search box if needed):

- **Content Optimization → Brotli**: On (on most new accounts it is always on and not shown).
- **Protocol Optimization → HTTP/3 (with QUIC)**: On
- **Protocol Optimization → 0-RTT Connection Resumption**: On
- **Protocol Optimization → Early Hints**: On
- Leave **Rocket Loader** **Off** (it rewrites scripts and would break the Content-Security-Policy and the Meta pixel).
- Leave **Auto Minify** off / absent: the site is already minified by `_ops/build-min.js`.
- **Email Address Obfuscation** (Scrape Shield): **Off** (it injects a script that the site's CSP blocks).

## 5. Cache rules for the versioned files

The pages link every CSS and JS file with `?v=<hash of the file>` (`_ops/build-min.js` updates these on every build), so
those exact addresses never change content and can be cached "forever". Images and fonts change name when replaced.

**Caching** → **Cache Rules** → **Create rule** (create these three, in this order):

**Rule 1: "Versioned assets, 1 year"**
- *When incoming requests match* → **Custom filter expression** → **Edit expression**, paste:
  ```
  (http.request.uri.query contains "v=") or (http.request.uri.path wildcard "/assets/fonts/*")
  ```
- *Cache eligibility*: **Eligible for cache**
- *Edge TTL*: **Ignore cache-control header and use this TTL** → **1 year**
- *Browser TTL*: **Override origin and use this TTL** → **1 year**
- Save.

**Rule 2: "Images and video, 30 days"**
- Expression:
  ```
  (http.request.uri.path.extension in {"avif" "jpg" "png" "svg" "webm" "mp4" "ico" "webp"})
  ```
- *Eligible for cache*, Edge TTL **30 days**, Browser TTL **7 days**. Save.

**Rule 3: "Pages always fresh"** (HTML, so a new deploy is visible at once)
- Expression:
  ```
  (http.request.uri.path.extension eq "") or (http.request.uri.path.extension eq "html") or (http.request.uri.path eq "/sitemap.xml") or (http.request.uri.path eq "/manifest.webmanifest")
  ```
- *Eligible for cache*, Edge TTL **Use cache-control header if present** (GitHub sends 10 min), Browser TTL
  **Respect origin**. Save.

**Never cache the account and admin pages:** create one more rule *before* the others ("Bypass cache"):
```
(http.request.uri.path in {"/admin" "/admin.html" "/compte" "/compte.html" "/commande" "/commande.html" "/merci" "/merci.html"})
```
→ **Bypass cache**. Drag it to the top of the list.

After each deploy of the site you do **not** need to purge anything: new CSS/JS get a new `?v=`, pages are fresh.
If an image was replaced under the same name, use **Caching → Configuration → Purge Cache → Custom purge** with its URL.

## 6. Security headers

**Rules** → **Transform Rules** → **Modify Response Header** → **Create rule** → name it "Security headers",
*All incoming requests*, then **Set static** each header below:

| Header | Value |
|---|---|
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains` |
| `X-Content-Type-Options` | `nosniff` |
| `X-Frame-Options` | `DENY` |
| `Content-Security-Policy` | `frame-ancestors 'none'` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()` |
| `Cross-Origin-Opener-Policy` | `same-origin` |

Notes:
- The `Content-Security-Policy` header above only adds `frame-ancestors` (which a `<meta>` tag cannot set). The full
  policy stays in each page's `<meta http-equiv="Content-Security-Policy">`; browsers apply both, so nothing else changes.
- `Cross-Origin-Opener-Policy: same-origin` is safe here: WhatsApp/Instagram links already open in a new tab with `rel="noopener"`.
- Start HSTS with `max-age=31536000` only once the site has run on HTTPS through Cloudflare for a few days without
  problems. Do **not** add `preload` unless you are sure every subdomain will always have HTTPS.
- Then **SSL/TLS → Edge Certificates → HTTP Strict Transport Security (HSTS)** can be left off (the header above does it).

## 7. Minimum TLS 1.2 with modern ciphers only

- **SSL/TLS → Edge Certificates → Minimum TLS Version: TLS 1.2** (done in step 2).
- Cloudflare's default cipher list for TLS 1.2 is modern (ECDHE + AES-GCM / ChaCha20). On the free plan you cannot
  edit the list, and that is fine: the two weak suites SSL Labs flagged on GitHub Pages
  (`TLS_RSA_WITH_AES_128_GCM_SHA256` without forward secrecy, `ECDHE_RSA_AES_128_CBC_SHA256`) are GitHub's, and
  visitors no longer reach GitHub directly.
- (Paid plans only: **SSL/TLS → Edge Certificates → Cipher suites → Modern**. Not needed.)

## 8. Check that it works

1. <https://www.ssllabs.com/ssltest/analyze.html?d=knockoutboxinggear.com> → expect **A** (or A+ after HSTS has been
   seen). Tick "Do not show the results on the boards".
2. <https://securityheaders.com/?q=knockoutboxinggear.com> → expect **A**.
3. In Chrome, open the site → DevTools (F12) → **Network** → reload → click `styles.home.min.css?v=…`:
   `cache-control: public, max-age=31536000`, `content-encoding: br`, `cf-cache-status: HIT` on the second load.
   The **Protocol** column (right-click the header row to show it) shows `h3` after a couple of reloads.
4. Place one test order (then set it to **Annulée** in admin) and check that it arrives: Cloudflare must not change
   anything about the order (it goes from the browser straight to Google Apps Script).
5. In Meta **Events Manager → Test events**, open the site: PageView, ViewContent, AddToCart and InitiateCheckout must
   still arrive.

## If something goes wrong

- **Too many redirects**: SSL/TLS mode is not **Full (strict)** (step 2). Fix it there.
- **The site shows an old version after a deploy**: a page is being cached; check Rule 3, then **Purge Everything** once.
- **To undo everything**: at the registrar, put the old nameservers back (or in Cloudflare, set the DNS records to
  **DNS only**, grey cloud). GitHub Pages serves the site directly again.

The repository's `_headers` file lists the same headers for hosts that read it (Netlify, Cloudflare Pages); GitHub Pages
and a Cloudflare proxy in front of it ignore that file, which is why the headers are set in step 6.

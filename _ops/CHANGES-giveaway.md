# Giveaway « Tirage au sort RB10 Intelli-Shock » + removal of « Roue de la chance » (05/12/2026)

## Added
- **Config:** one `GIVEAWAY` block near the top of `script.js` (end `2026-12-31T23:59:00+01:00`, Instagram links, rules page, `drawDate` = TODO).
- **Top bar** on every page: black, closable (hidden 3 days once closed), live countdown, links to the « Tirage au sort » section.
- **« Tirage au sort » section** (3 steps, countdown, CTA, rules link, non-Meta notice) on the homepage (after the marquee) and on `/gants` (ad landing, after the hero).
- **« 1 achat = 1 chance »** note under the order buttons of product pages, in the cart drawer and on `commande`.
- **merci:** an Instagram DM block with the message « J'ai acheté ✅ Commande n° KOBG-… », a « Copier le message » button, and « Envoyer le message sur Instagram » (`https://ig.me/m/knockoutboxing.gear`, which also copies the message). A click fires the Meta Pixel custom event `GiveawayDMClick` (`order_id`). Purchase is unchanged. The block is hidden if the order could not be stored.
- **`reglement-tirage-rb10.html`:** the official rules (organiser, period and time zone, eligibility, how to enter, prize with no value shown, draw and winners with 5 reserves, Meta release, personal data). It is linked from every footer, the legal-page menus and the giveaway elements, and is in `sitemap.xml`.
- Every giveaway element hides by itself after the end date, even on a page left open. The rules page stays online.

## Removed: « Roue de la chance »
- `reglement-jeu.html` was deleted and dropped from `sitemap.xml`. GitHub Pages can't redirect, so the old URL now shows the 404 page.
- Links to it in the legal-page menus were replaced by « Règlement du tirage ». CGV article 9 ter was removed, and the CGV references in `assets/refund.js` now read « 6 à 9 bis ».
- « Roue de la chance » texts were removed from:
  - the refund sheet;
  - the privacy page (« lots »);
  - the account order list;
  - the merci recap and the default discount labels of the product and checkout pages.
- Old leftovers were removed: the `kobg-wheel-v1`/`kobg-roue-v1` cleanup, the `wheel-open` CSS/JS and the CSS of the old rules page.
- **Admin:** the « Roue » tab, its board, gift tags, wheel cards, loading and CSS are gone.
- **Apps Script (`_ops/order-apps-script.gs`, VERSION 2026-12-05.1):**
  - removed the wheel actions (`wheel_spin`, `wheel_claim`, admin `wheel`/`wheel_gift`), the wheel discount at checkout, the gift notes, the status sync, the « Roue » tab setup and `WHEEL_SECRET`;
  - historical « roue » points rows still count in balances and show as « Ajustement par notre équipe ».
- **Dev and tests:** removed `/__wheel` from `dev-server.js`. The wheel tests were replaced by one test that checks the wheel actions are refused (71/71 pass).

## To do (owner)
1. **Redeploy the Apps Script:**
   - paste the new `order-apps-script.gs`, then Save;
   - Deploy › Manage deployments › pencil › New version › Deploy (same URL).
   - This is not urgent: the new site works with the old script. Before redeploying, check the **Roue** tab for gifts still marked « À remettre ».
   - Afterwards, the Roue tab and the `WHEEL_SECRET` / `WHEEL_STATS` script properties can be deleted.
2. **Set the draw date** in `GIVEAWAY.drawDate` (script.js) when decided, then run `NODE_PATH=../kobg-tools/node_modules node _ops/build-min.js`.
3. Upload the whole folder to GitHub (slahmaid/KOBG). `reglement-jeu.html` must be deleted from the repo too.

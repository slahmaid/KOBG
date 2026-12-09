# Giveaway — Tirage RB10 Intelli-Shock

## 2026-12-09 — automatic entry (no Instagram DM)

- **Rule change:** 1 achat = 1 chance is **automatic** on any order placed before the end date. No Instagram DM / copy-paste step.
- **merci / catalog thank-you:** confirmation « Vous êtes inscrit au tirage » + optional « Suivre le tirage sur Instagram ».
- **Pixel:** `GiveawayFollowClick` replaces `GiveawayDMClick` for the optional follow CTA.
- **Ops:** draw winners from **Commandes** with status **Livrée** (no DM matching).
- **Config:** `GIVEAWAY` in `script.js` (removed `dm`; keep `ig`, `end`, `drawDate`, `rules`). Rebuild with `node _ops/build-min.js`.
- **Legal:** `reglement-tirage-rb10.html` article 4 rewritten; update date 09/12/2026.

## Earlier notes

- Config block, countdown bar, homepage + `/gants` sections, chance notes near CTAs.
- Former « Roue de la chance » removed entirely.

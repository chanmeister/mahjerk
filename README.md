# Mahjerk 麻雀

Cantonese (Hong Kong) Mahjong in the browser: play against three bots on an animated table, score any hand, and set your own house rules.

**Play:** https://chanmeister.github.io/mahjerk/ (add it to your home screen to install it; it works offline).

- **Play** — you vs 3 bots, with full animations and sound. Bots have adjustable styles and temperaments.
- **Hand scorer** — build a hand, see its faan, the patterns it scored and who pays what.
- **House rules** — re-value or switch off any pattern, set the minimum and limit, and choose payouts.

## Development
Source is in `src/`; `node build.js` inlines it into a single `index.html`. Tests: `node test/sim.js 300`. See `CLAUDE.md` for the architecture and release steps.

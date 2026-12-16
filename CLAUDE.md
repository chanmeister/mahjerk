# Mahjerk: notes for Claude

Vincent's Cantonese Mahjong game: you vs 3 bots on an animated table, plus a Hand scorer and House rules editor. Installable web app.
This file is the handoff. Read it instead of old chats or handoff docs, and update it at the end of each part.

## Keep chats small
- Don't search past chats or read old handoff docs. Everything needed is here or in the code.
- Grep for what you need and cap output (`| cut -c1-200 | head`). `play.js` (~45 KB) and `app.js`: never read whole.
- Screenshots only when layout matters. Test with Node or Playwright `evaluate` and printed values first.
- Heavy jobs (simulations, big features): run in a subagent or in files, and bring back only a summary.
- Give a token estimate before each task, and flag the chat size as it grows. Offer to update this file at ~80k.

## Where things live
- Repo: github.com/chanmeister/mahjerk, `main`, served by GitHub Pages at https://chanmeister.github.io/mahjerk/ (installable PWA).
- Live artifact (also kept up to date): slug `c603976b-c246-49a0-8233-c6c2f4cc7c82` (https://claude.ai/artifact/RTCEoSV2iYwW549WCXU5b7).
- Source in `src/`; `node build.js` inlines everything into `index.html` (served) and `dist/index.html` (ignored by git).
- Hosting files: `manifest.webmanifest`, `sw.js` (network-first offline cache), `icons/` (red 中 tile on jade). The service worker is only registered on https outside Claude artifacts.

## Release steps (every change)
1. Edit `src/`, run `node build.js`, then `node test/sim.js 300` (must print ALL CHECKS PASSED).
2. Commit and push to `main` (`git -c push.negotiate=true push origin HEAD`; fetch/rebase first if behind). Pages redeploys on its own.
3. Publish `dist/index.html` over the artifact with `publish_files` (`get_artifact` first for the current `base_version`).
4. Adding or removing a served file: update `FILES` and bump `CACHE` in `sw.js`.

## Goals (Vincent)
- A classic Mahjong game, starting with **Cantonese (HK)**. It should later switch between **Singaporean, Malaysian, Japanese (Riichi) and 3-person** styles.
- **Scoring flexible enough for anyone's house rules:** faan values, limit, minimum and payouts are all editable. Special hands such as seven pairs can be turned on or off and re-valued.
- **Play mode:** me vs 3 bots, phone-first. It should be a realistic experience with full animations, not shortcuts.
- **Working preferences:** clean separation of concerns, confirmation dialogs before destructive actions, a token estimate before each task, and a flag when the context grows large.

## Architecture (engine.js exposes the global `MJ`, also works in Node)
The layers are swappable independently:

| Layer | What it does |
|---|---|
| `Tiles` | Tile codes and sets per style (`buildSet(cfg)`), sorting, names |
| `Parser` | Every way to read a hand: standard (4 sets + pair), seven pairs, thirteen orphans |
| Patterns | Per-style list. Each pattern has `{id, name, zh, faan, limit, forms, overrides, perCount, detect(analysis)}` |
| `Scorers.faan` | Validates the hand, scores every reading, picks the best, applies overrides, the cap and the special pay |
| `Payout` | Formula or custom table, then settles who pays what (`settle`) |
| `STYLES` | Registry. Only `cantonese` is `available:true`. The others are stubs with notes: riichi needs its own `hanFu` scorer, 3-person removes 2–8 characters |
| `Rules` | `defaults(styleId)`, `normalize(rules)` (fills in missing keys from older saves), `patternConf` |
| `MJTileArt` (tileart.js) | Separate presentation module: `MJTileArt.svg(code)` returns an inline SVG tile face (viewBox 60×80). The UI's `tileHTML()` wraps it in `<div class="tile …">`. A new tile skin = replace this one file |

- **UI (`app.js`):** talks to the engine only through `MJ.score / MJ.Rules / MJ.Tiles / MJ.Payout`. The UI can be replaced (for example by the game table) without touching the rules.
- **Tile codes:**
  - Suits: `1m..9m` characters 萬, `1p..9p` dots 筒, `1s..9s` bamboo 索.
  - Winds: `E S W N`. Dragons: `C` 中, `F` 發, `P` 白.
  - Flowers: `fl1..fl4` (Chinese-numbered set 一二三四) and `se1..se4` (Western-numbered set 1234). The UI calls all 8 "flowers"; the word "seasons" isn't shown.

### Score call
`MJ.score(ctx, rules)`
- `ctx = { concealed:[14 − 3×melds tiles incl. winning tile], melds:[{type:'chow'|'pung'|'kong', tiles, concealed}], flowers, winTile, winType:'discard'|'self', seatWind, roundWind, discarder, flags:{lastTile, kongReplacement, robbingKong, heavenly, earthly} }`
- Returns `{valid, errors?, best:{form, groups, wait, hits[], faan, isLimit, capped, special?}, meetsMin, payout:{amounts, payments[], total}}`.
- A pung finished by a discard counts as exposed (this matters for four concealed pungs).

### Rules JSON (what gets saved and exported)
```
{ styleId, rulesetName, minFaan, limitFaan, capAtLimit, bonusTiles, sevenPairsAllowQuad,
  patterns: { <id>: { enabled, faan, limit, special } },
  payout: { mode:'fullSpicy'|'halfSpicy'|'linear'|'table', formulaMode, base,
            discarderShare, othersShareOnDiscard, selfDrawShare, dealerMultiplier,
            table: { <faan>: {discarder, other, self} },   // custom table; blank rows use the row above
            special: { <patternId>: {discarder, other, self} },  // ★ special-pay rows
            units:'chips'|'money', currencySymbol } }
```
- Defaults: HK, 3-faan minimum, 13 limit, full-spicy (base 1), discarder pays 1× and each player pays 0.5× on self-draw, flowers on, seven pairs 4 faan (four of a kind allowed).
- Storage keys (localStorage, wrapped in try/catch): `mj.rules`, `mj.saved` (named rule sets), `mj.bench`.

### Cantonese patterns (defaults)
- **How you won:** self-drawn 1, concealed hand 1, last tile / last discard 1, kong replacement 1, robbing kong 1, heavenly / earthly limit.
- **Hand shape:** all chows 1, all pungs 3, seven pairs 4, four concealed pungs 8, four kongs limit.
- **Suits and terminals:** mixed one suit 3, pure one suit 7, all honours 10, mixed terminals 1, all terminals 10, nine gates limit, thirteen orphans limit.
- **Dragons and winds:** dragon pung 1 each, seat wind 1, round wind 1, small three dragons 5, great three dragons 8, small four winds 6, great four winds limit.
- **Flowers:** no flowers 1, own flower 1 each (seat number from either set), full set of 4 = 2, all eight flowers limit.
- **Overrides:** a stronger pattern removes the weaker one it contains (for example, great dragons removes dragon pungs and small dragons).
- **Special pay:** a pattern with `special:true` skips faan and the limit. It shows as limit+1 and pays its own ★ row; other patterns in that hand are struck through.

## Vincent's house rules / decisions so far
- 8 flowers in two numbered sets (一二三四 and 1 2 3 4); no "seasons" wording.
- **His table:** a 9-faan limit, with **thirteen orphans as a special payout ("10 faan")**. No other hand can reach 10. (The app's built-in defaults are still HK 13-limit; his settings live in his saved rules on his device.)
- Payouts can be in chips or money (for example HK$); money boxes show the symbol and cents.
- Asked what "dealer pays/receives ×" means. It's a multiplier on payments to or from East. Dealer streaks aren't tracked yet; that belongs with the game table.

## UI notes / fixes already made
- Tabs: **Play** (default) · Hand scorer · House rules · Engine check (runs 25 self-tests and lists the styles roadmap).
- Pattern rows show their effective value ("3 faan", "Limit · 13 faan", "★ Special pay"), with toggles below for limit and special payout.
- Payouts: Formula tab, or Custom table tab where each faan row has three editable boxes. "Refill table" asks before overwriting.
- Redraws keep focus (`keepFocus`), so Tab moves through the table correctly.
- Payout table boxes: the grey placeholder (the amount a blank box falls back to) is hidden while a box is focused, and faint italic otherwise. Before this, clearing a box showed a placeholder equal to the deleted value, so deletes looked like they hadn't happened.
- The page forces `color-scheme: light`, so input boxes stay readable under a Windows dark theme. A proper dark mode is planned for the game table.
- Confirmation modals for reset, load, delete, overwrite, clear hand and refill table (in-page, because `confirm()` is blocked in artifacts).

### Tile art (added 13 Dec)
- **Characters:** Chinese numeral 一 二 三 四 伍 六 七 八 九 over a red 萬, in a Traditional Chinese font stack (BiauKai, Kaiti TC, DFKai-SB, Noto Serif TC, PMingLiU, Microsoft JhengHei…) with `lang="zh-Hant"`, so 萬 never renders as a Japanese/simplified glyph.
- **Dots:** standard layouts and colours; 1 dot is the large decorated medallion, 7 is the slanted green three over four red, 9 is blue/red/green rows.
- **Bamboo:** jointed sticks; 1 bamboo is the bird, 7 has the red top stick, 8 is green on top and blue below: straight outer sticks, and steep inner sticks that reach the outer ones at mid-height (peak on top, V below, a diamond together; matches Vincent's reference), 9 has a red middle column.
- **Flowers:** small art per tile (一 plum, 二 orchid, 三 chrysanthemum, 四 bamboo; 1 cherry blossom, 2 lotus, 3 autumn flower, 4 snowy plum), with the number small in the top-left corner (red for 一二三四, blue for 1234).
- **Centring:** `.tile` has bottom padding equal to the 3px edge, so art is centred on the flat face, not the whole block.
- The game table should reuse `MJTileArt.svg()`; it still needs a tile **back** design (for the wall and bots' hands) and face-down/sideways variants.

## Phase 2a: game.js and bots.js (added 14 Dec)
Both load after `engine.js` and work in Node (`require`) or the browser (globals `MJGame`, `MJBots`). Neither touches the DOM.

### Seats and turn order
- Players are fixed seats `0..3` counterclockwise: **0 = you (bottom), 1 = right, 2 = top, 3 = left.** Play moves 0 → 1 → 2 → 3. Chow only from the seat before you.
- `seatWinds[i] = WINDS[(i − dealer + 4) % 4]`; the dealer is East. Payments from `MJ.score` (by wind) are mapped back to seats.

### API
- `new MJGame.Match({ rules, seats, names, seed, firstDealer, startScore, opts })`
  - `seats`: 4 entries; a bot policy from `MJBots.create(...)` or `null` for a human.
  - `opts` (game options, kept apart from scoring rules): `multipleWin: 'headBump'|'all'`, `reserve` (tiles left = draw, default 0), `dealerStaysOnDraw` (true), `length: 'east'|'full'|<number of hands>`, `earthlyOnFirstDiscard` (true).
  - `match.nextHand()` → a `Hand`; when `hand.result` is set call `match.finishHand()` (applies scores, dealer rotation, streak, round wind). Fields: `scores[4]`, `dealer`, `streak`, `roundWind`, `handNo`, `history[]`, `over`.
- `Hand`
  - `hand.step()` does **one atomic action** and returns `{}` / `{ waiting: options }` (a human must act) / `{ ended: true }`. `hand.run()` steps until waiting or ended (for headless use).
  - `hand.act(seat, action)` answers a pending decision.
    - Turn (`options.kind === 'turn'`): `{ type: 'discard', tile }`, `{ type: 'kong', tile }` (from `options.kongs`, concealed or add-to-pung), `{ type: 'win' }` (if `options.win`).
    - Claim (`kind: 'claim'`) or rob-the-kong (`kind: 'rob'`, win only): `{ type: 'pass'|'win'|'pung'|'kong' }` or `{ type: 'chow', tiles }` (one of `options.chows`).
    - Options carry `win` = the full `MJ.score` result (only when the hand is valid and meets the minimum), so the UI can preview faan.
  - `hand.view(seat)` = what that seat may see: own `hand`, `lastDraw`, `melds`, `flowers`, `others[]` (handCount, melds, flowers, discards), `allDiscards`, `wallLeft`, `wallTotal`, `turn`, `phase`, `lastDiscard`, winds, dealer.
  - `hand.events[]` (each has `id`): `handStart {dealer, streak, roundWind, seatWinds, dice[3], breakSide, breakStack, wallSize}`, `deal {p, tiles, seqs}`, `flower {p, tile}`, `draw {p, tile, seq, from:'front'|'back', reason:'turn'|'kong'|'flower'}`, `discard {p, tile, tsumogiri}`, `claim {p, type, tile, from, meld}`, `kongAttempt {p, tile}` (add-to-pung, others may rob), `kong {p, kind:'concealed'|'add', tile}`, `win {p, tile, winType, from, robbing, faan, special, hand}`, `drawGame`, `handEnd {result}`.
  - `hand.result`: `{ type:'win'|'draw', winners:[{p, tile, winType, from, faan, special, hits, result, payments, hand, melds, flowers}], deltas[4], hands[4] }`.
- **Wall geometry for animation:** `hand.wall.position(seq)` → `{ side, stack, level, seq }`. Side `s` is the wall in front of seat `s`; stacks `0..17` left→right as that player sees them; `level` 1 = top, 0 = bottom. Break: dice total counts sides counterclockwise from the dealer's, then stacks in from the right end. Front draws go clockwise from the break; replacement (back) draws take the last stack, top first. `hand.wall.isTaken(seq)` tells the UI which slots are gone.
- Bots: `MJBots.create({ name, style: 'balanced'|'speed'|'bigHands', temperament: 'aggressive'|'normal'|'conservative', seed })` → `{ turn(view, opts), claim(view, opts), hint(view, opts) }`. `hint` gives the human a suggested move. Bots see only `hand.view(seat)`; they never read the wall or other hands.

### How the bots think
- Shanten (tiles from ready) for 4 sets + pair, seven pairs and thirteen orphans, memoised per suit; useful-tile counts using visible tiles.
- Plans (any / one suit ×3 / all pungs / seven pairs / orphans) with faan estimated from the **active house rules**, so they aim for hands that reach the minimum. Once ready, they score every wait for real through `MJ.score`.
- Claims compare the hand value before and after the call (temperament sets the bar). Kongs when they don't slow the hand.
- Defence: danger per tile against opponents with 2+ melds or as the wall runs down; conservative bots fold earlier.

### Test results (headless, `node test/sim.js 400`)
- Invariants checked every hand: tile conservation (144), no flowers left in hand, zero-sum payments, every win valid and meeting the minimum, winner holds 14 tiles, no hand gets stuck. Matches mix house rules, head-bump vs all-win, and a human seat played through `act()`.
- Typical results: about 23% drawn hands, 54% of wins self-drawn, wins spread 3–9 faan, ~0.5 ms per step (worst ~50 ms), robbing the kong and kong-replacement wins both occur.
- `node test/styles.js`: conservative bots deal in about 7% of hands vs 12.6% for aggressive ones. Big-hands bots don't yet land clearly more big hands; that's a tuning knob (`STYLE` in bots.js).
- Not done yet (could go later): instant win on all eight flowers, kong payments, 包 (responsibility) payments, a dealer-streak multiplier.

## Phase 2b: play.js (added 14 Dec)
The Play tab: you (seat 0) vs 3 bots on an animated table. It talks to the game only through `MJGame`/`MJBots` (`nextHand`, `step`, `act`, `view(0)`, `events`, `wall.position`, `finishHand`) and to tiles only through `MJTileArt` and `MJApp.tileHTML`.

### Hooks added outside play.js
- `tileart.js`: `MJTileArt.back()` draws the tile back (jade green, gold border, lattice and medallion). `MJTileArt.BACK` holds its colours. Used for the wall, face-down tiles and the thin "standing tile" edge of bots' hands.
- `app.js`:
  - Exposes `window.MJApp = { tileHTML, confirmBox, toast, esc, fmtAmount(n, rules), hitsTableHTML(best, rules), getRules(), tab }`.
  - The scoring-lines table (★ special and struck-through rows) is now one shared helper, used by both the Hand scorer and the hand-end screen.
  - Sets `body[data-tab]` and fires a `mj:tab` event when the tab changes. Play is now the default tab.
- Template: a Play button first, `<section data-view="play">` with `#pbar`, `#ptable` and `#pact`, and the PLAY script after APP.
- `game.js` and `bots.js` are unchanged (no bugs found).

### How it works (layers inside play.js)
- **Model:** every physical tile is a wall `seq`, which is unique per hand. `apply(event)` moves seqs between the wall, a hand, the drawn slot, a river, melds, flowers and the added-kong slot.
  - In a meld, the claimed tile lies sideways: left, middle or right end, by who it came from.
  - A browser test replayed 297 hands, including robbed kongs. It compared the model with the game's own state at every human decision and at every hand end, with no mismatches.
- **Layout:** `computeGeo()` works from the table size, and both portrait phones and wide desktops work.
  - Seat frames (the player's right / outward) place each hand, meld row and flower row.
  - The wall is a pinwheel ring of 4 × 18 stacks, two levels high (top level lifted), placed with `hand.wall.position(seq)`.
  - Rivers grow outward from a centre box. The box shows a wind compass, the round wind, tiles left and the hand number.
  - Chips in the corners show each name, seat wind, dealer (red wind) and score.
- **Sprites:** one absolutely positioned element per tile. A move is a CSS transition of `transform` and size; a face change is a scaleX flip. Faces are `up`, `back` (lying face down) and `stand` (bots' hands).
- **Driver:** `pump()` animates new `hand.events` one at a time, then calls `hand.step()`. It stops when `hand.pending.seat === 0` (and shows the prompt) or when the hand ends. Bots pause 420–900 ms to "think" before discards and kongs.
- **Animated events:**
  - Start: the wall slides in, 3 dice roll, and the break opens (the dead-wall end is pushed apart, with a glow). Tiles deal in 4-tile batches, and your hand sorts after the deal.
  - Play: flowers flip out and get a replacement from the back of the wall. Draws and discards fly to place.
  - Calls: big callouts (上 Chow / 碰 Pung / 槓 Kong / 食糊 Win / 自摸 / 搶槓), plus added and concealed kongs (two ends face down).
  - End: on a win the tile flies to the winner and their hand lies down face up. A drawn hand shows 流局.
- **Speed:** Normal or Fast (×0.42). prefers-reduced-motion halves the durations instead of removing them. Animations pause while another tab is open.
- **Your decisions:**
  - Tap a tile to pick it (it lifts), then tap it again or press Discard. The drawn tile sits apart.
  - On your turn: 自摸 Win · N faan (or ★ Special) and one Kong button per option.
  - On a discard: Win, Kong, Pung, one Chow button per run (with mini tiles), and Pass. Robbing a kong offers Win or Pass.
  - 💡 Hint asks a hidden balanced bot's `hint()`. It highlights (and selects) the tile, or pulses the suggested button.
- **Hand end:**
  - A win shows the winner's melds, concealed tiles (the winning tile in gold) and flowers, then the shared scoring-lines table, who pays whom, and this-hand and total scores.
  - A drawn hand shows everyone's tiles.
  - Buttons: View table, and Next hand or Final standings.
  - Final standings show medals, hands won, scores, a hand-by-hand list and New match. The Scores button in the top bar shows the standings at any time.
- **Options (⚙):**
  - Your name, and for each bot a name, play style (Balanced / Quick wins / Big hands) and temperament (Bold / Normal / Careful).
  - Match length (East round / Full game / set number of hands), several winners on one discard (head bump / all win), and whether the dealer keeps the deal after a drawn hand.
  - Animation speed, and table colours (match device / light / dark).
  - Names, speed and colours apply straight away. The rest applies from the next new match, because changing bots mid-match would break the replay.
  - In-page confirmations come up for New match and Quit match while a match is running, and for Reset options.

### Storage: `mj.play`
- The key holds `{ settings, match }`. `settings` = the options above.
- `match` = `{ v:1, seed, rules, names, bots[3], opts:{length, multipleWin, dealerStaysOnDraw}, actions[], handsStarted }`. `rules` is a snapshot of the house rules when the match started.
- **Persistence works by replay.** On load, the Match is rebuilt from the seed and bots, your recorded actions are replayed, and hands are finished up to `handsStarted`. The current hand is then laid out instantly from its events.
  - Checked: reloading mid-hand gives the same event count and state.
  - A full 23-hand game replays in about 1.5 s, with a "Restoring…" note meanwhile.
  - If replay fails (for example after a later change to game or bot logic), the save is cleared and a toast says so.
- Changing house rules mid-match doesn't affect that match (rules snapshot). New matches use the current House rules tab.

### Known gaps
- With "all win", when several players win on one discard, only the first winner gets the tile on the table. The result screen is correct.
- Rivers on a 390 px phone are about 18–23 px wide; the table's width is the limit. Tap a river or the centre box for the big Discards view.
- No undo, and no layout made specially for phones held sideways. (Sound was added later: see sfx.js.)
- Saves depend on `game.js` and `bots.js` staying deterministic. If their logic changes, old saves are cleared.
- The concealed-kong and robbing-the-kong animations were checked by the model test, not by eye.

## Sound effects: sfx.js (added 14 Dec)
- Separate module, global `MJSfx`; every sound is synthesised with Web Audio (no audio files). A new sound pack = replace this one file.
- API: `MJSfx.play(name, delayMs)`, `setVolume(0..1)`, `setMuted(bool)`, `unlock()`. Audio starts on the first tap/click/key, as browsers require.
- Sounds: `shuffle`, `deal`, `draw`, `select`, `discard`, `slam` (claimed tile landing), `dice`, `turn` (your turn chime), `prompt` (you can claim), `button`, `chow`, `pung`, `kong` (block + small gong), `flower`, `win` / `self` / `rob` (gong + chime run), `drawGame`, `youWin`, `youLose`.
- play.js only names sounds: `sfx(name)` in the event animations, the callouts (`CALL_SFX` map), your-turn and claim prompts, tile selection and hand end (you won or paid).
- Settings in `mj.play`: `sound` (on/off) and `volume` (0–100), in Options; a 🔊/🔇 button in the Play bar toggles mute.
- Build order is now engine, tests, tile art, sfx, game, bots, app, play (`/*SFX*/` placeholder).
- Tested in Chromium: a full hand fires every expected sound, no console errors, mute works.

## Part 4 (17 Dec): backup and phone layout
### Backup / transfer: backup.js
- Separate module, global `MJBackup`, built last (`/*BACKUP*/` placeholder after PLAY). Core: `collect()`, `parse(text)`, `write(data, parts)`; UI: `open()`.
- File format: `{ app:'mahjerk', v:1, exported, data:{ rules, saved, settings, match, bench } }` (`settings`/`match` come from `mj.play`). `parse` also accepts a bare house-rules export.
- Opened from **House rules → Backup / transfer…** and **Play → Options → Backup / transfer…**. Export: Download file or Copy text. Import: Choose file or Paste text, then tick parts. Saved rule sets merge (same names replaced); the rest replace. A confirmation lists what will be replaced, then the page reloads.
- Download file: inside the Claude artifact it uses the `downloads` capability (declared on the artifact; `claude.use('downloads')`), elsewhere a blob link. Copy text is the fallback.
- `window.__mjFrozen` (set just before the reload) stops `app.js` `Store.set` and play.js `saveStore` re-saving old state.
- Tested in Chromium: rules + saved sets and a match in progress (with moves) move to a fresh profile and resume with no replay error; bad input shows a toast.
### Phone layout (play.js computeGeo)
- Rivers are planned for `cap = max(18, longest river rounded up to 3)`. When a river outgrows `G.cap`, `placements()` recomputes the geometry and the rivers tighten (e.g. a 4th row), so they never run over the wall.
- Wider layout search (row lengths 5–12 top/bottom, 5–14 sides). Narrow tables (<420 px ring) use a thinner wall (depth ×1.46, smaller lift).
- **Discards view:** tapping a river tile (`.spr.river`) or the centre box opens a big list of each player's discards in order, latest outlined (`showRivers()`).
- Checked at 390×844 and 1280×760: 0 river/wall overlaps, including a hand with 21+ discards.
- Still open: portrait phones leave a band of empty space above your hand, because the wall ring is limited by width. Using it would need gaps in the side walls or a different layout.

## Next steps (suggested)
0. Vincent must switch on GitHub Pages (Settings → Pages → Deploy from a branch, `main`, `/ (root)`); the proxy blocks Claude from doing it.
1. **Play a few hands on a phone** and tune speed, plus the empty band in portrait (see Part 4).
2. Optional: a "1 chip = $X" display, a dealer-streak multiplier, kong payments / 包 responsibility, instant win on all eight flowers, and bigger rivers on phones (for example a thinner wall).
3. Later styles: Singapore/Malaysia (animal tiles, tai), Riichi (han/fu scorer, dora, riichi, furiten), 3-person (2–8 characters removed, 3-player payouts).

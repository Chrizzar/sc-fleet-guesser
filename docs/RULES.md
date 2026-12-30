# Game Rules & Comparison Specification (PROJ-001d)

Version 1.1 — 2026-12-26. Status: implemented in v0.2; thresholds are tunable constants.
v1.1 changes (user-directed): SP no longer has a ship pick; added stardle-style stats/share results screen.

## 1. Game modes

| Mode | Flow |
|---|---|
| **Single-Player** | Menu → content filter → **the system picks one random hidden target from the pool** (the player does NOT pick a ship) → guess until found → stats/share results → replay with new target. No room code. |
| **Multiplayer** (PROJ-002, planned) | Host creates room (room code) → 2–8 players join → **only here** each player picks their ship → each player's pick becomes another player's secret target (assigned so nobody gets their own pick) → fewest total guesses wins; tie broken by submission time. **Spec requirements (peer review 2026-12-26):** (a) assignment must be a **derangement** over picks (an n-cycle or shuffle-and-reject; always exists for n≥2); (b) **duplicate picks forbidden** at pick time — a shared pick would make the target trivially known; (c) picks are **secret** to other players; (d) the server enforces that all picks/targets come from the host's filtered pool; (e) unequal target difficulty is inherent — time tie-break is the agreed mitigation. |

## 2. Content filter (pre-game)

Checkboxes, chosen by the player (SP) or host (MP):

- ☑ **Ships**
- ☑ **Ground Vehicles**
- ☑ **Include Unreleased** (modifier)

Rules:
- At least one of Ships / Ground Vehicles must be checked.
- "Include Unreleased" only applies when at least one type is checked.
- Pool = selected types; if "Include Unreleased" is off, entries with `unreleased: true` are removed.
- Valid combinations: ships-only, vehicles-only, both — each with or without unreleased.

## 3. Guess input

- A guess is any entry in the current pool (stardle-style: no elimination list).
- Entered via search/autocomplete over the pool; duplicates of already-guessed ships are flagged.

## 4. Column feedback

Each guess row shows the guessed entry's own stats, coloured per column by comparison with the target:

| Column | Kind | Green | Orange ("close") | Red |
|---|---|---|---|---|
| **Ship** | identity | name equals target → win | — | any other name |
| **Manufacturer** | category | same manufacturer | — | different |
| **Role(s)** | category | roles intersect (any shared role) | — | no shared role |
| **Length** | number | equal | within ±15% | outside band |
| **Cost (USD)** | number | equal | within ±20% | outside band |
| **Cargo (SCU)** | number | equal | within ±25% | outside band |
| **Crew** | number | equal | within ±1 | outside band |
| **Release Year** | number/text | equal (both same year, or both "Unreleased") | ±1 year (both released) | otherwise |

- **Arrows (background of cell):** for numeric columns, ↑ when the target value is **higher** than the guess, ↓ when **lower**. Shown on red and orange cells (green needs none). Not comparable (e.g. "Unreleased" vs a year, or null values) → no arrow.
- **Unreleased rule:** unreleased entries display "Unreleased" in the Release Year column. Unreleased vs released-year guesses never produce orange; they are red without an arrow. Guessing an unreleased entry as the ship name can still win if it is the target.
- **Null handling:** null length/cost/cargo/crew (and missing year) → **neutral** state: cell shown as "—" with the default panel colour, no arrow; share grid shows a grey square. (Peer-review fix 2026-12-26: was incorrectly red.)
- **Band interpretation:** relative bands (length ±15%, cost ±20%, cargo ±25%) are relative to the **target** value; absolute bands: crew ±1, year ±1. A target of 0 can therefore never be "orange" by proportion.

## 5. Scoring

- Score = number of guesses used to find the target.
- SP: stats/share results screen (§8); "Play Again" draws a new random target from the same pool.
- MP (planned): lowest total guess count across players wins.

## 6. Results / stats screen (stardle-style, v0.2)

After solving:

- Header: target ship name + "You solved this STARDLE in N guesses!" (localized).
- Stat boxes: **Total Played**, **Average Score** (avg guesses), **Guesses** (this game), **Unique Guesses** (all-time unique ships guessed). Persisted per browser in `localStorage` (`scsg-stats`); no accounts, no server storage.
- Share card: headline ("I found the X in N attempts!"), a coloured grid (one square per guess row × feedback column: green/orange/red), the game URL, and **Copy** (clipboard text with emoji grid 🟩🟧🟥) / **Post** (X/Twitter intent) buttons.
- "Play Again — Guess Star Citizen ships without limit." card + "Change settings".

## 7. Presentation

- Ship cell: ship image as background, ship name in foreground.
- Manufacturer cell: logo image; text badge fallback when no logo file exists.
- Role cell: coloured chip (role text) — colour derived deterministically from the role string.
- Numeric cells: value + background arrow (see §4).
- Languages: English (default) and Danish via dropdown; ship names, manufacturer names, and roles are never translated (DEC-007).

## 8. Data

- `data/vehicles.json`, generated by `npm run fetch-data` from api.star-citizen.wiki (credit + non-commercial fan use; see DEC-008).
- Fields: `id, name, type(ship|vehicle), manufacturer, manufacturerCode, roles[], lengthM, costUSD, cargoSCU, crewMin, crewMax, unreleased, releaseYear, image, logo`.
- Powersuits excluded (DEC-009).
- Known gaps at v0.1: 18 released entries without a derived release year, 42 without images, 54 without cost — rendered as "—"/placeholder, tracked for follow-up.
## 9. Hints (optional, easier mode)

Pre-game checkbox "Hints (easier)". When on, a bulb button sits beside the Guess button; it lights on hover/click and reveals one short clue to its right. Up to 3 clues per game, shuffled, deliberately weak: ship/vehicle type, manufacturer initial, length band, role category, release era. Never reveals the name or exact numbers.

## 10. Pledge availability & results header

Ships without a pledge price show "Pledge Not Available" over "0" in the Value column (feedback stays neutral). The results header shows the manufacturer above the model name, both centred. A confetti celebration (canvas overlay + synthesized WebAudio pop, no external assets) plays on the winning screen.

## 11. Special editions and aUEC values (WR-004)

Default pool contains only standard editions (pledgeable or buyable for aUEC). The optional "Special editions (harder)" checkbox adds Wikelo, Teach's Ship Shop and event builds. Ships without a pledge price show their in-game aUEC price in parentheses, e.g. "(33,339,600 aUEC)"; feedback compares on that number. Brand name is StarGuess.

## 12. Roles & concept coverage (WR-005)

Roles are the unique union of the API career and role tokens (e.g. UTV "Transporter / Passenger"); all tokens are displayed. 25 concept/unreleased vehicles (Arrastra, Hull D/E, Merchantman, Odin, Orion, etc.) come from starcitizen.tools upcoming-vehicle infoboxes (retrieved 2026-12-26); they are unreleased=true with no pledge image until CIG/wiki publishes art.

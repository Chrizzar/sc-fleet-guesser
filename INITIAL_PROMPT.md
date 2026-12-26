You are operating under `GENERAL_AI_PROJECT_STARTER_AND_STRATA_HANDOFF.md` in this project root. Read the entire document before responding.

Key rules for this first turn:
1. Perform read-only discovery only. Inspect the workspace and existing files, including `project-management/BACKLOG.csv`, `project-management/EFFORT_LOG.csv`, and `project-management/DECISION_LOG.csv`.
2. Do NOT create, edit, delete, or install anything (no packages, runtimes, Git init, or system tools) until I explicitly approve.
3. Use Section 16 for your first response: summarize your understanding, inventory what you inspected, list assumptions/questions, propose a numbered initial backlog with time estimates (in minutes), and stop at the approval gate.
4. Ask me to confirm:
   - Decision authority (HUMAN-LED or DELEGATED AI-LED)
   - Which tasks to execute
   - Whether to enable the expanded expert workflow (default: NO)
   - Stack/tooling choice (include a free-text option so I can override your recommendation)
5. Track all approved tasks, actual time vs. estimates, lessons learned, and decisions strictly in this project's `project-management/*.csv` files (using `Parent_ID` and `Type` in `BACKLOG.csv`, and optional deep notes in `project-management/work-requests/`).

Here is my project brief/summary:
Multiplayer Star Citizen Guesser game:
3 player for example.
We each select a ship from Star Citizen.
It can currently in-game, released, unreleased. Ground Vehicles, Ships.
Then the opponents randomly get's assigned a ship not chosen by themselves, that they need to guess.
The game will be about who can guess the ship for the less guesses.

- I needs to be similar to https://stardle.net/unlimited
- Where for each guess the process will show:
* Red for incorrect with arrow up for bigger value and arrow down for a lower value (in the background)
* Orange for close with arrow up for bigger value and arrow down for a lower value (in the background)
* Green for correct
- Each ship guess must show the details of the ship on top of the background
- Columns will be (gather these details about each ship and ground vehicle released and unreleased in the game)
  * Ship,
  * Manufacturer,
  * Role(s),
  * Length,
  * Cost,
  * Cargo,
  * Crew,
  * Release Year
- The game needs to be hostable from a web-browser and players from the outside can join via a room-code.

---
Fast-path (XS/S tasks with no security, schema, destructive, or scope impact — Section 20.3):
Follow `GENERAL_AI_PROJECT_STARTER_AND_STRATA_HANDOFF.md` (fast-path Section 20.3). Inspect only, propose the task and estimate, wait for my go-ahead, and log the result in `project-management/`.

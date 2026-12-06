# jev-and-3d

A storybook that draws itself as you write it. Each page of a children's story becomes a live 3D scene. While you type a page, [Jev](https://typesafe.ai) answers typed questions about it:
- the setting
- who and what is in it
- what each subject is doing, how fast, and where
- the light, wind, weather and camera

Three.js eases the scene toward the answers. It works like [jev-face](https://github.com/Imjungjuna/jev-face) applied to a whole catalog of moving characters, animals, vehicles, plants and objects.

**Writing a story**
- Each visit opens on a new story: an open storybook floating in a night sky. When you start typing, the camera zooms into its pages, and the first scene appears from inside the book.
- Type a page and the scene follows as you type. Press Enter (or the send button) to add it to the story and start the next page; Shift+Enter makes a new line.
- Earlier pages stay as context, so a later page can say "she" or "the dog" without repeating details. The scene shows only the page being written.
- The arrows above the box, or a click on any earlier page, show that page's scene again.
- Drag the scene to look around: the picture moves with the cursor, and dragging down shows the sky. Scroll zooms; right-drag pans. Click the scene, then fly the camera with the arrow keys or WASD; Space or E rises, Shift or Q sinks. The view stays until another page is shown.
- Every story is saved with its pages and scenes. **Stories** (top left) lists them, opens an earlier one and starts a new one. They are kept only in this browser's local storage: they don't sync to other browsers, and clearing the site's data deletes them. To keep or move them, **Export all** (or a story's download button) saves a storybook `.json` file, and **Import** adds the stories in such a file back without overwriting any.

**Other buttons (top right)**
- The bug opens the debug panel: Jev's answers with their probabilities, who is on stage, latency, token counts and the raw response.
- The cube opens the model gallery: every model in the catalog, with search and category filters. Open one to turn it around, play its animations and see its credit.

**Known limits**
- A page can only show what the catalog has: something it lacks ("a dragon") is left out, and a small note above the text box says so.
- A generic character ("a girl", "her dog") is cast afresh on each page, so it can switch to a different model from one page to the next.
- On long stories, Jev only sees the most recent 6,000 characters of earlier pages.

- Everything the app uses: [docs/ASSETS.md](docs/ASSETS.md)
- How it decides and what each answer controls: [docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md)
- What a new asset must be, and how to add it: [docs/ADDING-ASSETS.md](docs/ADDING-ASSETS.md)
- Scenery (lighting, camera, weather, places): what exists and what's planned: [docs/SCENERY.md](docs/SCENERY.md)
- Other planned work: [docs/TODO.md](docs/TODO.md)

## Run (local only for now)

There is no hosted version yet. The app needs its Node server, which holds the Jev API key, so GitHub Pages alone can't run it. To use it, run it on your own machine with your own key:

1. Install Node 22.12 or later.
2. Get a TypeSafe API key at [typesafe.ai](https://typesafe.ai) (Jev is a paid API; each update costs about $0.001).
3. In the repo folder:

```
npm ci
cp .env.example .env
```

4. Open `.env` and put your key after `TYPESAFE_API_KEY=`.
5. Start the server, then open http://127.0.0.1:4173 (set `PORT=…` to use another port). It restarts itself when a server or shared file changes; reload the page to pick up client changes:

```
npm start
```

The models are already in `assets/`. `npm run assets` re-downloads anything missing.

The key is read only by the Node server and is never sent to the browser. `.env` is gitignored: never commit it or share it.

Other commands:
- `npm test` runs offline.
- `npm run docs` regenerates docs/ASSETS.md from the catalog.
- `npm run probe -- "two foxes run through a forest"` prints what Jev decides for a sentence. `npm run probe -- --story "page 1" "page 2" …` draws each page with the earlier ones as context.

### Approach and follow

Try “A fox walks up to a horse and stops beside it”, or “A horse walks very slowly to the right. A fox follows the horse quickly”.
Jev selects the action and target; the browser uses the existing model bounds and animation clips to turn, move, keep clearance and blend back to idle.
Approach stops once; follow resumes when the target moves away. Repeating the same instruction keeps the current position and arrival state.
This first version supports one instance per actor and target on the ground; groups, self-targets and cyclic links are ignored. Follow aims behind its target and steers around that target's bounds; it does not navigate around other obstacles.
The actor uses its requested locomotion clip (walking by default), so a faster target can outrun it.
After changing the questions, restart `npm start` and reload the page. `npm test` includes offline movement tests using the real fox and horse meshes, skeletons and clips, with textures omitted for Node.

## Contact comparison pilot

Open `/client/scene/contact-lab.html` (also linked as **interaction lab** in the demo).
It compares default row spacing, one authored oak standing point reused across cases, and automatic geometry + animation fitting.
The three panels play the same real chopping clip with the existing axe rigidly attached to the primary hand.
Choose among 21 stress situations: six characters, two skeleton conventions, four tree species, seasons, scales, transforms and clutter.
The fitter searches alternative final standing sides when blocked; it does not plan a walking path.

`npm run contact:probe -- --write` runs all three methods on the same cases offline and writes `docs/CONTACT_COMPARISON.json`.
`npm test` checks each method/case, geometry inference, skeletal attachment, transform handling, repeatability, measurement sensitivity and explicit blocked failures.
Placement quality is scored separately from test execution: ≤5 cm strike gap, ≤3 cm cycle tip-depth proxy in the lower trunk, ≥4 cm body clearance, and no obstacle overlap.
The fitted strike gap is zero by construction. The ±40 ms surface error is descriptive, since an axe should withdraw between strikes.
Foliage exclusion relies on the catalogue's material names. These are development stress tests, not a held-out benchmark; full tool-volume collision, off-hand grip and walking paths still need separate validation.

## Full interaction test set

Open `/client/scene/interaction-suite.html`, linked from the contact comparison.
It lists all 32 base interactions and their applicable asset, geometry, start-state,
identity, cancellation and negative variations. It is a specification inspector,
not a player for behaviours that have not been implemented.

`npm run interactions:audit` checks the actual local models, decoded animation
tracks and named moving parts, and exports `docs/INTERACTION_SUITE.json`, `.csv`
and `.md`. All required models exist; some motions need pose adaptation or
procedural joints. The current replacements lack 61 requested motion references,
which the audit flags rather than counting as usable motion. A source motion
does not certify retargeted contact or a complete interaction.

`shared/interaction-suite.js` defines roles, ordered steps, injected events,
acceptance criteria and expected outcomes. `evaluateEvidence` keeps unsupported,
unmeasured, failed and passed results separate. The expanded full-suite cases are not
yet executed trajectories; approach/follow and the separate chopping lab retain
their existing offline execution tests. Validation variations are currently
visible and must not be described as a held-out generalisation benchmark.

`npm run interactions:evaluate` executes default, manual and fitted final chopping
placement on eight applicable suite cases, exporting `docs/INTERACTION_RESULTS.json`
and the inspector's component results. Fitting passes 8/8 with the current assets;
the reused manual point passes 0/8. These results depend on the asset geometry. Unsupported component
cases and unmeasured complete interactions stay explicit. See
[`docs/GEOMETRY_FITTING.md`](docs/GEOMETRY_FITTING.md) for the impact-frame heuristic,
experiment scope, results and extension plan.

## Concrete profile experiments

Open `/client/scene/profile-lab.html` from the chopping lab. It compares default
separation with profile-specific phase/placement fitting for strike, grasp and
seated support using 18 fixtures. Scrub or replay the real clips; a reachable
pickup attaches the fruit at grasp and replay resets the fixture. Explicit busy
hands, occupied seats and oversized fruit are declined without moving the target.

`npm run profiles:probe` runs both methods offline and writes
`docs/PROFILE_RESULTS.json` and browser summary data. Strike passes 2/2 positive
fixtures, grasp 1/7, and seated support 6/6; all three negatives are declined.
These are contact/attachment/ground proxy checks, not full-interaction scores.
The coffee-table apple is reachable; ground/crate fruit remains unreachable by
the fixed pickup pose. Seated legs bend or stretch with two-bone IK so the feet
reach the floor, or a seat's `footrest` (the high stool's rung); a seated thigh
must still run forward from the hips, and the legs must form a hips → thigh →
shin → foot chain. Files whose skeleton breaks that chain (the women's thighs on
the root, the soldier's and knight's feet on the root) are fixed when
`npm run assets` builds them, with the catalog's `rename`/`reparent`.
No thresholds are relaxed to hide those failures. See `docs/PROFILE_EXPERIMENTS.md`.

`npm run sit:matrix` sits every sitting character on every seat in the catalog
with the same fitter and writes `docs/SIT_MATRIX.md` (pass/fail, feet floating ↑
or sinking ↓ in cm, facing the backrest ⟲, thighs hanging down ⊥, legs that
cannot be fitted ⌁, seat heights). It prints the cells that changed since the
last saved run: run it after changing a seat, a character or the sit clip.
All 180 pairs (12 characters × 15 seats) pass.

## Live planner prototype

Restart `npm start` after updating, then open `/client/scene/agent-lab.html`.
Jev selects a typed current action, actor, target and optional initial pickup
support; local geometry tools fit and validate an existing profile before playing
it. The agent uses the existing scene request pipeline without a new dependency.
Planner questions are opt-in, so the main demo's normal requests stay unchanged.
Updates preserve elapsed motion, stale responses are ignored, failed fits are
blocked, and completed pickups remain held. This first prototype executes one
current interaction, not a queue of story beats. See `docs/LIVE_STORY_AGENT.md`.

Object states are declared by shared capabilities in `shared/asset-state.js`.
The agent's tree-posture adapter now handles standing/fallen goals, stops an
existing chopping action and keeps the tree down across later updates. An offline
preview is available in the planner page. Restart with `npm run dev` to enable
the new Jev state questions and automatically reload later server-side changes.
See `docs/SCENE_STATE_AND_INTERACTIONS.md` for the broader object/relationship/
executor design; arbitrary pairwise interactions and bystander dependencies are
not yet implemented.

## Small LLM expansion pilot

`/api/expand` calls `expandPage()` once. The original story composer then loops
over its sentences: call `/api/scene` (Jev only), play the sentence, await an
action cycle or actual approach arrival, then continue. Editing cancels the
remaining steps. The short prompt and three examples live in `server/expand-page.js`.
Unrelated participant plans and the background stay fixed between steps.
Stop and axe release use the existing rig; release places the axe on the ground
without a hand-release animation. Finished pickup holds its pose instead of
looping. The existing ground-pickup fallback may start the apple in the hand if
the kneeling clip cannot reach it. Saved pages retain their final plan as before.
Tinker credentials come from `TINKER_API_KEY` or `~/.tinker/credentials.json`.
`EXPANSION_MODEL` can override the default Nemotron Lightning model.
Exact prompts, outputs, errors and LLM timing append to ignored
`logs/expansions.jsonl`; successful responses also include an `expansion` field
in the existing raw-response panel, along with each sentence's selected action,
completion time and held/arrival state. Run with `PORT=4179 node server/index.js`.

## Layout

```
shared/catalog/  every asset, by category (animals, people, plants, vehicles, objects, settings)
shared/          questions.js (Jev questions), interpret.js (answers → scene targets)
server/          index.js (static files + /api/scene), scene-decision.js (request plan), jev.js
client/scene/    app (story pages), stories (saved in localStorage), stage, intro (start screen), subject, retarget (humanoid animation), effects, panel, gallery (model browser)
assets/          models/<category>/…, models/ui/ (start-screen book), textures/, CREDITS.md (built by npm run assets)
scripts/         fetch-assets.js, asset-docs.js (writes docs/ASSETS.md), probe.js
archive/         earlier projects, no longer used (see archive/README.md)
```

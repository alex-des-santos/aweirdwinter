# The Red Den

Standalone browser game built on the A Dark Room engine architecture. Original engine by doublespeakgames (MPL-2.0).

## Play locally

Python 3.13 is required. In a terminal opened in this directory, run:

```powershell
.venv\Scripts\python.exe tools\static_server.py
```

Open `http://127.0.0.1:8080/index.html`. Stop the server with Ctrl+C.

## Save backup, restore, and reset

- **Backup:** select **save.**, choose **export**, and copy the displayed code to a safe text file.
- **Restore:** select **save.**, choose **import**, paste a previously exported code, and confirm.
- **Reset:** make a backup if needed, select **restart.**, and confirm. This permanently clears the browser save for this game.

## Developer commands

Node 22.20.0, npm 10.9.3, and Python 3.13 are required. The workspace uses npm exclusively; the repository-level `package-lock.json` is the single JavaScript lock. Bootstrap exact Node and Python dependencies from the repository root:

```powershell
npm run bootstrap
```

Run and record the Foundation/G0 floor (291 Node and 46 browser assertions) from the repository root:

```powershell
npm run test:baseline
```

The command also validates the pinned `fast-check` toolchain and the complete Python tooling suite, and writes `gate-evidence/foundation-baseline.json`. From this directory, the equivalent individual commands are `npm run test:node`, `npm run test:fast-check`, `npm run test:browser`, and `npm run test:python`.

The canonical pre-archive standalone gate remains:

```powershell
.venv\Scripts\python.exe tools\standalone_gate.py
```

It runs the logical and browser suites, package build, recursive asset/path checks, request capture, external-network blocking, and offline loading from the extracted package. Both Playwright verifiers start the root-confined static server automatically.

---

## File Structure

```
nsfw-game/
├── index.html                  Entry point
├── css/
│   ├── main.css                Core layout (panels, buttons, events, stores)
│   ├── den.css                 Den panel styles
│   └── dark.css                Loaded dynamically on lights-off toggle
├── script/
│   ├── Button.js               Button component (copied verbatim from ADR)
│   ├── header.js               Tab navigation (copied verbatim from ADR)
│   ├── engine.js               Core orchestrator — save/load, travelTo, timers
│   ├── state_manager.js        $SM — all state read/write goes through here
│   ├── notifications.js        Scrolling left-column message log
│   ├── events.js               Scene/event engine — story + encounter system
│   ├── den.js                  First location module
│   └── events/
│       ├── global.js           Random events (available anywhere)
│       └── den.js              Den-specific events
```

---

## Core Concepts

### State (`$SM`)

All game state lives in a single `State` object, persisted to `localStorage`.
Never write to `State` directly — always use `$SM`:

```js
$SM.get('stores["wine"]', true)   // get wine count (0 if undefined)
$SM.set('stores["wine"]', 10)     // set wine count
$SM.add('stores["charm"]', 5)     // add to charm
$SM.addM('stores', { wine: 2, coin: -5 })  // bulk update
```

State categories:
- `stores` — items/resources (never go negative)
- `features` — unlocked locations/capabilities
- `game` — candle level, atmosphere, companion state, buildings
- `income` — passive resource rates
- `character` — player perks

### Location Modules

Each location is a 700px panel sliding horizontally.
Every module must expose:

```js
var MyModule = {
  name: 'MyModule',
  tab:   null,   // set by Header.addLocation()
  panel: null,   // set by $('<div>').appendTo('#locationSlider')
  init:      function (options) { ... },
  onArrival: function (diff)    { ... }
};
```

Register in `engine.js → init()`:
```js
if ($SM.get('features.location.mymodule')) { MyModule.init(); }
```
Add `<script src="script/mymodule.js"></script>` in `index.html`.

### Events (scenes)

An event is a plain object pushed into `Events.Global` or `Events.Den`.
Minimum shape:

```js
{
  title: 'Event Title',
  isAvailable: function () { return CONDITION; },
  scenes: {
    start: {
      text: ['line 1.', 'line 2.'],
      buttons: {
        'btn_id': {
          text:      'button label',
          cost:      { wine: 2 },          // deducted on click
          reward:    { charm: 5 },         // added on click
          nextScene: 'end'                 // or scene name or probability map
        }
      }
    }
  }
}
```

**Probability routing:**
```js
nextScene: { 0.3: 'bad', 0.7: 'neutral', 1: 'good' }
// picks 'bad' if rand < 0.3, 'neutral' if rand < 0.7, else 'good'
```

**Scene illustration hook:**
```js
// In any scene object:
image: 'img/my-scene.jpg'   // auto-called via Events.setSceneImage()
// Or manually:
onLoad: function () { Events.setSceneImage('img/dynamic.jpg'); }
```

**One-shot events** (fire only once):
```js
isAvailable: function () { return !$SM.get('game.myEventSeen'); },
scenes: {
  start: {
    onLoad: function () { $SM.set('game.myEventSeen', true); },
    ...
  }
}
```

### Progression Gate Pattern

Exact mirror of ADR's fire → builder → outside chain:

```
Candles lit (>= Dim)
  → companion.level 0 (arrives)
  → companion.level 1-3 (atmosphere must reach Comfortable)
  → companion.level 4 (on next Den arrival) → unlocks builds + income
  → parlour unlocked (new location tab)
```

Gate new locations/builds behind `$SM.get('game.companion.level') >= 4`
and `$SM.get('game.buildings["name"]') > 0` checks in `craftUnlocked()`.

---

## Adding Content

### New resource
1. Just write to `stores` — it auto-appears in the sidebar:
   `$SM.add('stores["myresource"]', 1);`

### New building
Add to `Den.Craftables` in `script/den.js`:
```js
'my building': {
  name: 'my building',
  button: null,
  maximum: 1,
  availableMsg: 'companion says...',
  buildMsg: 'it is done.',
  type: 'building',
  cost: function () { return { wine: 100, cloth: 50 }; }
}
```

### New event
Add to `Events.Den` or `Events.Global` in the appropriate event file.
See `script/events/den.js` for the template comment.

### New location (e.g. Parlour)
1. Create `script/parlour.js` with the module interface above
2. Add `<script src="script/parlour.js"></script>` to `index.html`
3. In `engine.js → init()`, add:
   ```js
   if ($SM.get('features.location.parlour')) { Parlour.init(); }
   ```
4. In `Den.unlockParlour()`, call `Parlour.init()` and set the feature flag

### Scene images
1. Drop images in `nsfw-game/img/`
2. Add `image: 'img/filename.jpg'` to any scene object
3. The `#sceneImage` div (add to `index.html` if desired) will display it,
   or call `Events.setSceneImage('img/filename.jpg')` from `onLoad`

---

## Perk System

Perks are defined in `engine.js → Engine.Perks{}`.
Grant a perk: `$SM.addPerk('silver tongue');`
Check a perk: `$SM.hasPerk('silver tongue');`

Use perks to modify costs, unlock actions, or branch events.

---

## Debug Mode

Set `Engine._debug = true` in browser console to compress all timers.
Or call `Engine.init({ debug: true })` (modify index.html temporarily).

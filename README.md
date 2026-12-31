# ClayMotion

An offline-first classroom 3D stop-motion clay animation studio built with Vite, Three.js, and the vendored MIT [claymation](https://github.com/fournarin/claymation) engine.

**Live site:** https://kiwispin.github.io/claymotion/

Students draw freehand creatures that rise into sculpted 3D clay puppets, pull elastic arms and legs, press thumbprints and dents into the surface, place stickers and letters, pose them frame by frame on 3D sets, paint backdrops behind the puppets, and export videos or animated GIFs — completely locally with zero external CDNs.

## Play Mode vs Studio Mode

Use the **Play | Studio** switcher in the top bar to move between two connected workspaces:

- **Play Mode** (instant clay sandbox): Opens on a warm paper tabletop with a live starter clay cat and 8 sculpted 3D plasticine lumps. Draw any closed shape to bring it to life, poke clay or drag limbs out, decorate with offline stickers/letters, pick colours with keys `1–8`, adjust line thickness with `[` / `]`, trigger **Draw one for me**, or save a PNG picture.
- **One-click transfer**: Press **Animate in Studio →** to carry your Play creatures directly into Studio Mode as editable 3D puppets. If your Studio film already has work, ClayMotion asks whether to **Add to current film** or **Start new Studio film** (both undoable with `Ctrl+Z`).
- **Studio Mode** (full animation desk): Timeline frames, hold beats, motion curves, Onion Skin, 3D sets, lighting, behind-scenery painting, and MP4/WebM/GIF/PNG/ZIP export.
- **URL parameter tip**: Link directly to either workspace with `?mode=play` or `?mode=studio`.

## Features

- **Play & Studio modes**: Sketch clay creatures on the warm tabletop sandbox in **Play**, poke or pull limbs, then send them straight to **Studio** for frame-by-frame filming.
- **Sculpting, Flip & Recolour**: Draw freehand 3D clay puppets, pull elastic limbs, dent surfaces in 3D, stick props or letters (`A–Z`, `0–9`), **Flip** puppets left/right, and **Recolour** them in one click.
- **Starter Library (Creatures & Props)**: Insert 21 starter clay creatures or 8 layered multi-colour 3D **Props** (`Ball`, `Tree`, `House`, `Car`, `Cake`, `Cloud`, `Sun`, `Heart`).
- **Speech bubbles & captions**: Switch to **Text (`T`)** to add dialogue bubbles (`Speech`, `Shout`, `Caption`) with selectable tails, sizes, and colours, then drag them directly on stage.
- **Direct-manipulation posing & Parenting**: Drag pose handles with plain-English hover labels, fine-tune essentials or expand **Fine pose** for squash/bend/lean/twist/sway/legs, mirror quick acts, and **Attach to** another puppet so props travel together.
- **3D sets, Scene Cuts & Camera**: Switch between **Paper**, **Lily pond**, **Island**, and **Words** with five lighting presets (`Studio`, `Morning`, `Sunny`, `Night`, `Dramatic`) per frame for instant scene cuts — or apply set & light to all frames at once — plus per-frame **Camera** zoom & pan.
- **Motion Paths, Timing & Frame Sounds**: Hold beats, straight/curved motion paths with visual arc previews, easing (`Even`, `Ease in`, `Ease out`, `Smooth`), smooth tweening, subtle clay boil, Onion Skin ghosts, playful per-frame sound pops (`Plop`, `Thup`, `Squeak`, `Boing`, `Pop`), and **File → Reverse film**.
- **Behind painting**: Paint 2D scenery behind your puppets per frame; new frames inherit your current painting.
- **Classroom themes & offline reliability**: Warm **Night** desk and **Paper** light themes (persisted in `localStorage` as `claymotion_theme`), bundled Inter font via `@fontsource/inter`, IndexedDB autosave with multi-tab guard, unreadable-draft recovery, and optional service worker caching.
- **Exports**: MP4 (H.264 via WebCodecs + `mp4-muxer`), WebM (`MediaRecorder`), Animated GIF (`gifenc`), current frame PNG, and PNG sequence ZIP.

## Getting Started

```bash
npm install
npm run dev
```

### Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start the Vite dev server (`--host 0.0.0.0`) |
| `npm test` | Run unit tests with Node's built-in test runner (`tests/*.test.mjs`) |
| `npm run build` | Build the production web app into `dist/` |
| `npm run build:portable` | Build a single-file portable HTML bundle into `dist-portable/` |
| `npm run preview` | Preview the production build locally |

## Project Layout

```text
.github/workflows/
  ci-and-pages.yml          Test, build, and GitHub Pages deployment workflow
index.html                  App shell, theme/mode boot script, toolbar, stage, panels, timeline, modals
public/
  icons/claymotion.svg      Stacked-frames family icon with sculpted red clay critter
  manifest.webmanifest      Offline PWA manifest
  sw.js                     Service worker for production builds
src/
  main.js                   Application controller, tool workflows, timeline, menus, shortcuts
  models.js                 Project schema, clay palette, pose/camera interpolation, act stamping
  props.js                  8 multi-colour layered tabletop clay props
  play-bridge.js            Pure Play Mode -> Studio Mode actor conversion and merge helpers
  play-sandbox.js           Self-contained Play Mode interactive clay tabletop
  project.js                Validation and serialization limits
  project-package.js        .clm ZIP pack/unpack (with media/background.* assets) and JSON fallback
  storage.js                IndexedDB autosave, recovery backup, and multi-tab guard
  history.js                Undo/redo snapshot stack
  exporters.js              PNG, PNG-ZIP, GIF, MP4 (with AAC sound mux), and WebM exporters
  sets.js                   3D set builders, camera pose helpers, and behind-puppets plane
  stage-engine.js           Three.js renderer, LRU set cache, captions, onion skin compositor
  stage-overlay.js          2D ink preview, motion path arc, captions, and pose handles overlay
  styles/
    base.css                Layout, components, timeline, modals, responsive 1280x720 rules
    look.css                Night/Paper palettes, bundled Inter font, family styling
  clay/                     Vendored MIT claymation engine, scenes, sketches, sound, mp4-muxer
tests/                      Unit tests for models, Play bridge, .clm packaging, and exports
```

## `.clm` Project Format

A `.clm` file is a standard ZIP archive containing:

- `project.json` — Versioned JSON (`version: 1`) storing project name, stage settings, cast recipes (`seed`, `eyes`, `ops`), and frames (`hold`, `ease`, `curve`, `poses`, `behindStrokes`).
- `media/background.<ext>` *(optional)* — Extracted background image (`png`, `jpg`, `jpeg`, `gif`, or `webp`) referenced by `backgroundAsset` when present.

Opening a `.clm` archive verifies ZIP structure and CRC-32 checksums and enforces size/count limits. Plain `.json` project files are also accepted via **File → Open**.

## Keyboard Shortcuts

| Key | Action |
| --- | --- |
| `V` | Pose & move tool |
| `B` | Draw clay puppet tool |
| `L` | Pull arm or leg tool |
| `D` | Press & dent clay tool |
| `S` | Stickers & letters tool |
| `T` | Speech bubbles & text tool |
| `H` | Toggle Behind scenery painting |
| `Space` | Add frame |
| `P` | Play / pause |
| `←` / `→` | Step previous / next frame |
| `Ctrl+Z` / `Ctrl+Y` | Undo / redo (`Ctrl+Shift+Z` also redoes) |
| `Ctrl+S` | Save `.clm` project file |
| `Tab` | Hide / show side panel and frame strip |
| `?` | Open help & shortcuts modal |

## Acknowledgments & License

ClayMotion builds on and vendors the MIT-licensed [fournarin/claymation](https://github.com/fournarin/claymation) 3D clay engine and interactive draw tabletop by **Narinthon Yangngam** (`src/clay/` and `src/play-sandbox.js`).

It also shares its classroom studio design, offline-first architecture, and Night/Paper desk aesthetic with its sister apps:
- [SketchMotion](https://kiwispin.github.io/motionsketch/) — freehand classroom animation studio
- [StickMotion](https://kiwispin.github.io/stick-motion/) — stick-figure classroom animation studio

Open-source libraries bundled or vendored:
- [three.js](https://threejs.org/) (`0.162.0`, MIT)
- [mp4-muxer](https://github.com/Vanilagy/mp4-muxer) (`5.2.2`, MIT) by Vanilagy
- [gifenc](https://github.com/mattdesl/gifenc) (MIT) by Matt DesLauriers
- [Inter](https://github.com/rsms/inter) via `@fontsource/inter` (SIL Open Font License 1.1)

See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for full upstream license texts and modification notes.

Project license: [LICENSE](LICENSE) (MIT).

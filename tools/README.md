# tools/

These tools answer one question from evidence: does this app work on a phone? They need no install. Playwright comes from the shared folder `~/.local/share/vibe-app/`, and the browsers from `~/Library/Caches/ms-playwright`.

## The three commands used most

```
node tools/shot.mjs --dir dist --device phones --engine both --dark --light --check --block-external
node tools/e2e.mjs e2e/main.json --dir dist --engine both
node tools/serve.mjs --dir dist --lan
```

The first takes pictures at iPhone and Android sizes in both browser engines, in dark and light, and fails on any layout fault, console error or page error. The second walks the app's main journey with real taps. The third puts the build on the Wi-Fi with a QR code so a phone on the same network can open it.

## What each tool does

| Tool | Job |
|---|---|
| `shot.mjs` | Screenshots at `iphone` (390x844 @3x), `android` (360x640 @3x), `landscape`, `desktop`, or `all`. `--engine auto` picks WebKit for iPhone and Chromium for Android; `both` runs each device in both. Steps before the picture: `--tap`, `--fill sel=text`, `--press`, `--wait`, `--eval`. Always records console errors, page errors, failed requests and every request that leaves the machine; `--net` lists all requests. Writes the PNGs, `report.json` and `summary.txt` into `--out`. |
| `e2e.mjs` | Runs a journey file (JSON, or `.mjs` with a default export) on a phone-sized page: go to, tap, fill, press, expect text, expect a selector or a count, expect an address, no console errors, screenshot (with an optional layout check), set or jump the clock, wait, reload, eval. The format is at the top of the file. A failure names the step, says what the screen showed instead and saves a picture of that moment. |
| `serve.mjs` | Static server with single-page-app fallback. Picks the next free port when the asked one is taken. Correct types, including `.webmanifest` and `.apk`. Never lists a folder, never serves dotfiles (except `/.well-known/`), never leaves the folder. `--lan` prints the Wi-Fi address and a QR code; it needs `dist/` or an explicit `--dir`, and on an app root (a single-file app: `--dir .`) it serves only the site files, never docs, source, `*.md` or keys. |
| `qr.mjs` | A link to a terminal picture, `qr.svg` and `qr.png` (`--out <folder>`). The encoder is written in this file and needs no npm package. |
| `heavy.sh` | `tools/heavy.sh <command>` runs one heavy job at a time on this Mac. It takes the lock `~/.claude/vibe-app/heavy.lock`, waits up to 3 minutes, clears a stale lock left by a dead process, keeps the Mac awake with `caffeinate -i`, warns when memory pressure is high and always releases the lock. |
| `lib/pw.mjs` | Finds Playwright (env `VIBE_PW_DIR`, then `~/.local/share/vibe-app/node_modules`, then the TripCanvas copy), the device presets, the shared lock, request capture. |
| `lib/layout.mjs` | The layout checker used by `--check` and by journey shots with `"check": true`. |

`shot.mjs` and `e2e.mjs` take the heavy-job lock themselves. Inside `heavy.sh` they see `VIBE_HEAVY_HELD=1` and skip it.

## What `--check` calls a fault

- `overlap`: two tappable things overlap and neither sits inside the other.
- `covered`: a tappable thing that cannot be hit even when scrolled into view, because something sits on top of it (a fixed tab bar is the usual culprit).
- `small-tap`: a tap target under 44 px in either direction (`--tap-min` changes it).
- `sideways-scroll`: the page scrolls sideways. The summary names the outermost elements past the edge.
- `text-clipped`: text cut off by a box with `overflow: hidden` or `clip`.
- `under-notch` and `under-home-bar`: text or a control in the iPhone's safe areas while the page sets `viewport-fit=cover`.

Warnings are reported and never fail a run: text cut on purpose with an ellipsis, small links inside a sentence, content cut off while sideways scroll is switched off, and inputs under 16 px that make the iPhone zoom in. Mark an element `data-layout-ok`, `data-tap-ok` or `data-clip-ok` to excuse it, with a reason in a comment beside it.

Playwright cannot report the iPhone's safe areas: `env(safe-area-inset-*)` always reads 0. When the page sets `viewport-fit=cover`, the tools rewrite those values in the page's own CSS to the iPhone's numbers (47 px top and 34 px bottom in portrait; 47 px sides and 21 px bottom in landscape), so the picture and the check show the layout as the phone draws it. The notch itself is not drawn.

## Limits worth knowing

WebKit here is the engine inside Safari, and it is the closest stand-in for an iPhone this Mac has. It still misses the real toolbars, the keyboard, the install sheet and touch feel, so a build counts as phone-ready only after one look on a real phone. A phone that opens the `--lan` address gets plain http: the page loads, but service workers and the install prompt need the deployed https link.

## The shared folder

`~/.local/share/vibe-app/` holds `package.json` and `node_modules/playwright` + `playwright-core` 1.61.1 (about 17 MB, copied from the TripCanvas folder). If it is missing, the tools fall back to `~/.local/share/tripcanvas/node_modules`, or to any folder named in `VIBE_PW_DIR`.

## How this was checked

`fixtures/` holds the pages behind the checks. `bad/` (a 30 px button, an overlap, a strip wider than the phone) fails `--check` and names all three in Chromium and WebKit at 390x844 and 360x640. `clean/` passes on every device, both engines, dark and light. `notch/` trips the safe-area and clipping checks. `noisy/` puts a console error and two outside requests in `report.json`. `journey.json` passes on the `app/` page in both engines; `journey-broken.json` fails at its fourth step with a picture. QR codes were read back with macOS's own detector (`swift fixtures/qr-decode.swift qr.png`), across lengths and all four error-correction levels.

## overview.mjs

```
node tools/overview.mjs --storyboard showcase/storyboard.json --dir dist --out showcase/
```

Turns a storyboard into a 30-second demo video of the app at phone size, with captions and no voice. It writes four files into `--out`: `overview.mp4` (1080x1920 portrait, H.264, `yuv420p`, fast start, aimed under 4 MB), `poster.jpg`, `captions.srt` and `script.md`. The script holds the caption times and a spoken version of about 75 words, for reading out in a demo. Use `--url` in place of `--dir` to record a running or deployed app.

The storyboard is a title card (app name and one-line pitch), 5 to 7 beats and an end card (one line and the link, drawn with a QR code). Each beat has a caption of 3 to 4 words, the steps to perform (`goto`, `tap`, `fill`, `press`, `scroll`, `wait`, `eval`, `shot`) and how long to hold. `templates/showcase/storyboard.example.json` shows every key and drives the fixture app in `overview/fixture/app/`.

How it records. Each beat runs on a real iPhone-sized page (390x844 at 3x, WebKit). Just before every tap it takes a 3x screenshot and draws a ring where the tap lands, and it takes one more when the beat's steps are done. The stills sit inside the 9:16 frame on a plain background. The caption goes in a band above or below the screen, on the side away from the beat's `focus` (or the last tap), so it never covers the app. ffmpeg joins the stills with cross-fades. Beat holds are stretched or squeezed to fit `seconds` (30 by default), and the SRT is timed from the same timeline the encoder used.

Why stills and not a screen recording. Both were tried on the fixture. Playwright's `recordVideo` captures at CSS-pixel size (390x844) even when asked for 3x, in WebKit and in Chromium, and stores it as low-bit-rate VP8. Blown up to the screen's size in the frame, its text came out soft and blocky. The 3x stills stayed crisp, so they are the only method.

Privacy. Before anything runs, the storyboard is checked against the app's `.vibe/private-terms.txt` (found beside or above the storyboard, or `--terms <file>`) and `blocked_terms` in `~/.claude/vibe-app/config.json`. Every captured page is checked too: its text, its field values and its labels. A match stops the run with exit 3, the term masked, and nothing written to `--out`. Record with sample data only.

It takes the heavy-job lock for the browser and ffmpeg work. A fixture run takes about 30 seconds on this Mac. The encoder is `VIBE_FFMPEG`, else the ffmpeg in `~/.claude/tools/render/`, else `ffmpeg` on PATH. `--work <folder>` keeps the raw and composed stills for a look. Exit codes: 0 done, 1 a step or the encode failed (with a picture of the failing moment), 2 bad arguments or storyboard, 3 private term found, 75 lock busy.

Not yet tried: `--url`, `--device android`, the `press`, `eval` and `shot` steps, `seed` and a dark scheme.

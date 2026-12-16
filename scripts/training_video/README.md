# Training videos of the lab site

Records a silent video of the real RM pages being used, with the words under the picture. The first one is
`lab-notebook-basics` (V4.171): the Lab Notebook for someone who has never opened it.

```sh
python3 scripts/training_video/make_assets.py                              # the made-up "results" (once)
node scripts/training_video/record.mjs lab-notebook-basics --shots --no-write   # a take to look at: out/*.png, out/*.mp4
node scripts/training_video/record.mjs lab-notebook-basics                      # the take that is kept: rm/training/
node scripts/training_video/stage.mjs                                      # the stage on its own, to click around
```

Needs Node 22+, ffmpeg and Chrome (`TV_FFMPEG`, `TV_CHROME` say where, if they are not found). `make_assets.py`
needs numpy and Pillow.

## Nothing real is ever recorded

A recording must never show a lab member's notebook, name, project or data. Four things keep it out:

- **The recording browser can reach only the stage.** `record.mjs` starts Chrome so that no host but the stage (and
  Google's font files) resolves, in any frame or worker. It lists what a page asked for outside, and it throws the
  take away if a page asked for the lab's own services (a Cloud Function, Firebase, the live site). Without
  `--no-write`, `--shots` still replaces the files in `rm/training/`.
- `stage.mjs` serves the working tree's own pages, with every Firebase script taken out of them and
  `stage-stub.js` in an RM page in their place: an in-memory stand-in, signed in as a made-up lab member (Sam Rivera).
- `stage-app.js` is served to the web Scientia in place of its cloud layer, so the app keeps its notebook in the
  recording browser only. It seeds one made-up assigned project, one of the member's own, and last week's canvas.
- The browser is a headless Chrome with a new, empty profile, deleted after the take.
- The pictures and the time-lapse are drawn by `make_assets.py` (noise shaped to look like a scratch assay).

Keep it that way: add what a new video needs to `stage-app.js` or `make_assets.py`. Do not point the recorder at
the live site, and do not copy anything out of a real notebook into `assets/`.

## Files

| File | What it is |
| --- | --- |
| `record.mjs` | The recorder. Drives the page with a real pointer and keyboard over Chrome's debugging port, records the screen, encodes with ffmpeg. Its header lists the flags and what it writes. |
| `stage.mjs` | The stage server and the "theater" page: the site in a 1280 × 720 frame over a caption band, with a drawn pointer, click ripples, a ring, title cards and a carried-file chip. |
| `stage-stub.js`, `stage-app.js` | The stand-ins described above. |
| `lab-notebook-basics.mjs` | The script of that video: scenes, captions, what is clicked. |
| `make_assets.py`, `assets/` | The made-up results. |
| `out/` | Takes being worked on (git-ignored). |

`scripts/tests/v4171-notebook-help.run.mjs` uses the same stage to test the notebook's help.

## Writing a script

A script is a module whose default export is `{ title, out, page, scenes, before? }`. A scene is
`{ id, title?, run(R) }`; a scene with a `title` starts a chapter. `R` is what the scene drives the site with:

| Call | Does |
| --- | --- |
| `R.say(html)` | The caption. The caption before it stays up long enough to be read first. |
| `R.click(target, { spot })`, `R.move`, `R.drag(from, to)`, `R.type(text)`, `R.key('z', { ctrl: true })` | The pointer and the keyboard, at a person's pace. |
| `R.spot(target)` / `R.spot(null)` | A ring round something, for the viewer's eye. |
| `R.files(names, action)` | Answers the file window that `action` opens, with files from `assets/`. |
| `R.until(where, expr)` | Waits for the page. Never wait a fixed time for something to load. |
| `R.cut(fn)` | A wait the viewer should not sit through: not recorded, its time taken out. |
| `R.card(html, ms)` / `R.uncard()` | A card over the whole picture (title, comparison, end). |
| `R.top / R.nb / R.app(body)` | Runs a function body in the theater, the RM page, or the app inside it. |

A target is `[x, y]` in the window, or `{ in: 'nb' | 'app' | 'top', sel | text | js }`.

Things learnt on the first video:

- **Read every still before keeping a take.** `--shots` writes one per caption. A click that misses does not
  always stop the take.
- **The stage alone is not a wall.** A page's own code can name an outside address: the app's equation reader calls
  a Cloud Function, `/rm/index.html` loads the Firebase SDK, some features load a library from a CDN. Open the stage
  by hand only in a browser profile that is not signed in to the lab site.
- **The ＋ fan docks.** In Scientia a fan left open for 3 s rolls into a row and stays. Wait for it
  (`settled()` in the script) before clicking one of its buttons, or the button moves from under the pointer.
- **A new box lands in the middle of the window**, on top of whatever is there. Move the earlier box first.
- **Leave the top left of a simple-notebook canvas empty** if the take opens it in Scientia: the note's card
  sits there.
- **Hold before letting go of a pan**, or the canvas keeps sliding.

## After a new take of `lab-notebook-basics`

The site reads the chapters' times from `rm/training/lab-notebook-basics.json`, so nothing else has to change
unless a scene's `id` did. The ids are named in `rm/js/notebook-help.js` (each topic's `chapter`). The video's
address carries a hash of the file (`?v=`), so browsers fetch the new take.

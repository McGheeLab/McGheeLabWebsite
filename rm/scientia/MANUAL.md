# Scientia In Situ: user manual

This manual covers everything the notebook can do, from first launch to the pen and the weekly review. Each section stands on its own, so jump to what you need. The [shortcut card](#24-shortcut-card) at the end gathers every key.

**Contents**

1. [Getting started](#1-getting-started)
2. [How the notebook is organised](#2-how-the-notebook-is-organised)
3. [Finding your way: the header and tabs](#3-finding-your-way-the-header-and-tabs)
4. [Notes and the paper](#4-notes-and-the-paper)
5. [Writing in a component](#5-writing-in-a-component)
6. [Structures: claims, evidence, barriers…](#6-structures-claims-evidence-barriers)
7. [Terms and the term lens](#7-terms-and-the-term-lens)
8. [Connections, regions and linking](#8-connections-regions-and-linking)
9. [Experiments, protocols and runs](#9-experiments-protocols-and-runs)
10. [+ Insert: everything that can go in a note](#10-insert-everything-that-can-go-in-a-note)
11. [Time: timers, time entries, focus sessions](#11-time-timers-time-entries-focus-sessions)
12. [Today, day notes and capture](#12-today-day-notes-and-capture)
13. [Tasks and reminders](#13-tasks-and-reminders)
14. [Library, papers and the reader](#14-library-papers-and-the-reader)
15. [Data, materials and provenance](#15-data-materials-and-provenance)
16. [Live views and the spatial canvas](#16-live-views-and-the-spatial-canvas)
17. [Pen, touch and handwriting](#17-pen-touch-and-handwriting)
18. [Recordings](#18-recordings)
19. [Weekly review and Activity](#19-weekly-review-and-activity)
20. [Search, palette and side-by-side](#20-search-palette-and-side-by-side)
21. [Phones and tablets (sync)](#21-phones-and-tablets-sync)
22. [Your data: notebook folder, backups, exports](#22-your-data-notebook-folder-backups-exports)
23. [Settings](#23-settings)
24. [Shortcut card](#24-shortcut-card)
25. [Troubleshooting](#25-troubleshooting)

---

## 1. Getting started

1. **Start it.** Double-click `launch.bat`. Your browser opens `http://localhost:8766/scientia.html`.
   - Use Chrome or Edge.
   - Never change the port: the browser keeps your data per address.
2. **Choose your notebook folder** in **Settings → Notebook & devices → Notebook folder → Browse… → Connect**. Pick an empty folder, or one you already use with Obsidian.
   - Everything you make is saved there a few seconds after each change.
   - Today shows a banner until a folder is chosen.
3. **Try the demo** (optional). The demo is a Traction Force–ELISA project.
   - **Settings → Data & storage → Import** loads an exported record.
   - **Settings → Data & storage → Start empty** clears the browser.
4. **Updating the app** never touches your data. Replace `scientia.html` or the whole app folder. To check which build you're running, hover the **SiS** logo.
5. **Reload** with ⟳ in the header, or with Ctrl+R / F5.
6. **On the lab site** (RM → **Lab Notebook**) the notebook opens on a menu with two ways in. Both keep the same notes in your account:
   - **Simple notebook:** a fresh, empty canvas every week, made for you. Pen, highlighter, text, image panels, PDFs, HTML pages and saved websites, and nothing else (no tabs, structures, terms or connections). The bar above it moves between your weeks (‹ ›, the list, **This week**) and **Open in Scientia** opens the week in the full app.
   - **Scientia:** this whole app, filling the page under RM's bar, in step with Scientia on your computer. The small **Lab Notebook** button at its bottom left opens the menu, the simple notebook and **Sync with your computer…**.
   - The canvas notebook you kept before stays one link away on the menu.

> **Moving from the old hub (port 8765):** in the old hub, use Settings → Data & storage → Export everything (JSON). Then in this app, use Settings → Data & storage → Import… and pick that file.

---

## 2. How the notebook is organised

| Level | What it is |
|---|---|
| **Project** | A fundable, publishable whole (e.g. "Traction Force–ELISA"). |
| **Theme** | A line of attack inside a project. **Aims** sit on themes, with weighted milestones. |
| **Note** | One session of work. A note has a **type**, such as Planning, Experiment (Run), Analysis, Synthesis, Meeting, Reading, Resource (material), Day or Review. Types are editable in Settings. |
| **Component** | A box on a note's paper: text, a widget, ink… Everything you write is a component. |
| **Structure** | A marked phrase inside a component with a *kind*: claim, evidence, barrier… (§6). |
| **Term** | A word or phrase you track across all notes (§7). |
| **Connection** | A directed, typed wire between two components (§8). |

- A note belongs to one project and one theme. It can also be **General** (no project): use + Note → Project: *No project (general)*. General notes are **General** in the Portfolio's list, and their header lists the projects they touch.
- To move a note, use ⋯ → **Project & theme…**.
- **Delete a project:** **Delete project…** on the project's page. Choose **keep its notes** (they stay, with everything in them, outside any project; move each where you like) or **delete its notes too**. Its themes and aims go either way, and a lit review that served it serves it no more. **Ctrl+Z** brings everything back; with a notebook folder a copy is kept first. Not offered for a project assigned in RM or one shared with you; a project you share: stop sharing it first.

---

## 3. Finding your way: the header and tabs

**Tabs** (keys 1–7 when you're not in a note):

| Tab | What it shows |
|---|---|
| **Today** | The day's timeline, the Capture box, what's coming up, chores, what needs investigating and a resurfaced claim or question. |
| **Tasks** | Every open task: Overdue / Today / Upcoming / No date, plus Done lately. |
| **Portfolio** | Your projects in a list, most relevant first, with the notes outside any project; the open one beside the list, its themes and notes. Each project has its own page, with its tasks. A project's or theme's activity (its heat strip, "active 2d ago", its score) opens its activity at the right. |
| **Review** | The weekly review (it opens on the weekend). |
| **Terms** | Every term, with its forms and lens. |
| **Atlas** | The notebook as one map: notes, components, structures, terms, people and papers, and how they link. Search lives here. |
| **Library** | Papers and links. Open a paper's PDF in the reader. |
| **Materials** | Cell lines, antibodies, gels, reagents… |
| **Canvas** | Only shown when the spatial-canvas lab is on. |
| **Settings** | All settings (§23). |

Switching tabs, the page slides in from the side of the tab you chose and the underline glides under it.

**Header controls:**

| Control | What it does |
|---|---|
| ✎ | Capture: a quick note to today's day note (Ctrl+Shift+Space). |
| 🔔 | Reminders. The badge counts what's due in the next 24 h, red if something is overdue. |
| Sync dot | Green = in step (nothing waits either way). Teal, with a ring filling and a bar under the header = syncing, and how far. Orange = no answer (offline, or out of reach): it goes on trying and catches up on its own. Red = an error, said in one sentence. ⚠ = a conflict to resolve. |
| ◎ | Focus session (§11). |
| ☀/☾ | Light/dark theme. |
| ⟳ | Reload. |
| Red pill | A recording in progress; click it to go there. |

---

### The sync dot
A small dot in the header, left of Search, says how the notebook stands with the lab cloud (or, on a phone or tablet paired with your computer, with the computer):

- **Green:** in step. The last answer said nothing more is waiting, and nothing of yours is waiting to go.
- **Teal, with a ring filling round the dot and a bar along the foot of the header:** syncing, and how far it has come. It shows when a device catches up after a time away ("Receiving changes — 1,240 of 2,518"), when many changes go out ("Sending 900 changes") and when a new device loads the whole notebook (by its megabytes). A save of a moment leaves the dot green.
- **Orange:** no answer. You are offline, or the lab cloud can't be reached right now. Nothing is lost: what you write waits here, and it catches up on its own.
- **Red:** an error, in one plain sentence ("the lab cloud answered receiving with an error (500)"). It keeps trying, and turns green again once it works. Red also when the lab cloud has not answered for five minutes while there is a connection.
- **⚠:** two devices changed the same thing. Click it to decide.
- **Grey:** this computer is not connected to the lab.

Click it for the details, **Try now** (the lab app: **Sync now**), and Settings → Notebook & devices → The lab. Settings → Features → Sync dot → *A progress bar while it syncs* turns the bar off; the ring still fills.

### Working together
When the lab carries it (the lab's part — the notebook asks and stays quiet until it is there), a row of small avatars left of the sync dot shows who else is in this note or on this project: filled while they work, grey after five minutes away, outlined when they are in another note. Hover for what they are editing; click to go there.

One person at a time in a component: whoever is writing in it (the caret in it, or a drag of it) holds it. To everyone else it is shaded in that person's colour and read-only, with "Alex is editing" and **Ask to take over**. Leave the component (click elsewhere, close the note) and it is free again. If someone took a component over while you were away from it, a note says so; what you wrote is kept and the lab merges the two.

### The Atlas
- **What it shows:** the notebook as nests in three dimensions. The notebook is a sphere; your projects are spheres packed inside it; each note is a sphere packed inside its project, holding its components (with their kinds' colours) and structures as dots. A **term, a paper or a person orbits the nest it belongs to most** — the note that holds most of its mentions, else the project, else the notebook — on a ring just outside it; the faint threads from a satellite to the dots inside say why it orbits there.
- **The lens** (top left): the whole notebook, one project, or a lens of your own: **+ Lens**, name it, pick the notes. The chips show or hide each kind; **Days** adds the day notes and reviews.
- **Moving around:** **click a nest to fly into it**, one level at a time (a project, then a note); **click the space around it to fly back out**; the crumbs at the top are the levels and ⤢ is the whole notebook. **Drag** turns the camera round what you are looking at, the **wheel** (or a pinch) comes closer, **+ / −** too. **Hover** a dot or a satellite and its threads light up (a term's components, a component's terms, papers, people and wires) while the rest fades; **click** it and the side panel lists its edges (click one to walk there). **Double-click** opens it. **Esc** unfocuses, then flies out. The slider at the bottom replays the notebook growing by date.
- **Search lives here.** Ctrl+K (or `/find`) opens the Atlas with your words lit, for the note you came from; the box at the top filters as you type, Enter focuses the first match. The **Quick** chip (or Ctrl+Shift+K, `/quick`) is the list search as before. Settings → Features → Atlas turns the Ctrl+K routing off if you prefer the list.
- **The action chips** say what a pick (double-click, or the button in the panel) does for the note you came from: **Open** · **Reference the note** (a note card there) · **Reference the component** / **Pull in** (a reference there) · **Connect** (a wire from the component you had selected to the one you pick).
- **A collection:** `/collection html image pdf` opens the Atlas with just the components of the types you name, across the whole notebook. Each type has its own colour and every dot is labelled.
  - The row above the map shows each type with how many there are. **×** takes one out, **+ Add** adds another, **Show everything** goes back to the whole notebook. The Notes chip brings back the notes that hold them.
  - The types: `html` (HTML pages), `pdf`, `image` (image panels), `snip` (clips from PDFs and pages), `whiteboard`, `table`, `plot`, `equation`, `slides`, `recording`, `ink`, `quote`, `text`, `protocol`, `run`, `task`, `material`, `plate`, `timer`, `calculator`, `view`, `notecard`, `pulled` (pulled-in components), `iteration` (every version of a component that has more than one), and the component kinds: `hypothesis`, `question`, `verdict`, `method`, `meeting`, `feedback`, `story` and your own. A plural works too (`pdfs`, `images`).
  - Type `/collection` and a space in the navigation bar and every type is listed with its count: click one or Tab it in, keep adding, Enter runs it (see The navigation bar, §5).

## 4. Notes and the paper

### Making notes
- **+ Note** asks for type, project, theme, title and date. Pick an earlier date to enter a past experiment: everything is stamped on that day, and the note shows "past entry".
- **+ Experiment** creates an experiment's **Planning** note (§9).
- To jump to any note, press **Ctrl+O** (quick switcher).

### The paper
Every note is an infinite sheet of graph paper.
- **Pan:** drag the empty paper, scroll the wheel, or flick.
- **Zoom:** Ctrl+wheel, or pinch.
- **Write:** double-click the paper to start a component there.
- **Right-click** the paper for the menu: write here, Insert…, paste…
- **Right-click and drag** draws a region (§8).

A note has a **header box** (title, type, profile fields, tags, ✎ for note details), its **components**, and a **synthesis box**. The synthesis box is your summary; it saves as you type.

- **⋯ beside the note's title** (top of the window) is the note's menu: note details, **Log time…**, time entries, tidy layout, **citations** (Title · Author–year · [1]), time travel, export, delete…
- **The pills:** ＋ **Quick cast** at the bottom (where a bar used to be — Pull in…, Flag and the inserts you chose), ⊕ zoom, ✦ tools, ✎ pan · pen · highlighter · lasso. Drag a pill anywhere. Left open 3 s, a pill unfolds into a row or column and stays; against the left or right edge it stands as a column, against the top or bottom it lies as a row. Your layout is kept with your notebook: the same in every note, every session, every computer. A note held upright (a tablet turned, or the app turned by Rotate) has places of its own: the pills glide there when it turns and back to yours when it turns again (Settings → Pills → Portrait and landscape can keep one layout for both). **Settings → Pills** shows an empty note with your pills on it, in Landscape or Portrait: drag one to its place there, and every note on every device has it. A note's bridge circles are drawn over the pills; an open wheel comes over them.

### Components
- **Select:** click. Then click again, or press Enter, to type.
- **Move:** drag by the header. Boxes snap to 14 px and never overlap. Hold **Shift** while dragging to move one grid cell (14 px) at a time — a component, a region by its title, or a lasso selection.
- **Resize:** drag the right edge or the corner grip — as large as you like, there is no limit. Image panels and slides keep their shape: drag their corner down and they grow both ways; PDFs, HTML pages and tables take any width and height. Hold **Shift** while you drag and it grows or shrinks one grid cell at a time, as Shift moves it (the cell is Settings → Moving around the paper → *A component settles to*).
- **Title:** each component has a title line. **Tab** or **Enter** in the title moves to the text.
- **New line, new component:** in the text, **Enter** writes a new line (on a list line, the next item), and **Shift+Enter** makes a new component below, the text split at the caret. Settings → Features → Writing in components → *A new component below* swaps the two back (Enter splits). A phone's keyboard has no Shift+Enter: use ＋ there.
- **Stamp:** each component shows its full date and time (e.g. 16 Oct 2026 14:32). Click the stamp to move it to any date and time.
- **⋯ menu:** edit, label as a structure, Data, materials & code…, Move to another note…, Delete component…
- **Delete:** select the component and press **Delete**, or use ⋯ → Delete component. It goes at once, with no question — Ctrl+Z brings it back (the note says what went with it).
- **Several at once:** **Ctrl+click** components (⌘ on a Mac) to select them together; Ctrl+click again takes one out. Drag any of them to move them all; Delete removes them all; the bar under them copies or duplicates. Esc lets go.
- **Undo:** **Ctrl+Z** outside a text box undoes deletions and other changes.
- **The hint line** at the bottom of a note has a ×: close it and it stays closed; ⋯ → **Shortcuts…** lists the keys instead. A note with more than a hundred components lets the browser skip the boxes far off screen when you are zoomed in (from 60 %), so it pans smoothly; zoomed out, every box is drawn, so nothing flickers at the rim.
- **Pages, PDFs and whiteboards stay loaded.** An edit elsewhere in the note, or moving them, does not load them again: an HTML page or a website keeps its place and what you left it at, a PDF stays where you scrolled it, a whiteboard stays drawn. A change to the component itself draws it again.
- **Nothing flickers when the note is drawn again.** A paper's wires to the quotes of pages it isn't showing stay faint (they used to flash bright and fade back on every click or edit, so a lit review flickered all over), and an image panel's or an equation's header stays on its two rows instead of jumping to one for a moment.
- **Tidy layout** (⋯ beside the title, or `/tidy`) lays the note out by its connections: each chain of wired components from its origin downwards, rows ordered so the wires cross as little as they can, neighbours far enough apart to read the arrow and its label, regions as pieces of their own. Then everything — the chains and the components with no connections alike — is packed into the smallest near-square area (a little wider than tall, like the window, so Fit gives the highest zoom), with room between the pieces to read and to move about. Ctrl+Z undoes it. **Flow in order** (⋯) is the old tidy: the boxes in order, two columns.
- **Folding moves the neighbours.** ▾ on a component (or a region's fold) brings what sits below it up by the height that went, and what sits to its right left by the width that went; unfolding pushes them back. A box you moved in between stays where you put it. Ink never moves.
- **Gravity.** What a component or a region pushed out of its way — unfolding, or growing as you type — comes back by exactly as much when it folds or shrinks again (emptied, its earlier versions closed), and what that pushed comes with it. Settings → Features → Writing in components turns it off.
- **An unfolding region moves the other regions aside, whole** — what lies right of its middle to the right, left of it to the left — instead of pushing their components about; folding it brings them back. Settings → Features → Regions.
- **The Portfolio is two panes.** On the left, your projects in a list, **most relevant first** (the most activity in the last four weeks; **Recent** and **A–Z** at the top of the list change the order), and the notes outside any project (**General**). Each row has the project's activity for four weeks and its dots. Click one (or ↑ ↓ in the list) and it opens on the right; the Portfolio opens it again next time.
- **The open project** shows its themes, each with its question, its state (aims, exploratory or stalled), its activity, and its **Experiments** beside its other **Notes**; then the **Project-wide** notes; then its **Lit reviews** (every literature note of the project and the reviews linked to it, never under a theme), with **+ Lit review**, which starts a new review linked to the project. There is no Lit reviews tab: the Portfolio is where reviews are, and a review linked to no project is listed with the notes outside any project. Its name opens the project's page. **+ Note**, **+ Theme** and **⇅** (the order of its notes) sit under the title.
  - **The switch** (All · Experiments · Notes · Lit reviews, each with its count) shows only that kind; with two themes or more, **chips** narrow it to one theme.
  - **An experiment is one row**: its name, its stages (Planning, Run, Analysis, Synthesis; a stage opens its note), its dots and its dates. **▸** unfolds it into its notes, and it stays unfolded on this computer until you fold it.
  - **Notes in the order of their date**, the day a note is about, newest first. **⇅** changes it: oldest first, recent changes, most active, or title.
  - **Dots on each note** for its **takeaways**, **open barriers** and **evidence**, in their colours from Settings, with the count inside. Hover a dot (or tap it) and it opens onto the words marked. An Insight component counts as a takeaway, a Result as evidence, and an Anomaly nothing explains yet as an open barrier.
  - **↔ n** on a note: it is tied to n other notes (wires, pulled-in components, protocol runs, links). Hover it and those notes light up, and so do the projects in the list that hold them.
- **On a narrow screen** the list comes first; a project slides in over it, and **‹ Projects** goes back.
- **Health is activity**, not time recorded. A note earns activity only in the **two weeks from its date**: a component made scores 1, a structure marked 3, a **takeaway** or a **result** 10. Lit reviews earn none. A theme's line and the open project say "activity N · 4 wk" (the last four weeks), the heatmap shows each day's activity, and a theme with none for three weeks is *stalled*. A theme's own page shows the same: activity over four weeks, the eight-week activity map, and each note's activity ("open" while its two weeks run).

### Editing the note itself
- **Note details** (✎ on the header box, or ⋯ → Note details…): title, type, project, theme, date. Changing the date moves every component's stamp with it, unless you untick that option.
- **Time entries…** (⋯) lists and edits the note's recorded time (§11).
- **Delete note…** (✎ or ⋯). Links to it from other notes become open links. Ctrl+Z restores the note.
- **◫ Split** (top right of the canvas): Side by side with another note, Quadrant (up to four), or back to one pane.

---

## 5. Writing in a component

**The editor bar.** While you write in a component, a bar sits just above its top border. It is never wider than the component (it wraps), and every button is the same size.
- **Bold · Italic · Underline**, the **three lists** (bullet, numbered, checkbox: the line, or every line you selected), **Make it…** (what the selected phrase is: a claim, a barrier, a question…), **∑ Symbols**, your quick-cast symbols, and a dotted **+**.
- A button lights up when the caret or the selection is already in that style or list.
- **+** adds more: **Bridge to a note**, **Citation**, **Term**, **Equation** (an equation here in the text, as an equation component: its terms can be wired and solved like an Equation box), **Existing structure**, **Strikethrough**. Settings → Features → Editing bar offers the same.
- **∑ Symbols:** Greek letters, mathematics, science (°C, µ, superscripts…), arrows and typography. Click one to type it. **☆** makes it a favourite, shown first next time; the **bolt** on a favourite makes it a button of its own in the bar.
- **It steps aside** while a menu covers it: an Alt+click menu on a structure or a term, a hover card, the selection's bar. It comes back when the menu goes. Its own menus (∑, +) open clear of it. A hover card closes when a menu opens, and none opens over an open menu.

**Letting a selection go.** A click anywhere else on the note — the paper, or a component you didn't select — lets go of a lasso or Ctrl+click selection; dragging to pan keeps it, and Ctrl or Shift add to it.

**Copy and paste.** Paste lands at the centre of what you are looking at, on top of what is there, until you move it — so do a PDF, an HTML file or anything else you insert (Settings → Features → Writing in components: or where the pointer was, making room).
- **Text copied inside a component** remembers where it came from. Paste it on another note's canvas (click the paper, then Ctrl+V) and **just those words** are **bridged** there (see *Node bridges*): an **excerpt**, live, that shows only that passage of the component, with its terms and structures, a caption under it asking why, and the band at its top (**Passage from** the note) opens the original. When the original's words change, so does the excerpt; text added before it does not lose it; if the passage is deleted from the original, the excerpt keeps showing it as it read and says so. Copy the whole text and the whole component is bridged. Paste on the same note, or with **Ctrl+Shift+V** anywhere, and it is a copy, with its structures, terms and styles.
- **Text copied from a PDF or an HTML page**, pasted on a canvas, becomes a quote wired to the file. Any other text pasted on a canvas becomes a new component.
- **Components:** select one (click it) or several (the lasso, or Ctrl+click), and press Ctrl+C with no text highlighted. Ctrl+V on another note bridges them there: a bridge each, placed as they sat relative to each other. On their own note they are copied, and **Ctrl+Shift+V** copies them anywhere.
- **From outside the notebook:** a picture (a screenshot, an image copied from a web page) becomes an image panel; several pictures at once make one panel. A PDF, an HTML file, a spreadsheet or a PowerPoint copied in the Explorer becomes that component, just as + Insert makes it.
  - Pictures pasted while you write in a component go under it.
  - A copy from Word or a web page brings a picture of itself along; its text is what gets pasted.
- **Inside a text**, paste is plain text, as before.

**/ and @ in a component.** Type `/` at the start of a word and a menu opens at the caret; keep typing to filter it, ↑ ↓ to choose, Enter runs, Esc leaves what you typed. The typed word goes.
- `/claim`, `/barrier`, `/question`, `/result`… make the sentence before the caret that structure. `/term` marks the word at the caret; `/bridge` bridges this component to a note you pick (and asks why); `/cite` inserts a citation; `/mention` points the words at a structure recorded elsewhere; `/sym` opens the symbols; `/date` and `/time` type the day and the hour; `/connect` connects this component to one you pick.
- `/paper`, `/protocol`, `/material`, `/task`, `/figure`, `/pdf`… (every row of + Insert) insert below the component.
- Type `@` and the lab's members are listed (offline too, once seen); pick one and the name becomes a chip. A name that isn't a member is kept for next time. ⋯ → **People mentioned…** (or `/people`) lists who is named in the note and where. Nobody is notified.

### The navigation bar
A slim grey bar lies along the bottom of the window. It shows where you are (project › theme › note), what the last command said, and **←** to go back to the previous note (Alt+←; Alt+→ forward). It is nearly invisible until you click it, or press `/` on the canvas with no text focused and no component selected.
- Awake, it is a command line for the whole notebook: `/go <note>`, `/today`, `/day yesterday`, `/split <note>`, `/tab library`, `/read <paper>`, `/beside <component>`, `/find <text>`, `/collection html image pdf`, `/new experiment <title>`, `/rename`, `/move`, `/iteration`, `/connect`, `/flag`, `/tidy`, `/fold all`, `/region`, `/timer start`, `/pen` `/hl` `/lasso` `/erase` `/pan`, `/zoom 50` `/zoom fit`, `/colour`, `/width`, `/sync`, `/settings`, `/macro`, `/close`, and every + Insert row. `?` or `/help` lists them all with their arguments.
- **While you write with the pen** — a pen hand (pen, highlighter, eraser, lasso), or the pen near the screen — a touch on the bar does nothing, so the hand resting on it neither opens it nor goes back. The pen itself and the mouse still work it.
- As you type, the commands are offered; Enter on one that takes arguments completes it and offers them (a note by its title, a component, a term…); Tab completes; Enter runs. ↑ ↓ recall what you ran before. Esc puts the bar back to sleep.
  - The list sits over the word you are typing, and the rest of the highlighted completion shows in grey after it. Tab takes it.
  - A command that takes several words, like `/collection html image pdf`, keeps its list open after each pick, without the ones already on the line. Click a row or Tab it in; Enter on the space after the last one runs the command.
- **Commands of your own** (Settings → Keys & commands): a slash that inserts a row, runs a built-in with preset arguments (`/half` → `/zoom 50`), or runs a **macro** — steps behind one slash, from a `.sis-macro.json` file you import there (on the desktop, files in the notebook folder's `macros/` are listed). The `scientia-macro` skill writes such files; `python scripts/scientia_macro.py list` prints every command, `check <file>` says what is wrong with a macro.

| To get | Type |
|---|---|
| • bullet | `*` or `-` then Space |
| 1. numbered line | `1.` then Space |
| ☐ checkbox | `[ ]` then Space (click the box to tick it) |
| Nest / un-nest | Tab / Shift+Tab (three levels: 1. → a. → i.; • → ◦ → ▪) |
| End a list | Enter on an empty item |
| **Bold** / *italic* / underline | Ctrl+B / **Alt+I** / Ctrl+U (Ctrl+I is *cite*) |
| Style for what you type next | Press the style key with nothing selected. Press it again, or type `:`, to stop. |
| New line inside a list item (no new marker) | Shift+Enter, when *A new component below* is set to Enter; with Shift+Enter (the default) there is none: Enter makes the next item |

**Auto-replace as you type.** Backspace right after a replacement puts back what you typed. Each group can be switched off in Settings → Features → Writing in components.

| Group | Examples |
|---|---|
| Arrows | `-->` →, `<--` ←, `<->` ↔, `=>` ⇒ |
| Science | `>=` ≥, `<=` ≤, `!=` ≠, `~=` ≈, `+-` ±, `37 deg` 37°, `5 uL` 5 µL, `3x4` 3×4 |
| Scripts | `^2` ², `^-1` ⁻¹, `CO_2` CO₂. What you type next stays raised (or lowered) — `^-12` ⁻¹², `x_12` x₁₂ — until you type `^` (or `_`) again; Enter, Esc, the arrows or a click elsewhere end it too. Settings → Writing in components → *Super- and subscripts stay on* |
| Typography | `--` –, `---` —, `...` …, curly quotes |

**Equations.** Type `$…$` for an inline equation, or `$$…$$` (or `\(…\)` / `\[…\]`) for a display one.
- The equation is typeset when you close it. "$5 and $10" stays text.
- Click an equation to edit it in the editor: LaTeX alongside, an Inline/Display switch, an on-screen ⌨ keyboard, and **?** for shortcuts.
- **Powers and subscripts in the editor:** `^` opens a superscript and `_` a subscript; what you type stays in it until you press the same key again (or →, or Space).
- **Wrapping a selection in the editor:** `_` subscript, `^` superscript, `/` fraction, `( [ { |` to wrap, Alt+R root, Alt+B/H/V/D bar/hat/vector/dot, Alt+T text.

**Several selections at once.** Hold **Ctrl** while you select (drag or double-click), in one component or across several. Then:
- Ctrl+B / Alt+I / Ctrl+U styles every piece;
- Ctrl+C copies them (one per line);
- Backspace removes them;
- Alt+W marks them all as one term;
- Ctrl+Enter or right-click opens the menu, which includes "Link all to a note…".

Esc, or a click without Ctrl, lets them go.

**Citations and links.**
- **Ctrl+I** cites from the Library.
- **Ctrl+Enter → N** (or L) **Bridge to a note…**: the selected words are bridged to another note (see *Node bridges*). Links made before bridges still open: they are underlined like bridged words (dashed while the note isn't written yet), with no ↗, and a double-click offers to go there or open it beside.

---

## 6. Structures: claims, evidence, barriers…

Select text, press **Ctrl+Enter**, then a letter:

| Key | Kind | Key | Kind |
|---|---|---|---|
| c | Claim | t | Takeaway |
| e | Evidence | d | Decision |
| b | Barrier | q | Question |
| r | Resolution | i | Idea |
| s | Result | v | Deviation |
| o | Observation | m | **Reminder** |
| x | **Needs investigation** | | |

The same strip has three more keys: `/` reuses an existing structure, **W** marks a term, and **L** makes a link.

- **Claims and evidence** are project records. They have a canonical wording and a stance, and evidence asks for its source.
- **Barriers and questions** stay open until resolved. They travel: **Pull in** offers them in other notes, and the review asks about them.
- **Reminder (m):**
  - flags its component for the next weekly review;
  - puts a 🔔 badge on every component connected to it, in any note;
  - click the badge to read the reminder, go to it, or mark it **Done ✓**.
- **Needs investigation (x):** something to look into. Its words are highlighted, and it stays open until you mark it **Investigated ✓**.
  - **Make one:** select words, **Ctrl+Enter → X** (or `/investigate`), or right-click a text component → **Needs investigation** (all its words).
  - **A dot** in its component's header opens it; **Investigated ✓** is there, and in the structure's own menu (Alt+click).
  - **In the Portfolio**, its note (and project) has a dot that glows in and out, with how many; point at it to read them, click one to go there.
  - **On Today** the open ones are listed above Recent notes, oldest first, with the resurfaced claim.
- **Colours** and the *text colour vs highlight* style per kind are set in **Settings → Features → Structures** (RGB picker).
- **Edit wording…** (click a structure) changes it in place. If **Settings → Features → Lock the wording after the day** is on, corrections become new records that point at the old one.
- **Lineage:** revise, split and merge keep the old wording greyed inside the new component.

---

## 7. Terms and the term lens

- **Mark a term:** select it and press **Alt+W**. In Focus mode (Ctrl+.), Ctrl+W works too.
  - Terms render bold and outlined.
  - Each term joins its project's term list; terms can be imported between projects.
- **Terms find themselves.** Once a term exists, every use of it in every note is marked automatically.
  - Matching is by whole words, any case, plurals included.
  - New writing is checked when you leave a component.
  - **⟳ Rescan terms** on the Terms page goes over everything.
  - **Unmark here** (Alt+click the term) stops the automatic mark at that spot for good.
- **Other forms.** Use **+ form** on the Terms page, or the lens → Other forms, to add other ways of writing a term. For example, *AiEW* and *AEW* for *apoptotic-induced ERK wave*.
  - Forms with capitals match only with those capitals, plus an optional plural s.
  - Other forms match any case.
  - Hovering a mark shows which form was written.
- **The term lens** (click a term) opens as **Nests**, the Atlas's shape:
  - the term is the outer sphere; its themes are inside it (a linked project's notes get a sphere of their own), each theme holds its notes, and each note holds the components that use the term as dots;
  - the other terms, people and papers those components carry orbit the note they belong to;
  - the connections between the components are drawn in the lens's inks with arrows: explicit, pulled in, via other components (dotted), suggested (dashed);
  - click a theme or a note to fly into it, the space around to fly back out; the crumbs at the top are the levels. Drag turns it, the wheel comes closer;
  - click a dot for its card: its words, its connections (a suggested one asks you to accept or dismiss it) and **Open**. Double-click a component to open it;
  - hovering an insight in the side panel lights its components on the map;
  - three scales: project, theme, experiment (one note, so the map opens in it).
- **Chain**, beside Nests in the lens bar, shows every component as a full box instead:
  - lanes by theme or note, columns by day;
  - inferred chains: claim → barrier → resolution → result;
  - terms that share a box are pulled in, in their own colours (toggle them in the side panel);
  - click a box's header to open that note. **Export chain** writes this board.
- A component inside a **region** gives its term "secondary sources": the region's other components, shown as a dashed card.

**Lit reviews aren't counted.** The Terms tab and a term's page leave out mentions in lit reviews; a term used only there isn't listed (Settings → Features → Terms → Mentions in lit reviews counts them).

### Terms in one note
- **+ Insert → Term in this note…** (or `/noteterm`) makes a term that lives in this note only. Type how it is written; add its other forms on the component (**+ another way it is written**, Enter). Forms follow the same rules as a term's other forms: with capitals they match only with those capitals.
- **Where it comes from:** **Theme**, **Project** or **Notebook** — the note's own theme or project, or everything. A scope the note doesn't have is greyed out.
- **⟳ Fetch** pulls every component there that uses one of the forms and draws them as a small Atlas in the component, in the Atlas's nests: the term is the outer sphere, its themes are inside it (its projects, when it comes from the whole notebook), the notes inside those with the components that use it as dots, and the terms and papers those components carry orbit the note they belong to. With one theme the map opens in it.
  - It is a snapshot. Nothing changes it but another **Fetch**: a component that starts using the term later is not on the map until you fetch. When you change the words or the scope, the component says so and **Fetch** lights up.
  - At most the 150 components that use it most are on the map; the line under the scopes says how many there were.
- **Flying in:** click a theme or a note to fly into it (or click a note in the side panel), the space around to fly back out; the crumbs at the top say where you are and take you back. Click a dot to focus it (a component's words, with the form lit, are in the side panel, with **Open** and **Pull in here**). Double-click a component to open it. Drag turns the map, the wheel comes closer. **⤢** opens the map on the whole window (Esc comes back); a note you fly into there is where the map in the component is too.
- **↺ Reload** brings the map back to how the last Fetch left it: on the term, nothing focused, the camera as it was. So does opening the note again.
- It is not one of the notebook's terms: it marks nothing anywhere. Only this note shows its forms, underlined in dots while it is there.

---

## 8. Connections, regions and linking

### Connections
- **Make one:** drag a component's **●** onto another component, then choose the relation:
  - **follows · leads to · caused · resolves · supports · contradicts · comments on · needs · related**;
  - or type your own words (e.g. "calibrates") and press Enter.
- **Each relation has its own colour.** A wire takes the **shortest way round**: from a side of one component to a side of the other, through the empty paper, bending only at the corners of what is in its way, leaving and arriving square-on, with rounded corners. Nothing in the way: a straight run. Wires leaving one side are spread along it in the order they head off; wires rounding the same corner are drawn a little apart. Move a component and the wires near it find their way again.
  - Only a wire that can't get through (its end boxed in) is drawn as a curve, faintly over what it crosses, lifted, so the text stays readable.
- **Click a wire** to change its type, reverse it, or delete it.
- **Quick chaining:** drop the ● on **empty paper**. Two panels open:
  - **left:** the relation (keys 1–9; Tab flips the direction);
  - **right:** what to create there (a text component or anything in + Insert).
  It's made at the drop point, connected, and ready to type.

### Regions
- **Right-click and drag** on the paper to draw a region. It snaps around the components inside; name it right away.
- **Move it** by dragging its title tab. Change its colour with ⋯ on the title.
- **Membership:** drop a component inside to add it; **Alt+drag** it out to remove it. A component belongs to one region at a time.
- **Deleting a region** keeps its components.

### Kinds of component
- **Double-click the small label** left of a component's title (it reads "Block") to make the component a **Hypothesis**, a **Question**, a **Verdict**, a **Method**, a **Meeting**, **Feedback**, a **Story**, or one of the results kinds below (or a kind of your own, Settings → Features → Structures → Kinds of component). **Iteration** in the same list makes the component's next version (see Iterations below). Standard means no kind. The component keeps its shape and fill; its header takes the kind's colour and its label the kind's name.
- **A kind says the only ways it links.** Each way is a relation, what it is with, and which way round: a Hypothesis *fuels* a question; evidence (an observation, a result, an image panel, a paper…) *supports* or *contradicts* a hypothesis; a Method *tests* it; a Verdict *resolves* it; it *predicts* a result; it *refines* another hypothesis. A Question is fuelled by a hypothesis, *leads to* a hypothesis or a method, is *answered* by a verdict, evidence or a claim. A Method *tests*, *follows* a protocol, *needs* a material, *produces* a run or evidence. A Meeting *leads to* decisions, tasks, questions; Feedback *comments on* anything and *leads to* a task. Settings → Features → Structures → Kinds of component lists every way in words; so does the kind's menu.
- **A drop goes one of those ways or not at all.** Drag a wire between two components of which one has a kind: if there is one way, it connects at once (the toast says which); if there are several, the popover offers just those (1–9, Enter takes the first — the one you used last from that kind); if there is none, nothing is made and the toast says what the kind links to — give the other component a kind, or a structure (a question mark in its text makes it a question; an observation mark makes it evidence). A wire's label menu changes it only to another of their ways. Two standard components link as they always did, any way.
- **The drop on empty paper** from a kinded component lists the kind's ways on the left (→ it does, ← done to it); the new component becomes what the way names — *fuels* from a Hypothesis makes a Question.
- **Kinds sit on top of structures.** Drag a wire and drop it on a claim, an observation or a question *inside* a component: the wire ends on that structure, not on the whole component, and the structure's hover card says what ends there. So a hypothesis stems from this observation, not from the whole meeting note.
- **The results kinds.** A **Result** is what was measured or found, with its numbers. A Method or a protocol run *produces* it; it *supports* or *contradicts* a Hypothesis, a Mechanism or a claim; it *correlates with* another Result or data; it *reveals* an Insight; it *replicates* an earlier Result; it *answers* a question; a Control *validates* it, a Caveat *qualifies* it, a Mechanism *explains* it, an image panel *illustrates* it.
  - An **Insight** is what a result means: a Result, an observation or an Anomaly *reveals* it; it *fuels* a question or a Hypothesis, *leads to* a decision, a task or a Method, *refines* an earlier Insight.
  - A **Mechanism** is a proposed explanation: it *explains* a Result, an Insight or an Anomaly and *predicts* a Result; a Method *tests* it.
  - A **Control** is the baseline that makes a result believable: it *validates* a Result or a Method.
  - An **Anomaly** is a result that doesn't fit: it *contradicts* a Hypothesis or a Mechanism, *fuels* a question, *reveals* an Insight; until a Mechanism *explains* it, the Portfolio counts it as an open barrier.
  - A **Caveat** is a limit on what a result can claim: it *qualifies* a Result, an Insight or a claim and *leads to* the Method or task that would lift it.
  - **Correlation is a link, not a kind.** *Correlates with* has no arrow. It never becomes *caused* by itself; that stays a wire you choose.
  - A Result counts as **evidence** wherever evidence is asked for (a Hypothesis, a Verdict, an aim's milestone, the Portfolio's evidence dot) and an Insight as a **takeaway**; the Synthesis gathers both (an Insight among the takeaways, a Result among the results). A component that carries a Result structure links as a result too. From a Method, the drop on empty paper offers *produces*, and the new component is a Result.
- **Your own kind** (Settings → Features → Structures → Kinds of component → + Kind): a name, then its ways one per line — `→ fuels: question` (it does) or `← supports: evidence, claim` (done to it); a relation word of your own is kept as it is.

### Stories
A **Story** is a kind of component for telling — a talk, a paper's thread, a lesson — one beat a component.
- **Complexity 1–10** in the beat's footer: how much the audience must hold at that point (1 light, 10 dense).
- **+ Whiteboard** in the footer makes a 1×1 image panel with the whiteboard already in it, right beneath the beat and wired to it (*illustrates*); click the panel to draw. Once it is there the button reads ✎ Whiteboard ↓ and opens it.
- **The ● dragged from a story onto empty paper makes the next beat** at once — a story component, wired with a bare arrow (no relation name), with the caret in it. Dropped on another component, the arrow is the one way a story links forward.
- **The arc** sits beside the first beat (a story no story leads into): complexity up, beats across (each at its number of links from the first), the line through the beats and the area beneath it — what you ask of the audience as the story goes: where it climbs, where it rests. Click a point to go to that beat. Tidy keeps room for it.

### Iterations
An **Iteration** is the next version of a component: Run 2 of a report, the figure redone, the hypothesis reworded.
- **Make one:** the component's ⋯ → **New iteration**, or Iteration in the kind label's list (double-click it), or `/iteration` with the component selected.
- **What you get:** the same component, empty, and the component now shows **one version at a time**, with all of them as **slides** in a column inside its left edge, like PowerPoint.
  - It keeps what the component has: its kind, title, size and fields. An image panel keeps its grid, a table its sheets, columns and header row (the rows empty), a plot its type, error bars and axes, a well plate its view and its key of colours (not its wells).
  - A text version is a text component like any other: the caret goes into its text, and the text editor bar comes with it.
  - An HTML page, a PDF or slides ask for the new version's file, and that file keeps its own name.
- **The slides:** each shows a small picture of its version as it looks (its words, its images; a page or a PDF by its name), with v1, v2… above it. **Click a slide** to bring that version up; the column scrolls when there are many. **+** at its foot makes the next version. With the component selected, **↑ ↓** (or ← →) go through them. Picking a version in the version tag's menu brings it up too. The component is the slides' width wider, so the text keeps its room.
- **Delete a version:** **×** on its slide, or right-click the slide → **Delete**. It goes at once and the others close up, numbered again: delete the first and the second becomes the first; with one left it is an ordinary component again. **Ctrl+Z** brings it back. With a pen hand, a touch on × does nothing (the palm).
- **One size:** resize the component and every version takes the same width (and height, for a page or a PDF).
- The version tag's menu offers **Spread out** (every version beside the one before, wired **next version**, each keeping its own size) and **Show as slides** to bring them back.
- **How it improved:** under the new version, like an image panel's caption, is the question "How did v2 improve on v1?". For an image panel, a table or a file, the caret waits there. What you write is kept with that version.
- **Which version:** each version shows **v1**, **v2**, **v3**… in its header. Click it to list every version, with how each improved, to go to one, or to make the next.
- **What talks to which version:** a component wired to one of the versions says which, in its header: **→ v1** (or **↔ v1 v3** for several).
  - The version on screen is filled; **click a number** to bring that version up.
  - Its wire goes to the component even while that version is not on screen, and its tip names the version ("Stiffness claim · v1").
  - While another version is up, a component that talks only about versions not on screen is **greyed**, its wire dotted. Select it or write in it and it is in full colour.
  - "Plot which table?" names a table's versions ("Forces · v2").
  - Settings → Features → **Links to a version** turns this off; **Grey out what talks to another version** keeps the v-numbers without the greying.
- `/collection iteration` shows every version in the Atlas.
- **Troubleshooting** is a component kind made for this: set it on an empty component and it starts with **Problem / Tried / Outcome**; each attempt is a new version, its slide named "attempt 2" (**+** under the slides for the next). It resolves a barrier and leads to a resolution, a decision or a method.

### Several at once
Select components with the lasso or Ctrl+click and their bar offers, besides Copy, Duplicate and Delete. The bar is one row and sits where it covers no other component: under them, else beside them, else above. A Ctrl+click on a component's text selects it without leaving the caret there.
- **Region** around them · **Move to…** another note (a small note stays behind: "Moved to …", linked to them) · **Bridge to…** another note (a bridge each, with one reason for all) · **Tidy ▾** (align left, stack, grid) · **Connect all…** to one component you pick, with one relation · **Make them…** all a claim, a barrier, a question… (each one, whole) · **Fold / Unfold**.
- **One drop wires them all:** drag a wire from the socket of any selected component onto another; the relation you choose makes a wire from every selected one.

### Node bridges
A **bridge** is a component, or some words of one, shown in another note: live (as the original changes, so does the bridge), with a caption under it saying **why** it was bridged there.
- **Make one:**
  - **Copy and paste:** words copied inside a component, or components copied with Ctrl+C, pasted on another note become bridges. On their own note, or with **Ctrl+Shift+V**, they are copies.
  - **Words:** select them, then **Ctrl+Enter → N** (*Bridge to a note…*), the editing bar's **Bridge to a note**, or right-click the selection.
  - **Any component** (an image panel, an HTML page, a PDF, a table, text…): right-click it, or ⋯, → **Bridge to another note…**.
  - **`/bridge <component> <note> [why]`** in the bar; typed in a component, the component is that one.
  - The selection bar's **Bridge to…** (several at once), or drag a component into another pane.
  - Picking the note asks why: the answer is the caption. Leave it empty and say it later.
- **In the note it went to:** its kind reads **bridge**, its left edge is green, and a green band at its top says where it comes from: **Bridged from** (or **Passage from**) **the note**, in bold (click it to go to the component there; Alt+click, or ↗, opens it beside), the component, the project and the day. A pulled-in structure has the same band (**Pulled from**), in its kind's colour. The caption under it (*Why is it bridged here?*) pulses when it arrives. Click it to write; Enter keeps it.
- **In its own note:** the bridged words are **underlined in green**, and the component is green too: a **green right edge** (its bridges go out to the right, like the circles at the note's edge) and a green **bridged to <note>** chip under it. **Double-click** the underline, or click the chip: **Go to the note** it is bridged to, or **Open it beside this note**. Bridged to several notes, the menu lists each, with its reason.
- **The colour:** Settings → Features → **Bridges** (green by default).
- **At a note's edges:** each note it is bridged with is a circle in the faded margin. **Left:** the notes what is bridged or pulled into this note comes from. **Right:** the notes its components are bridged (or pulled) to. The number is how many; a dashed ring means structures pulled in only. A circle sits level with its component and moves with the paper; when the component is out of view it waits at the top or bottom.
  - **Point at one:** the note's name, and a thread to each of its components. **Click:** go there, landing on the bridge (in a split, in that pane). **Alt+click:** open it beside. **Right-click:** choose which bridge to land on. On a touchscreen: tap to see it, tap again to go.
  - In a window they are half-moons, half under the edge. In full screen they are beads, a little inside it, since the screen's edge pans the note there.
- **The bridge bar** (under the tabs): it opens when you cross a bridge — a circle, *Go to* on an underline, the note in a bridge's band — and in a note of your three most-used bridges.
  - **The trail:** the notes you crossed to, on a line, with the way you crossed between each (→ to where it went, ← back to where it came from). ‹ › walk it; click a note to go there.
  - **Most used:** the three pairs of notes you cross between most, counted over two weeks (from Monday 9 November 2026, starting again every other Monday), the same on all your devices.
  - Going to another tab closes it; **Alt+←** or **Alt+→** back to a note of the trail brings it back. **×** closes it until tomorrow. Settings → Features → **Bridge bar** turns it off.
- Bridges replace *Link to a note*, *Embed in another note* and *Pull into*. Links made before still work, underlined the same way. Structures pulled in (a barrier, a claim) are as before.

### Linking by hand
- **The relation you used last comes first.** On a drop, the popover offers first (lit) the relation you last used from that kind of component; Enter with nothing typed takes it.
- **Pen dumbbell:** draw a line with a small circle at each end. The two ink components nearest the circles are connected, and you pick the type.
- **Across notes:** with notes side by side, drag a ● into the other pane.
  - Drop it on a component there to connect them.
  - Drop it on that note's empty paper to pick one of its components.
- **One image of a panel:** each image has its own ● at its bottom edge, so a wire can leave from that image only.
- **Bridge into another note** (side by side):
  - Drag a component into the other pane, or press and hold a highlight with the pen and drag it.
  - It's bridged **live**: it follows the original. Dropped onto a component, the two are also connected.
  - Bridged widgets (image panels, plates, PDFs…) show the real thing, with the band naming the note they are bridged from.
  - A labelled image of a panel (a result, evidence…), or a whole panel labelled, pulled in as a structure shows its picture (the image as cropped there, or the panel) above its label and words. Edit it where it lives.
  - Hold **Alt** while dragging to **move** the component instead of bridging it.
- **A note inside a note:** **+ Insert → A note…** places a card with the note's title, location and synthesis. You can highlight one of its components on the card.

### Moving components to another note
⋯ → **Move to another note…** picks the destination. "Take other components along" moves several at once; a region's ⋯ moves the whole region.
- Everything goes along: earlier versions, structures, terms, stamps and logged time.
- Connections to components that stay behind are asked about one by one: keep each as a cross-note connection, or drop it.
- Protocols, runs and timers can't be moved.

---

## 9. Experiments, protocols and runs

### Experiment stages
**+ Experiment** asks for a project, theme, name and date, then creates the **Planning** note.
- **Next: Run** (bottom right of the canvas) creates the next stage: **Planning → Run → Analysis → Synthesis**.
  - Once a stage exists, the button reads **Open …** instead.
  - Ctrl+click opens the stage beside the current note.
- The note's header shows the stage strip; click a stage to go there.
- **Run a protocol** (at creation) lays that protocol out in the Run note.
- **Iterate:** Next from a finished Synthesis, or the ▾ menu, makes "…, run N", linked to its parent.

### Synthesis
The last stage of an experiment is its **Synthesis**: one note in the project that holds what the experiment established. The process lives in Planning, Run and Analysis; the Synthesis gathers it.
- **Gathered on its own** when the note is made (Next from the Analysis): every **claim, evidence, result, takeaway, barrier and resolution** of the experiment's notes is pulled in as a reference, in a column per kind (no heading component — only the things themselves); what each stage's note "adds up to" comes along as a component. Nothing is copied: a reference points at the original and follows it.
- **⟲ Gather** (the dock) pulls in what the notes have gained since.
- **☰ The rest** (the dock) opens a scrollable panel of every other component of the experiment, by stage, each with **Pull in**, so you can bring anything else across. Then build and rearrange the note as you like.
- A Reflection note made before is a Synthesis too: open it and press ⟲ Gather.
- **A synthesis of any notes**, outside an experiment: `/synthesis`, or **A synthesis of this note and others…** in a note's ⋯ menu. Pick the notes one after another (Cancel when done); a Synthesis note is made in the first note's project and gathers them as above. Only what is **marked** in them comes in: a takeaway marked in two lines of a long component arrives as that takeaway alone, not the component around it.
- **± Notes** (the dock, or the Synthesis note's ⋯ menu) lists the notes it synthesizes: **+ Add notes…** brings more in and gathers them; click one to take it out of the list (what it already gave stays). An experiment's Synthesis can take more notes this way too.
- In a note with the lab's pills the dock is hidden: ± Notes, ⟲ Gather and ☰ The rest are in the note's ⋯ menu as well.
- **Notes to synthesize:** every Synthesis note has a component that lists the notes it synthesizes (an experiment's are marked "the experiment"), with **+ Add notes…**, **⟲ Gather**, and × to take one out. A new Synthesis note opens with it, asking which notes you would like to synthesize, and so does a note whose type you change to Synthesis, at once.
- **Flag for synthesis:** a component → right-click → **Flag for synthesis** (the whole component), or select components and type **/synthesize** (it asks which Synthesis note); words → select them, **Ctrl+Enter → F** (a live excerpt of just those words). Only the thing itself comes in — no component saying what it is; with more than one Synthesis to go to, it asks which. Settings → Features → Flag for synthesis.
- **Lit reviews give only what you flag.** Their claims, evidence, results and takeaways are not gathered, and ☰ The rest leaves them out: flag what should come in.

### Protocols
A protocol is one box, with its steps on a rail.
- **Drafts:** a new protocol is a draft with a pulsing yellow light.
  - Click the light to **register** it under a project and theme. That creates a protocol note and leaves a run in its place.
  - **Keep it in this note** leaves it local but still runnable and searchable.
- **Editing steps:**
  - Steps change only on the protocol note.
  - Changing a step that runs already used logs an **iteration** (edit, split or add), and you're asked what prompted it.
  - A magenta dot shows the history; runs keep their old wording and show "revised since".
- **The protocol note:** each step shows a white circle with its lifetime count of observations. Hover it for the list.

### Runs
- **Run timer widget:** ▶ start. The current step is highlighted with a green ✓; click ✓ to complete it, and its time is recorded. There are pause, stop and a progress bar.
- **Observations:** the dot on a step's right border adds an observation, barrier, deviation, result or question. It appears as a small box beside the protocol, timer-stamped.
- **Temporary steps:** **+ temporary step** adds a step for this run only. ⋯ → **Skip this step in this run** leaves a step out.
- **Update the protocol…** (end of the run): choose which temporary steps to add (wording and position) and which skipped steps to retire. Give a reason and the connections; each change is logged as an iteration.
- **Run again** starts a fresh run of a local protocol and keeps the last one on record.

---

## 10. + Insert: everything that can go in a note

The list puts the rows made for this note's type first, then the ones you inserted last, then the rest.

Open it with the ＋ **Quick cast** → **⋯** (everything that can go in this note), or right-click the paper → **Insert…**, which places the item at that spot. The bolt on a row puts it in your Quick cast.

| Insert | What you get |
|---|---|
| **Component** | A text box. |
| **Well plate** | 1 (single well/dish), 6, 12, 24, 48, 96 or 384 wells. **Colour mode** (colour + legend) or **Image mode** (images cropped to each well's circle). |
| **Well plate from the plan** | The Planning note's plates carried into the Run: colours and legend kept, notes and images fresh. |
| **Protocol / Run a protocol** | §9. |
| **Image panel…** | A grid of images (1×1 … 4×1 or custom). Rows share one height. |
| **Calculator** | Also via the **Calculator** button at the top right of every canvas. |
| **Equation** | Also via **∑ Equation**. An equation box with a legend of its terms. |
| **HTML file…** | An exported plot, report or page, sandboxed. |
| **Website…** | A web page saved in the note as it is now, kept even if the site goes away (see Websites, below). |
| **PDF…** | Pages drawn by the app; text is selectable and searchable. |
| **Slides (PowerPoint)…** | One picture per slide, with speaker notes. Needs PowerPoint on Windows. |
| **Recording** | Microphone + transcript (§18). |
| **Task** | §13. |
| **Deadline or meeting…** | A reminder linked to this note. |
| **Live view…** | A live query (§16). |
| **Material… / New material…** | A material card (§15). |
| **A note…** | A note card (§8). |
| **Pull in…** | Unresolved barriers, any structure or any component from elsewhere. |
| **Term in this note…** | A term that lives in this note, pulled from its theme, its project or the notebook as a small Atlas of nests (§7). |

### Working with plates
- **Select wells:** drag across them, click a row or column header, Shift+click one well, or Shift+drag to add a range.
- **Fill the selection:** pick a colour, write a note, or add images/videos to every selected well at once.
- **Well notes** hang outside the wells. "Notes on hover" hides them until you hover.
- **Open a well** (click it) to see the full image or video, its notes and colour, and a minimap of the plate (arrow keys move between wells).
- **Timelapse:** several images in one well play as a timelapse. Hovering the plate plays its videos and timelapses.

### Image panels
- **Crop:** click an image. Draw any rectangle, or use Free / 1:1 / 4:3 / 3:4 / 16:9. ← ↑ → ↓ go to the other images, keeping each crop.
- **Rearrange:** drag an image onto another to swap them, or drop a file on a cell.
- **Between panels:** drag an image onto a cell of another panel. On an empty cell it moves there; on an image the two change panels. It takes its caption, crop, label and connections with it.
  - When the panel it leaves has no image left, its **caption for the whole panel** doesn't move by itself. A dialog shows both captions: choose which one the panel keeps, and whether the other **becomes a text component** (under the panel, with its terms and structures) or **is deleted**. **Leave them as they are** changes nothing.
  - The empty panel then goes, and its connections move to the panel the image went to. It stays, empty, when the whole panel is labelled, ink is glued to it, or it is bridged into another note.
  - **Ctrl+Z** undoes the caption choice, and again the move.
  - Settings → Features → Figures & decks → **When a dragged image leaves its panel empty** can skip the dialog: this panel keeps its caption (or takes the other when it has none), and the other becomes a text component.
- **Grid:** the **2×2 ▾** button changes the grid and turns letters on or off.
- **Labels:** each image has a letter, a caption and **+ label** (make it a structure). ⋯ → **Label the whole panel as…** does the same for the whole panel.
- **⤢** maximises the panel. Resize it from the corner grip.

### Calculator
- **Typing:** it reads the keyboard. ← → move, ↑ ↓ recall earlier lines, Esc clears.
- **Enter** files the line. The next line starts with `ans`; type an operator to continue, or a number to start fresh.
- **Click an earlier line** to change it; every later line that uses `ans` is worked out again. **= result** inserts that value.
- **Tabs:**
  - Scientific;
  - Functions (inverse/hyperbolic trig, log base, nCr…);
  - Constants (N_A, k_B, R, F, c, h…);
  - Stats & lab: `mean`, `sd`, `sem`, `cv`, `dilute(C1,V1,C2)`, `molar(g, MW, L)`.
- **DEG/RAD** switch.

### Equations
- **Legend:** each term gets a name and unit.
- **Register…** shares the equation everywhere: edit it once and every note updates. **Unlink from the registry** keeps a private copy.
- **Capture one from a paper:** in the Library's reader, **∑ Capture equation**, then draw a box round the equation on the page. Check it in the editor against the snip (on the lab's site it is read for you; otherwise type it), name it, and it is registered, with its paper and page. The reader's side panel lists the equations registered from that paper.
- **∑ Equation → Registered equation…** shows where each came from: a paper (and page), or the lab library.
- **On the lab's site,** the equations you or the lab capture in the website's paper reader arrive among your registered equations by themselves (read-only: one goes into a note as a copy you can edit).
- **🖩 Solve in calculator** (or wire the equation to a calculator):
  - type the values you know and the rest are solved;
  - wire several equations that share terms to solve them as a system;
  - **Rearrange for…** shows the equation solved for one term.

### PDF and HTML pages
- **Viewing:**
  - PDF: **Pages** scrolls through them; **One at a time** pages with ‹ › (or ← →).
  - ⤢ maximise, ↗ open in a new tab, Replace, and resize from the corner.
  - **A link to a place in the page** (a contents list, "back to top", a figure reference) scrolls the page there, on the note and maximised. The place is outlined a moment, and a folded section around it opens.
- **Quoting:**
  - **Select text** in a PDF or HTML page (mouse or pen) and pick from the menu: a **structure** (letter keys), a plain highlight colour, **❝ Quote here**, or **Connect to…**.
  - A quote becomes a component beside the file with "❝ from file, p. N"; click that line to scroll back to the passage.
  - **Ctrl+Enter** on a selection quotes it and asks for its kind.
- **Maximised** (⤢ / ⛶), a PDF or HTML page works like a paper in the reader:
  - a side panel lists its highlights, with notes and search;
  - the pen highlights whole words.
- **The References Map:** in a PDF you read (maximised, beside the note, or in the Library's reader), rest the pointer on a citation for a second and a card shows the paper it points to (author, year, title, journal, DOI, whether it is in your Library). Click the citation to go to that reference at the end of the paper; **‹ Back to where you were** (or Esc) returns you.
  - The side panel's **References Map** lists every reference, numbered as in the paper, with how often it is cited: hover a row to light its citations, click it to go to the reference, **×n** to its first citation.
  - It uses the PDF's own links when it has them. In older papers without links it finds the citations in the text (superscript numbers, [12], (12), Smith et al. 2014); the journal says which style to expect. Settings → References Map: the delay, links only, or off.
- **Writing on an HTML page:** in pen mode (the ✎ pill on pen or highlighter) the pen writes on the page itself — on the paper, maximised and beside the note; the eraser (or the pen's back) takes strokes away. The ink stays with the page, pinned to what it was written on. In pan mode the pen selects text for quotes, as before.
  - While the pen writes, a finger scrolls the page. A palm resting on it does nothing.
  - **The ✎ pill comes with the page.** When an HTML page fills the window (maximised, or beside the note at full screen), the note's ✎ pill sits over the page, inside it. Switch to **Move** to scroll and select text, or back to **Pen** to write, without leaving the page.
- **Reading an HTML page beside the note:** the book on the page's card (next to ⛶), or **◧ Beside** on the maximised page, puts the page in half the window and the note in the other half, as for a PDF.
  - Its bar has **✎ Note**, **Export ink labels**, **Highlights**, ⇄ (the other side), ⤢ (full screen) and **Close**.
  - The card in the note says "Reading beside the note" until you close it. Leave the note and it closes; come back and it is there again.
  - **Export ink labels** (the page's ⋯, or the maximised page's bar): ink written close together is one label. For each, you crop the part of the page around it; out comes an image panel of that crop with the ink on it, connected to the page ("cropped from"). The label leaves the page; Ctrl+Z undoes.
- **Snapping a figure, a table or an equation** out of a PDF or an HTML page:
  - Point at it: it is outlined, with **＋ Figure 2**, **＋ Table** or **＋ Equation 3** on it (on an HTML page, **＋ Figure · its title**). Click it and it becomes an image panel on top of the file, over the place it came from when the card shows it; drag it where you want it. Its label is the figure's title, its text the caption, and "from <file>" takes you back to it.
  - **The scissors:** on the PDF's bar; for an HTML page, **Snip figure** in its card's header, **Snip** on the maximised page's bar, and in the bar when it is read beside the note. Every figure is outlined: click one, or drag a box round anything and choose **Picture** or **Equation**. Esc or the scissors again ends it.
  - On an HTML page a snip ends clip mode, and a snip made in the maximised page brings you back to the note, where the new panel is. (An equation brings you back once you press Done in the equation editor.)
  - On an HTML page a figure is a chart (SVG or canvas), a picture, a table or a `<figure>`, with its legend. Its heading becomes the label and its caption the text. A page that draws its charts with its own scripts (an exported report or plot) works once they are drawn. A display equation written with KaTeX goes into the equation editor as its own LaTeX.
  - An equation becomes an equation component, checked by you first. On the website it is read into LaTeX for you; on the desktop you type it against the snip.

### Websites
- **+ Insert → Website…** (or `/website`) asks for an address. The page is saved **once, as it is now**, in your notebook folder: its text, styles, pictures and fonts in one file, with the site's scripts and frames left out. It becomes a page component like an HTML page (quoting, snips and ink labels work the same). An address that is a PDF becomes a PDF component.
- **The site is never visited again.** Opening the note shows the saved copy, and the copy is not allowed to load anything from the internet. If the site changes or goes away, the note still shows the page as it was when you saved it.
- **The strip under the header** says when and from where it was saved. **↗ Live page** opens the site in your browser, only when you click it. **⟳ Capture again** saves the page anew as the next version, shown with the earlier copy as a slide beside it, kept beneath.
- **Where it works:** from an address, on the computer that runs the app and the devices paired with it (the computer fetches the page); a page saved on the computer reaches the website with the sync.
- **A site that keeps the app out** (most journals answer a program with "403", "429" or a check for robots): the link **opens in your own browser** on the computer, and a card waits in the corner of the note. If the site asks whether you are a person, or to sign in, answer it there; then press **Ctrl+S** and save it as **"Webpage, Single File"**. The page comes into the note **by itself** (the computer finds the file in Downloads, Desktop or Documents) and the card goes; × on the card stops waiting. The app never steers your browser: it only reads the file you saved, which stays where you saved it. The same when **⟳ Capture again** is refused: the saved page is the next version. Chrome or Edge (Firefox does not save a page as one file).
- **A page saved in your browser** works everywhere, the lab website too, and is the way for sites that let only a person at a browser in (most journals answer a program with "403", "429" or a check for robots; the app says so). Open the page in Chrome or Edge, press **Ctrl+S** and save it as **"Webpage, Single File"** (an `.mhtml` file), then **drop that file on the note**, paste it, or choose it under **+ Insert → Website… → Add a page saved in the browser**. It becomes the same component, as you saw it (signed in, past the cookie banner), with its pictures, styles and fonts inside it and nothing of the site's that runs; the strip says "in the browser". Dropped on a website component, it becomes that component's next version.
- **Files dropped on a note** become what they are, as when you paste them: pictures (one image panel), PDFs, HTML pages, spreadsheets, slides, saved pages.
- Pages built by scripts in the browser come as the HTML the site sends, which can be bare for some sites.
- `/collection website` shows every saved page in the Atlas.

### Slides
- **Browse:** ‹ › or ← → (with the mouse over the deck) go slide by slide. **Grid** shows them all.
- **Image panel…** makes a panel from the slides you tick.
- Slide text and speaker notes are searchable.

---

## 11. Time: timers, time entries, focus sessions

### Timers
- **⏱ Timer** (top right of a note's canvas) starts, pauses or resumes that note's timer.
- **Head start:** ▾ → **Start with a head start…** accepts `20`, `1h10`, `1:30` or `45s`. On a running timer, ＋ adds a head start.
- **The floating card** (bottom left, on every page) shows each running timer:
  - ❚❚ pause / ▶ resume;
  - ✓ complete;
  - ↻ iterate (log this timer and start #2, #3…);
  - ✕ cancel (logs nothing);
  - – collapses the card.
- **Two timers at once:** each note can run its own timer. Overlapping time is counted once and reported as multitask.

### What gets the time
- A running timer puts a **dashed timer box** on the canvas, "awaiting a tag".
- **Tag it** by dragging a wire from its ● to the components it timed, or to a **region's name tab**.
- **Complete it:**
  - with one tag, the time is logged to that component (a teal pill);
  - with several tags, type each one's share (`90`, `1h30`, `1:30`); **Log split** unlocks when the shares add up.

### Time entries
- **⋯ → Time entries…** edits a note's sessions: start, end, duration and day. You can also delete an entry.
- **⋯ (beside the note's title) → Log time…** adds manual time. Any component can carry a manual duration.
- The app also handles:
  - open entries;
  - a 4 h cap, with recovery;
  - an idle prompt;
  - splitting time at midnight;
  - days with no measurement, which show as gaps rather than zeros.

### Focus sessions (◎)
- **Start:** choose 15 min – 2 h (or any length). The app goes full screen with the keyboard locked to it, a white frame and a countdown.
- **No early exit:** a session can't be ended early from the app. If full screen is left, a cover asks you to return.
- **Logging:** exits are counted, and the session is logged in the day note when it ends.
- Ctrl+W marks terms while in Focus.

---

## 12. Today, day notes and capture

- **Today** shows:
  - the **timeline** of everything written today, in any note, including backdated entries and edits (marked "entered for…" / "edited · from…");
  - **Coming up** (next 7 days);
  - chores;
  - **Needs investigation**, above Recent notes: the open structures of that kind, oldest first, and with them the **resurfaced** card.
- **The resurfaced card** is one claim or question older than two weeks. Answer it with Still holds / Explore lane / Answered / Contest / Another.
- **Capture** (✎, **Ctrl+Shift+Space**, or the Capture box) adds a timestamped entry to **today's day note**. You can give it a kind: observation, idea, question, barrier, reminder or result.
- **Day notes** (one per date) also show time recorded, notes touched, chores and what's due.
- **Filing never moves an entry.**
  - ⋯ → **File to a component…** creates a structure there that points back to the entry.
  - **Assign to a theme…** tags the entry with a theme.
- **Recurring chores** (Settings → Features): every N days or on chosen weekdays. They're reminders, not tasks.

---

## 13. Tasks and reminders

### Tasks
- **Add one:** + Insert → **Task**, or **+ Add a task** on the Tasks tab or a project page.
- **What a task has:**
  - a tick box and text;
  - **⏰ due** (date, time or all day; quick Today / Tomorrow / Next week);
  - priority (▲ High / Normal / ▽ Low);
  - repeat (daily / weekly / monthly);
  - **+ subtask**.
- **Due time = reminder:** a dated task appears in 🔔 and alerts like any reminder.
- **Ticking a task done** logs it in three places: on the task (struck through, with the time), as "✓ Done: …" in that day's day note, and in **Activity → Done**. Untick it to reopen; the log entry is removed.
- **Repeating tasks** log each occurrence and move to their next time.

### Reminders (🔔)
- **Types:** deadline (can be all-day), meeting (end time + place/attendees), or reminder.
- **Options:** alert lead (none, at the time, or minutes/hours/days before), repeat, project or theme, linked note.
- **Alerts** pop up with **Meeting note / Snooze 10 min / Done**, and as system notifications when the app is in the background (if allowed).
- **Meeting note** opens or creates that meeting's note on its day.
- **Where reminders show:** the Reminders page (Ctrl+P → Reminders), Today, the day note, live views, and `Reminders.md` in your notebook folder.

---

## 14. Library, papers and the reader

### Adding references
- **DOI lookup** (cached), or paste **BibTeX / RIS / CSL-JSON** offline. On the lab's Library (the website and the installed app) both are on the page too.
- Citation display (title, author–year or numbered) is set per note.
- **+ PDF** attaches a paper's PDF; **📄 Read** opens it in the reader.
- **Authors are terms.** Every author of a paper in the library becomes a term of its own kind (a person, with their papers), and their name is marked in your text like any term, so Terms shows where they come up.

### Shelves and foci
- **A focus** is a set of papers (a paper can be in several); **a shelf** holds foci. For example, the focus *R-PE Photobleaching Kinetics* on the shelf *Confocal Optics*. (They were called library themes and groups; nothing in them changed.)
- The tree left of the list: **All papers**, **In no focus**, a shelf (every paper in its foci) or one focus filters the list. **+ Shelf**, **+ Focus**, and each one's ⋯ (rename, move to a shelf, delete) are there.
- On a paper, its foci show as chips; **＋ Focus** puts it in one or makes a new one. Papers can also be dragged onto a focus in the tree.
- **Import from RM** (the lab's Library) brings your RM groups and the lab's shared ones: each becomes a focus, on the shelf **My RM groups** or **Lab groups**. Move them to other shelves afterwards; an import again brings them up to date where you put them. RM's smart groups are saved searches, so they stay in RM.

### Highlighting
- **The reader's panel** has chips: **Mine** (this note's highlights), **RM** (the lab's, on a lab paper), **Notes** (the notes written under highlights). Switch any off to see the rest.
- **With the mouse:** select text, then pick a colour, or press Ctrl+B (or your structure key) and a letter to make it a claim, evidence, barrier…. The source (paper and page) is filled in.
- **Notes on a paper:** a paper opens on its own. The note button under the highlighter’s opens a small canvas beside it, its pills expanded below; double-click there to write. Drag a component, or its circle, onto a highlight to link the two. In the note, all of it is a region named after the paper, with the paper in it; **Read** on its title goes back. Send the region to another note and it takes in what you add later. The square on the tab row shows the whole note beside the paper. Settings → Reading → Note canvas beside a paper.
- **With the pen,** the pen *is* a highlighter that takes whole words, from the first word touched to the last.
  - The highlight is saved in the last colour you used.
  - A small bar offers colours, **Make it…**, **Note** and **Undo**.
  - The back of the pen erases highlights.
- **Where highlights go:** each highlight is a component on the paper's **Reading:** note, anchored by quote and page. Its 📄 p. N chip reopens the reader at that page.
- **Notes on highlights:** **Add a note…** creates a component wired "comments on" to the highlight.
- **Evidence goes to** picks the project that new claims and evidence belong to.

### Searching papers
- **Ctrl+F** in the reader lists results in this order: highlights, then your notes and structures, then the paper's text. Each shows its page.
- **Enter / Shift+Enter** step through text matches.
- Searching a term also finds its other forms.
- **All papers** searches every PDF in the library.

### The lab's Library: Pull and Push
- **The lab's papers** come from RM and are listed first; **In your notebook** lists the papers you added (by DOI or a pasted citation, here or on your computer).
- **Pull into my notebook** (a lab paper with a PDF in RM) downloads its PDF into your notebook. **Read here** then opens it in this app's reader, with your own highlights, on the website and offline on your computer. **Read in RM** still opens RM's reader.
- **Push to RM** sends one of your papers to the lab's library now, with its PDF when it has one (attach it with **+ PDF**). Your papers also go up on their own with the next sync, without their PDF; **Send the PDF to RM** sends the PDF afterwards, when RM has none of that paper. A paper RM already has (same DOI, or same title and year) is not added twice.

### The lab's papers on the desktop
- **Read** on a lab paper (the paper card, one of its highlights, the card's ⋯ menu, a collection, or the paper's page in the Library) opens it in this app's reader, beside the note. On the website it opens in RM's reader instead.
  - The first time, the PDF comes from RM into a PDF card beside the paper card. It stays there: the next **Read** opens that card, and another note reuses the same file, so it works offline afterwards.
  - With no note open (the Library), the paper's **Reading:** note opens with the reader beside it.
- **Your highlights from RM** (and the lab's) are marked on the pages in RM's colours, underlined so they stand apart from your quotes. The reader's side panel lists them under **From RM**; click one to go there. A highlight clicked on the paper card opens the paper at that highlight.
- What you highlight in this reader is a quote in the note, as in any PDF. It stays in Scientia and does not go to RM.
- **Open in RM** still opens the paper's page on the lab site. So does **Read** when RM has no PDF of the paper yet, or the computer can't reach the lab; a message says why.

---

## 15. Data, materials and provenance

### Data: a tree in the component that used it
The data an experiment used is logged in its component, as a tree of folders and files. Your raw files stay where they are: nothing is copied.
- **Log it:**
  - ⋯ → **Log data…** → **Add a folder…** or **Add files…**;
  - type **/data** in the component (from the navigation bar with no component chosen, /data makes a component labelled "Data");
  - or drop files and folders from Explorer or Finder: on a component's tree, or on any component with **Alt** held. A folder dropped anywhere on a component goes into its tree; a folder dropped on the paper makes a "Data" component there. Files alone dropped on the paper are placed as before (images, PDFs, pages).
- **The tree:** folders and files, indented, with sizes and dates; each folder shows how many files it holds and their size.
  - Click a folder to fold or unfold it. A folder you log shows its first level, and the folders inside it start folded (Settings → Data tree: or only its name).
  - A folder with more than 12 entries shows 12 and **+ n more**.
  - Rest on a row for its full path. **×** takes it out of the tree (Ctrl+Z brings it back).
- **What it records:** names, places, sizes and modified dates, up to 1,500 entries and six folders deep. It is part of the note, so it syncs.
- **Checking again:**
  - On a computer whose browser can keep the folder (Chrome, Edge), **⟳ Rescan** reads it again and marks what is **new**, **changed** or **gone**. **Accept** makes the tree the folder as it is now. After a restart the browser asks once for read access.
  - On other devices (an iPad, Safari) the tree is as it was logged, and says so.
- **The Data tab is gone (V4.28).** The datasets bound to a component (⋯ → Data, materials & code…, or a dataset's "produced by" step) came into that component's tree, on the computer that registered them. The old page, with its folders, rescans and fingerprints, still opens with **/datasets**.

### Materials
**+ New material** asks for a name, a kind and whether it was made here or bought. It opens as a compact **material sheet**:
- **Fields per kind:** cell line (passage, medium, mycoplasma…), antibody (target, host, dilution…), gel batch (stiffness, acrylamide:bis…), reagent, medium, plasmid, chemical, instrument.
- **Source:** made here (when, who, auto batch number) or bought (supplier, catalogue no., lot, expiry).
- **Ingredients** (typing another material's name links it and fills in its lot), and a **Method** box.
- **Log:** one line per event (thawed, aliquoted, passaged…). "passaged" bumps the passage number.
- **Used in** lists the notes and barriers that involve this material.
- **Make another batch / Next passage** copies the recipe into a new, linked record.
- **On a note:** + Insert → **Material…** places a card. "used 2 coverslips" typed on the card is logged on the material.
- **The Materials tab** groups materials by kind and lot, and marks a lot with twice its kind's rate of barriers as "clusters here".

### Provenance
- ⋯ → **Data, materials & code…** binds a component to datasets, materials, upstream components ("made from") and a code version.
- ⋯ → **Export provenance…** writes the chain (figure ← analysis ← dataset ← experiment step, with materials at each step) as read-only HTML.
- The **Terms** maps show what the wiring says about a term. (Notes no longer have a provenance panel.)

---

## 16. Live views and the spatial canvas

### Live views (+ Insert → Live view…)
A view is a saved query that updates as your notes change.
- **Sources:** structures, components (header fields as `f.<key>`), notes, sessions, aim milestones, datasets, materials, day entries, reminders.
- **Conditions:** is, is not, contains, > <, empty, within N days, older than N days, this week, or any formula.
  - `$here.theme`, `$here.project` and `$today` make a view relative to the note it sits in.
- **Layouts:**
  - **Table** (sort, group);
  - **Board** (drag cards to change a status or field);
  - **Calendar**;
  - **Timeline**.
- **Formulas** use a small built-in language: `+ - * / % ^`, comparisons, `and or not`, `c ? a : b`, `if round min max days now contains lower len`. Example: `round(minutes / 60, 1)`.
- **Edit view…** changes everything. **Save as a reusable view** keeps it for other notes. Nine presets are available to start from.

### Spatial canvas (Settings → Features)
- A free board of **references**: components, structures, library entries, datasets, groups. Their text is always current.
- An edge drawn between two components is a real connection; other edges stay on the canvas.
- **JSON Canvas** exports the board for Obsidian.

---

## 17. Pen, touch and handwriting

### The hand, the pen and the view
- **Pen settings follow the hand.** Choosing Pen or Highlighter on the ✎ pill opens the pen settings (colours, widths, eraser, fill, pressure); Move, Zoom or Lasso closes them. With the pill expanded, the settings sit beside it.
- **Pen zooms in.** Switching to Pen or Highlighter goes to 200 % if the note was under it; leaving them comes back to 100 % (only if that switch changed it).
- **P** switches to Move (outside a text). `/pen`, `/hl`, `/lasso`, `/erase` and `/pan` do the rest.
- **The edge pans — in full screen.** In Move, with the mouse or a hovering pen (not fingers), and only in full screen (Focus mode, **Ctrl+.**, or the browser's own **F11**), where the note's edges are the screen's. Rest the pointer at the screen's very edge: after a moment the note pans that way, easing in. Push the mouse on and it goes faster; hold still and the speed holds; move off the edge and it stops at once. A flick to the edge, or overshooting a button there, moves nothing. A dashed line shows on the edge as the pointer comes near, and a band along it tints as the speed rises. In a window the edges do nothing (drag with the Move hand, or use the wheel).
  - At the screen's edge the cursor itself stops, and a browser hears nothing more from it. The desktop app asks Windows how far the mouse itself keeps moving, so pushing on still speeds the pan up (onto another screen too).
  - On the website, or with the pen, nothing past the screen's edge can be read. There the speed rises for as long as the pointer stays at the edge.
  - Not over the pills, the ink bar, the dock or the other controls.
- **Zoom** reaches 1 % (⊕, Ctrl+scroll, `/zoom 1`); below 10 % the components show as flat tiles.
- **The pen's button** (desktop). The Slim Pen's tail button is a Windows setting (it opens OneNote by default). Settings → Features → Pen & touch shortcuts shows the steps: Windows Settings → Pen & Windows Ink → Pen shortcut button → "Launch a classic app" → the app folder's `pen-button\ScientiaPen.exe` (the installer builds it; `pen-button\Build ScientiaPen.cmd` does if it is missing). Then one press switches to the pen, and a press in Pen goes to the other mode, what a double tap on ✎ does. The switch follows the press at once: the helper speaks to the app on this computer over one plain connection (it used to go through Windows' web client, whose first request after a start looked for a proxy for up to a minute), and the app's waiting request is woken by the press itself. If presses still lag, run `pen-button\Build ScientiaPen.cmd` once to rebuild the helper.
- **Esc** puts the navigation bar to sleep first, then closes a popover; dialogs, the maximised views and the reader's full screen answer their own Esc.

### Fingers (iPad, Surface, any touch screen)
- **Drag** pans the paper, even over components. **Pinch** zooms.
- **Tap** selects a component; tap its text to type. **Press and hold** (½ s) to drag a component.
- **Two-finger tap = undo; three-finger tap = redo.**
  - On Windows, first switch off Settings → Bluetooth & devices → Touch → "Three- and four-finger touch gestures".
- **Not your palm:** two or three fingers count (pinch, the taps) only when they are a clear gap apart, about 1.5 cm. A palm — a wide contact, contacts close together, or a hand on the glass while the pen is near or just lifted — pans, zooms, undoes nothing, and a pen coming near stops a finger pan. (Add `#touchlog` to the address to see each contact's size and the gaps.)

### The pen and the ink bar
- **The pen writes ink** the way the lab's whiteboard does: a smooth line through every point, its width easing with pressure, round ends. Strokes written close together gather into one **ink component**. It moves, connects, takes timers and labels like any component.
  - **It is see-through:** no card under it, and a click on its empty part reaches what lies beneath; a click on a stroke picks the ink (Settings → Ink & shapes → *Click through ink*).
  - **A dotted outline** shows all of an ink component while the pointer is over any part of it, and while it is selected. None shows while the pen writes.
- **On a whiteboard** (an image panel's ✎ Whiteboard) the pen is the same pen: the ink bar sits under the whiteboard's title, and its colours, widths, ◧ fill, pressure, ↶ ↷, the back of the pen (it erases whole strokes there) and two- and three-finger taps all work on the board.
  - **The lasso** works there too: ◌ in the bar, or hold the pen's barrel button. Loop around ink and cards; drag inside to move, a corner to scale; the bar under it has Copy, Duplicate, ⇋ ⇵ flip, Pen ↔ Highlighter, ◧ Fill / Unfill, Delete. A colour or width from the ink bar restyles the selection. A barrel tap on it copies; a barrel tap elsewhere pastes. Ctrl+C / Ctrl+V, Delete, Esc.
  - Shapes and the ink library stay in notes; the board has its own cards and pan · zoom.
  - **In its image cell** a whiteboard is cropped to what is drawn, like a cropped image: the cell takes the drawing's shape. A click still opens the whole board. **Whole page** on the cell shows the full page instead.
- **In pen mode** nothing on the paper reacts to the pen hovering over it — no frames, grips or buttons appear. Switch the ✎ pill to pan (move) to see them.
- **In a component's text,** the iPad's Scribble turns handwriting straight into typed text. On ink that lies over a component, the pen writes more ink.
- **If the pen does not write:** add `#touchlog` to the end of the address. A small log in the corner says, for each pen touch, whether it wrote and why not (pen mode off, on a component's text, on a button), how many points a stroke had, and when the iPad took a Pencil touch without passing it to the page. On the iPad, try once with Settings → Apple Pencil → Scribble off, and with the Quick Note corner gesture off: if the pen then always writes, the iPad was taking the strokes.
- **Your palm is ignored** while the pen writes.
- **The ink bar** (top left; **✎ Pen** turns it on):

| Tool / control | Does |
|---|---|
| Pen / Highlighter | Draw. Highlighter strokes are translucent, so overlaps get darker. |
| Eraser | Touch strokes to remove them. |
| Lasso | Circle strokes and components to select them. |
| ◧ Fill | Tap inside a closed shape to fill it with the last pen or highlighter colour. A highlighter fill adds a layer each tap. |
| Colours | Separate palettes for the pen and the highlighter. **Press and hold** a colour to change it; **⊕** adds one. The first pen colour, *ink*, follows the theme. |
| Widths | Three. |
| ⇣ Pressure | Harder = thicker and darker. **⚙** sets sensitivity, thinnest/thickest line and fade, with a test strip. |
| ↶ ↷ | Undo / redo. |
| 🖱 | Lets the mouse draw. |

- **Shapes:** draw a stroke, then **hold the pen still** for ½ s. It becomes a line, arrow, x/y axes, rectangle, square, circle, ellipse, triangle or polygon.
  - Keep holding and drag: outwards grows and turns it, inwards shrinks it.
  - A closed highlighter shape becomes a filled area.
- **The back of the pen** (Surface Slim Pen) erases only what it passes over. Press harder for a wider eraser.
- **The barrel button** (hold it) makes the pen a **lasso**, whatever tool is on:
  - drag inside the selection to move it;
  - corner handles scale it, side handles stretch it, the round top handle rotates it (snaps every 15°);
  - the selection bar has Copy, Duplicate, ⇋ ⇵ flip, pen ↔ highlighter, ◧ Fill/Unfill, colours, **Convert to text**, **Connect… / Merge** (for two ink components), and Delete;
  - **paste:** hold the button and tap anywhere. Copied text becomes a new component, or goes into a component's text where you tap. Components copied from another note are bridged.
- **No right-click menu** opens from the pen while the ink bar is on.

### Handwriting → text
- **Convert to text:** ⋯ on an ink component, or lasso some strokes → **Convert to text**. The ink becomes a text component in its place.
- **The ink is kept:** ⋯ → **Show the handwriting** / **Back to ink**.
- **How it's read:** by **Windows' own handwriting recognizer** on your computer. Cursive works, it's offline, and there's nothing to install. iPad ink is read by the computer too.
- **Settings → Notebook & devices → Handwriting** shows the recognizer and lets you pick a language. Add languages in Windows: Settings → Time & language → Language & region → ⋯ → Language options → Handwriting.

### Photos from the camera
- **Open it:** ＋ Quick cast → **Photo**, or **/photo** in a note. What the camera sees shows live; **Take** holds the picture.
- **Then:** **Use it** puts it in the note as a 1×1 image panel ("Photo · 16:20") in the middle of what you see. **As a float** puts it there with the cloud: a float, waiting for the note it belongs in (/float in that note brings it). **Retake** goes back. One Ctrl+Z takes the photo out.
- **Which camera:** the front one first, each time (Settings → Features → Photo from the camera: or the back). With two cameras, a button under the picture names the other one and switches ("⇄ Back camera").
- **Zoom:** the buttons over the picture (1× 2× 3×), or a pinch (on a trackpad too; Ctrl+wheel with a mouse). A phone's or tablet's camera zooms itself; on a computer the picture is enlarged round your fingers (drag to move it), and the photo is the part you see.
- **Where there is no camera** (no permission, none attached), your device's own camera or a file chooser opens instead.

---

## 18. Recordings

- **Start:** **+ Insert → Recording** (on the phone: Capture → ● Record) starts the microphone. Allow it the first time.
- **While recording:**
  - **❚❚ Pause / ▶ Resume** keep one file;
  - **◆** (or **Alt+M** from anywhere) drops a bookmark;
  - **■ Stop** saves.
  - A red pill in the header shows the time while you're elsewhere in the app.
- **The file** goes to your notebook folder's `recordings/`. If the computer is unreachable, it waits on the device.
- **Transcript:**
  - Install once: **Settings → Notebook & devices → Recordings → Install the transcriber**. Whisper runs offline on your computer.
  - The transcript lands as ordinary text, one sentence per line, with times in the margin and a clock time every 30 s.
  - Click a time (or Alt+click a line) to play from there; the line being spoken is highlighted.
- **Playback:** ▶ / ❚❚, click the bar to jump. Bookmarks show as diamonds on the bar and as chips you can label.
- **⋯ menu:** **Transcribe again** or **Download the audio**. A failed recording has **Try again**.
- **iPad/phone:** the microphone needs the **https://** (Tailscale) address.

---

## 19. Weekly review and Activity

The review opens on the weekend for the past week (Sat→Fri) and stays open until you complete it. Nothing is graded automatically.

1. **To address:** open flags, reminders, barriers, day entries to file, chores.
2. **Decide:** resolve each flag with a note or component, or keep it.
3. **What moved:** counts by kind, theme and term; planned vs measured time.
4. **Rate:** impact, aim boost and return, over the last eight weeks.
5. **Friction and signal.**
6. **The bet:** blocks per theme across the Continue / Unblock / Explore lanes, plus slack, a WIP limit, one long block per theme, and the circuit breaker.

- Completing the review writes a **review note**; its synthesis is next week's plan.
- A **cycle review** comes up every ~6 weeks.
- **Activity** is no longer a tab (V4.19). In the **Portfolio**, click a project's or theme's heat strip, its "active 2d ago" / "stalled" or its score: a panel at the right says why it is active or stalled and how that is counted, and shows eight weeks of activity, the time recorded, its notes still in their two weeks and what moved (each line goes to the note); a project's panel lists its themes. ✕ or Esc closes it. Today's **Activity →** (or `#/activity`) opens the whole notebook's there: ten weeks, every theme on one scale and the weekly numbers. The theme page's eight weeks open it too.

---

## 20. Search, palette and side-by-side

- **Search:**
  - ranks by relevance (links), recency or keyword, and shows each hit's connections;
  - earlier versions open beside the results;
  - a search can be saved as a view.
- **Every picker** has search and a sort menu: best match, newest, oldest, A–Z, by note.
- **Ctrl+P:** the command palette, for any command.
- **Ctrl+O:** jump to any note.
- **Side by side:**
  - **Alt+click** a link or connection opens it in another pane. Up to four panes; drag the magenta lines to resize.
  - **Ctrl+click** opens it in place.
  - Each pane has open alone, swap and close.
- **Time travel:** "view as it stood on…" rebuilds a note from the change journal.

---

## 21. Phones and tablets (sync)

Your computer is the hub. Open **Settings → Notebook & devices → Devices** and follow the steps:

1. Install **Tailscale** on the computer and the device, signed in to the same account.
2. **Turn on Tailscale access.** This gives a private https address.
3. On the device, open the address (scan the QR code). **Install it first:**
   - iPhone/iPad: Safari → Share → **Add to Home Screen**, then open it from the Home Screen.
   - Android: Chrome → ⋮ → **Install app**.
4. Type the **pairing code** on the device, then **Approve** the device on the computer.

- **Syncing:** changes sync within a second or two.
- **Offline:** with the computer off, an installed device keeps working ("offline · N"). Its changes go to the computer when it's back.
- **Conflicts:** changes that can merge are merged automatically. When two devices changed the same field, **⚠** shows both versions; keep one.
- **⟳ Full sync** (Settings → Notebook & devices → Devices on a device) reloads everything from the computer.
- **Highlight a PDF with your finger** (phone layout): **Read** on its card opens it on the whole screen. Hold a finger on a line, drag to where the highlight ends and lift. For several, tap **Highlight**: every word you touch is taken whole, a tap takes one word (a tap on a new one takes it off), two fingers scroll, and **Done** saves them all. Settings → Reading → Highlight with a finger.
- **The phone layout** has five screens:
  - **Today**;
  - **Search**;
  - **＋ Capture** (text with a kind, 📷 Photo, ● Record);
  - **Timers**;
  - **Reminders**.
- **Notes on the phone** open as a single column. ⋯ → **Use the full layout** switches to the canvas; tablets get it by default.
- **Remove** a device in Settings → Notebook & devices → Devices to stop it at once.

### The notebook on this device (offline)
On any device — an iPad, an iPhone, an Android phone or tablet, a Mac, a Windows PC, a Chromebook — the notebook can live on the device: it opens and works without a connection, and what you write goes to the lab cloud (on the lab site; to your computer otherwise) as soon as there is one.

- **Keep it:** Settings → Notebook & devices → Devices → **Keep it on this device**. The card shows where this device stands:
  - **Opens offline** — the page and its scripts are kept on the device;
  - **Kept by the browser** — the browser has agreed not to clear the notebook's storage;
  - **Installed**;
  - **Signed in** (on the lab site);
  - **The lab cloud** — in step, or offline with the changes waiting;
  - **Space used**.
- **Install it too.** The card shows the steps for the device you are on:
  - **iPad, iPhone:** Share → **Add to Home Screen** (in Safari, or from the menu in Chrome and Edge). Open it from the Home Screen once with a connection and sign in there: the installed app keeps its own storage (email and password is the sure way).
  - **Android:** Chrome ⋮ → **Install app** (Samsung Internet ≡ → Add page to → Home screen; Firefox ⋮ → Install).
  - **Mac:** Safari → File → **Add to Dock** (macOS Sonoma or later; sign in again in it), or Chrome or Edge → the install icon in the address bar.
  - **Windows, Chromebook, Linux:** Chrome or Edge → the install icon in the address bar.
  - **Firefox on a computer** cannot install a site as an app. Kept, the notebook still opens offline in Firefox.
  - From then on it opens from its icon, works offline and keeps itself, with no button pressed.
- **Changes made offline** wait on the device. They go when the app is open and online again; an iPad does not sync in the background.
- **Pictures and PDFs** added on other devices need a connection to show. Your notes, ink and what you add on this device do not.
- **Refresh its files** fetches anything not kept yet. **Stop keeping it** takes the page back out; your notes stay and sync as before.
- **Settings → Features → The notebook on this device:** the switch for this device, and *Keep it when installed*.
- **On a Windows computer** the lab’s desktop app (the lab site → **Open on my computer**) keeps the whole notebook in a folder, in step with the lab cloud. It keeps its settings apart from Scientia In Situ (your private app), so the two never open each other’s folder. If its folder is one the private app has locked, it says so and offers **Use a new folder for this notebook** (Documents → Scientia Lab Notebook), which the lab cloud fills; the locked folder is left as it is.
- **Done only on the computer:** importing, starting empty and switching notebooks.

---

## 22. Your data: notebook folder, backups, exports

- **Live saving:** everything is written to your notebook folder a few seconds after each change, along with daily copies (90 kept) and copies taken before anything destructive.
- **Obsidian mirror:** the folder holds one Markdown file per component, with terms and links as `[[wikilinks]]`, plus pages for Terms, Library, Days and Reminders.
  - The mirror is **one-way**: edit in the app; Obsidian edits are overwritten.
  - **Open in Obsidian** is in Settings.
- **Settings → Notebook & devices → Notebook folder:** Save now, Reload from notebook, Switch, and recent folders.
- **Exports:**
  - **Export everything (JSON):** the full record, with every store counted on import.
  - **Read-only HTML** of one note, one theme or one term chain.
  - **Provenance HTML.**
  - **JSON Canvas.**
- **Media:** images, PDFs, HTML pages and recordings live in `images/` and `recordings/` in the notebook folder. Keep them with the record.

---

## 23. Settings

Settings has a sidebar: **Features** first, then **Look & feel**, **Keys & commands**, **Templates & note types**, **Notebook & devices** and **Data & storage**. **Search settings** (top right) finds a feature, one of its settings or a section by its words.

**Features** lists every feature of the app with a switch, so the notebook can look as plain or as full as you like.

- **Presets:** **Simple** (write and mark structures; bridges, timers, reminders, the Library, equations), **Standard** (the app without the parts most people never use) and **Everything**. A notebook made before this version is on Everything; **Start empty** begins on Standard. Change one switch and it reads "Standard + 1 change", with *back to Standard*.
- **Off hides a feature's tools and decorations** — its button, chips, tab, its rows in + Insert and / — never what you made with it: that stays in your notes, the search and the export. Switch it on and it is all back.
- **A tile per feature**, by group: Canvas & notes, Pen & touch, Structures, Bridges, Time & reminders, Reading & sources, Widgets, Tabs & overview. **Click a tile:** it opens the feature's own page (below). *Always on* marks what is the notebook itself (writing, structures, bridges, the pen's shortcuts); a feature that needs another says so.
- **The live preview** beside the board shows the feature in view — it changes as you scroll and stays beside you — drawn as it is set now. On a narrow screen it is on the feature's page.
- **A page per feature.** A tile opens it: the feature's whole description, which presets have it and what it needs or goes with; **What it is for**, in the words of whoever asked for the feature, with a **recording** of it being used in a test note; its **settings**; and its **live preview** beside them, following each setting as you change it. *‹ Features* goes back to the board at the tile you came from; the two names at the top right step to the feature before and the next.
  - **The recording** shows a still until you press **Play** — nothing plays by itself. The steps are listed under it with their times: click one and it plays from there, and the step being shown is written under the picture. The pointer, clicks and keys pressed are drawn into it. It has no sound.
  - A tile says **▶ demonstration** when its feature has one. A page without one says so and keeps the live preview.
  - **Feature demonstrations** (Tabs & overview) holds their settings: the speed they play at, the step written under the recording, and whether one starts again at its end. Off: the pages keep everything but the recordings.
- **This device keeps its own switches** (under the presets): a phone on Simple while the notebook is on Everything. Lock the wording and Spatial canvases stay the notebook's, and presets leave them as they are.
- **The editing bar's starting size:** fixed, or following the zoom between two sizes (smaller zoomed out, larger zoomed in). It places itself where you are in the note, so its position isn't a setting.
- **The bridge bar:** how many most-used bridges it shows (0–5; at 0 only the crossing you are on) and how long they are counted (1, 2 or 4 weeks, or never reset).

| Section | What it holds |
|---|---|
| **Features** | Presets, a switch and a page for every feature: what it is for, its recording, its settings and live preview |
| **Look & feel** | Theme |
| **Keys & commands** | Where the keys are, Ctrl+W and Focus mode, your own commands and macros |
| **Templates & note types** | Templates per note type; note types as data (fields, next stage) |
| **Notebook & devices** | Notebook folder, devices, the lab (this computer), handwriting, recordings |
| **Data & storage** | Store, export, import, re-index, snapshots, Start empty |

Where the settings went: structure colours and style, the structure key, classify and component kinds → **Structures**; the term key → **Terms**; typing replacements → **Writing in components**; the editor bar's buttons and favourite symbols → **Editing bar**; the bridge colour → **Bridges**; the bridge bar's switch → **Bridge bar**; week start → **Weekly review**; timer rules → **Timers**; lineage depth → **Earlier versions**; the day lock → **Lock the wording**; citation display → **Library**; spatial canvases and recurring chores → their own tiles.

---

## 24. Shortcut card

| Keys | Action |
|---|---|
| Ctrl+Enter, then a letter | Make a structure (c e b r s t d q i v o m) · `/` existing · W term · L link |
| Alt+W (Ctrl+W in Focus) | Mark a term |
| Ctrl+B / Alt+I / Ctrl+U | Bold / italic / underline |
| Ctrl+I | Cite |
| Ctrl+Z / Ctrl+Y | Undo / redo (outside a text box) |
| Ctrl+P | Command palette |
| Ctrl+O | Quick switcher |
| Ctrl+Shift+Space | Capture to today's day note |
| Ctrl+. | Focus mode (fullscreen + keyboard lock) |
| Ctrl+F (reader) | Search in the paper |
| Alt+M | Bookmark the recording |
| Alt+click | Open beside (side by side) |
| Alt+drag | Move a component to another pane, or drag it out of a region |
| Delete | Delete the selected component (asks first) |
| Ctrl+C (components selected, no text highlighted) | Copy them; Ctrl+V in another note pulls them in |
| Ctrl+Shift+V | Paste copied components as copies |
| Tab (in a title) | Go to the component's text |
| 1–7 | Switch tabs (outside notes) |
| ← → | Next or previous slide / PDF page / maximised image |
| 2-finger / 3-finger tap | Undo / redo |
| Pen held still | Snap to a shape |
| Pen barrel button | Lasso; tap = copy (on the selection) or paste |
| Pen eraser end | Partial erase |

---

## 25. Troubleshooting

| Problem | Fix |
|---|---|
| I don't see recent changes | Close any old server window and run `launch.bat` again (it frees port 8766). Hover the SiS logo to check the build. |
| The app is empty | Check the port is 8766. Settings → Notebook & devices → Notebook folder → Reload from notebook. |
| Phone can't connect | Check Tailscale is on, on both devices. Run `diagnose-pairing.bat` on the computer and read `pairing-report.txt`. |
| Device looks out of step | Settings → Notebook & devices → Devices → ⟳ Full sync. |
| Three-finger tap does nothing | Turn off Windows' three-finger gestures (§17). Open the app with `#touchlog` at the end of the address to see what the screen reports. |
| Transcription failed | Settings → Notebook & devices → Recordings → Repair, then **Try again** on the recording. |
| Convert to text finds nothing | Add a handwriting language in Windows (§17). |
| Slides won't import | PowerPoint must be installed on the Windows computer. |
| Data folder says "no access" | Click Rescan once to give the browser access again. |
| A region's tab is hidden | A component sits just above the region. Move the component or the region. |

# Firebase cost guide: keeping the bill bounded

Read this before you write or review anything that touches Firestore, Cloud Functions or Storage. It says what
Firebase charges for, the rules this codebase follows so the charge cannot run away, how to measure what the project
really uses, and what to do when it spikes.

Written 2026-12-03 (V4.118), after a background sync read 216 million documents in November 2026 (§12). Every price
and measurement here carries its date. `python3 scripts/firebase_usage.py` re-measures; `--prices` re-reads the prices.
Updated 2026-12-07 (V4.154): the hub's syncs run on change, §11 and §13.

**Contents:**
[1 Short version](#1-the-short-version) ·
[2 What we pay for](#2-what-this-project-pays-for) ·
[3 How a read is counted](#3-how-firestore-counts-a-read) ·
[4 The arithmetic](#4-the-arithmetic) ·
[5 The rules](#5-the-rules) ·
[6 The budget line](#6-the-budget-line-in-every-plan) ·
[7 Review checklist](#7-review-checklist) ·
[8 Measuring](#8-measuring-what-the-project-uses) ·
[9 When it spikes](#9-when-the-bill-spikes) ·
[10 Guardrails](#10-guardrails) ·
[11 Inventory](#11-inventory-everything-that-runs-on-a-clock) ·
[12 November 2026](#12-november-2026-what-happened) ·
[13 Open work](#13-open-work) ·
[14 Keeping this true](#14-keeping-this-document-true)

---

## 1. The short version

Firebase charges for each operation, has no ceiling, and reports the cost about a day late. The lab ran inside the free
allowance until one feature began re-reading the same documents every minute.

The bill is one multiplication:

> **documents read per run × runs per day × clients connected**

A runaway is any one of the three growing without a limit. Five rules stop it. A change that breaks one does not merge.

1. **Nothing reads a growing set on a clock.** Work runs when something changed, and reads only what changed.
2. **An idle client costs nothing.** A tab with no news must not make a function do work.
3. **Every query has a bound you can state:** a `where`, a `limit`, a date window. No whole-collection reads in
   anything that repeats.
4. **A failure must cost less the next time, not the same.** Stamp before the work, back off, give up, and cap what
   one request may read.
5. **Filter on fields, not inside a blob.** If code must parse every record to find the few it wants, add a field
   and query it.

Before you merge: put the [budget line](#6-the-budget-line-in-every-plan) in the plan and go through the
[checklist](#7-review-checklist). To see where usage stands: `python3 scripts/firebase_usage.py`.

---

## 2. What this project pays for

The project is `mcgheelab-f56cc`, on the pay-as-you-go (Blaze) plan. Firestore is in `nam5` (United States
multi-region); functions and the Storage bucket are in `us-central1`.

| Service | Free allowance | Price beyond it | November 2026 |
|---|---|---|---|
| Firestore reads | 50,000 a day | $0.06 per 100,000 ($0.60 per million) | 216 million, about $129 |
| Firestore writes | 20,000 a day | $0.18 per 100,000 | 467,000, $0.15 |
| Firestore deletes | 20,000 a day | $0.02 per 100,000 | 1,500, nothing |
| Firestore stored data | 1 GiB | $0.18 per GiB a month | about 3 GiB, about $0.35 |
| Functions CPU | about 180,000 vCPU-seconds a month | $0.000024 per vCPU-second ($0.086 an hour) | 620,000 s, about $10.60 |
| Functions memory | about 360,000 GiB-seconds a month | $0.0000025 per GiB-second | about $0.60 |
| Function requests | 2 million a month | $0.40 per million | 580,000, nothing |
| Storage bucket, stored | 5 GiB | $0.020 per GiB a month | 4.3 GiB, nothing |
| Storage bucket, downloaded | 100 GiB a month | $0.12 per GiB | 3.6 GB, nothing |
| Storage bucket, operations | 5,000 uploads and 50,000 downloads a month | $0.05 per 10,000 uploads | nothing |
| Function images (Artifact Registry) | 0.5 GiB | $0.10 per GiB a month | 0.73 GiB, about $0.02 |
| Logs | 50 GiB a month (not re-checked) | | 1 GiB, nothing |

Prices were read from Google's Cloud Billing Catalog on 2026-12-03. Free allowances are from Firebase's pricing and
quotas pages on the same date; the two function allowances are approximate because Google's Cloud Run page and
Firebase's pricing page give different figures (180,000 and 200,000 CPU-seconds).

**Reads are the bill.** In November they were 92% of the cost. Everything else together was under $12.

Four facts about the billing itself:

- **The free daily allowance resets around midnight Pacific** and belongs to one database per project.
- **A budget is an alarm, not a brake.** Google: an alerts-only budget "doesn't automatically cap … usage or
  spending". Cost data, and so the alarm, can arrive more than a day late.
- **One card charge is not the month.** On threshold billing the card is charged on the 1st and again each time the
  balance reaches the account's threshold, so a busy month produces several charges. Read the month in
  Billing → Reports, not from one charge.
- **There is no billing export on this project,** so no script can read the invoice. Scripts read usage and multiply.

---

## 3. How Firestore counts a read

Checked against Firebase's pricing page on 2026-12-03 unless marked.

1. **One read per document** a query or a get returns. A query that returns nothing still costs one read.
2. **A listener (`onSnapshot`)** costs one read per document when it attaches, then one per document added or
   changed. A document that leaves the results because it changed costs one more; a deletion is free.
3. **A listener that reconnects re-reads everything.** With offline persistence, that happens after more than 30
   minutes offline; without it, on every reconnect.
4. **`offset` is billed for what it skips.** An offset of 10 that returns one document costs 11 reads. Page with
   cursors (`startAfter`).
5. **`count()`, `sum()` and `avg()` cost one read per 1,000 index entries.** Counting 15,000 documents costs 15 reads;
   fetching them costs 15,000.
6. **Security rules that look up a document are billed for it:** one read per document a rule fetches with `get()` or
   `exists()`, once per request.
7. **A get of a document that does not exist is counted** in the read metric (type `NOT_FOUND`: 2.9 million in
   November). The pricing page does not say so in words; treat it as billed.
8. **`select()` does not make a read cheaper** as far as the pricing page says: a projected document is still one
   read. It does cut the bytes sent and the memory used.
9. **A function's reads cost the same as a browser's.** The Admin SDK skips the security rules, so nothing stops a
   function reading everything.
10. **A write costs one write, plus one read for every listener** whose results include that document.
11. **A document is read whole,** up to 1 MiB. A big document costs one read, and all of its bytes in the function's
    memory.

---

## 4. The arithmetic

```
reads a day   = documents per run × (86,400 ÷ seconds between runs) × clients connected
dollars a month ≈ 1.56 × documents per run ÷ seconds between runs      (per client connected all month)
```

The second line is the first at $0.60 per million over 30 days. One document a second, around the clock, is $1.56 a
month.

| One client that stays connected reads | Reads a day | A month, before the free allowance |
|---|---|---|
| 1 document every 20 s | 4,320 | $0.08 |
| 100 documents every minute | 144,000 | $2.59 |
| 500 documents every 5 minutes | 144,000 | $2.59 |
| 3,600 documents every 5 minutes | 1,036,800 | $18.66 |
| 1,000 documents every minute | 1,440,000 | $25.92 |
| 3,600 documents every minute | 5,184,000 | $93.31 |

The last row is what `syncUp` did in November, for one notebook in one open tab. Multiply by the people who use the
feature and by how much their data grows.

**The whole free allowance is one client reading 35 documents a minute** (50,000 ÷ 1,440). The rest of the site
already uses part of it. Any repeating read of more than a handful of documents is a real cost: work it out.

---

## 5. The rules

### Hard rules

**Rule 1. Nothing reads a growing set on a clock.**
A timer answers "has enough time passed?". The question that matters is "has anything changed?". A notebook, a
library and a task list all grow, so a job that re-reads them every N seconds costs more each month for the same
result. Use one of three gates:

- **A sequence number.** Keep a counter on one small document; record the value the job last saw; skip the job when
  it has not moved. One read decides.
- **A cursor over a log.** Read `where('seq', '>', cursor).orderBy('seq').limit(n)` and store the last `seq`. The cost
  is the number of changes, not the size of the data.
- **A change stamp.** Query `where('updatedAt', '>', lastSeen).limit(n)` on an indexed field.

In this code: `syncActivity` and `syncNotes` in [scientia-hub.js](../../functions/scientia-hub.js) follow the ops log
from a cursor. That is the pattern. `syncUp`, `syncTicks` and `mirrorLibrary` in the same file re-read everything on a
timer. That is the problem (§12, §13).

**Rule 2. An idle client costs nothing.**
A tab that is open but has no news must not cause a function to run. Wake on a listener to one small document, and call
the function only when that document says there is something to fetch. Stop when the tab is hidden; start again when
it is shown. If a slow heartbeat is truly needed, make it minutes, not seconds, and write down why.

In this code: chat presence ([chat.js](../../rm/js/chat.js)) beats every 2 minutes and only while the tab is visible.
That is the pattern. The Scientia web shim ([cloud-sync.js](../../rm/scientia/cloud-sync.js)) waits on a listener for
25 s, as it should, but then calls the function whether or not anything changed, hidden or not. Its header says
"idle costs nothing"; it costs one function call every 20 to 25 seconds per open tab.

**Rule 3. Every query has a bound you can state.**
Each query carries a `where` and a `limit`, or a comment naming the cap that makes the collection small for good
("at most 12 rooms"). No `collection.get()` in anything that runs more than once per person per page load. Page with
cursors.

In this code: `equipmentBookingReminders` queries today's confirmed bookings, not the bookings collection. The hub's
`pull` reads 250 ops at a time and stops at 8 MiB (V4.116). Both are the pattern.

**Rule 4. A failure must cost less the next time.**
A request that fails and is retried is a loop, and the loop pays full price on every turn.

- **Stamp the throttle before the work.** A job that records "last ran" only on success runs again on the very next
  request after it fails.
- **Back off, then stop.** Double the wait on each failure, and after a set number of failures tell the person and
  stop trying. A ceiling of 30 seconds is not a backoff for a fault that will never clear.
- **Cap what one request may read and return.** Page the query. Cut the answer at a size. Cloud Run refuses a response
  over 32 MiB, and a function runs out of memory long before a query runs out of documents.
- **Tell a permanent failure from a passing one.** "Too big" and "out of memory" will fail the same way next time.

In this code: before V4.116 a device that had been away asked for up to 3,000 ops in one answer, the function read
them all and died, and the device asked again, for days (§12).

**Rule 5. Filter on fields, not inside a blob.**
If a function has to fetch and parse every record to find the few it cares about, it pays for all of them every time.
Put the thing you filter on in its own indexed field when you write the record (`kind`, `hasTask`, `rmTaskId`,
`updatedAt`), and query that. Keep large bodies out of documents that get listed: a small index document beside a
large body document.

In this code: hub rows keep the whole record in `recJson`, so finding the task components means reading and parsing
every block.

### Listeners

- Bound the query (a `limit`, a recent window, one owner). The first snapshot bills every match.
- Detach when the page is left. For a large result set, detach when the tab is hidden and re-attach when shown.
- Never attach inside a loop or on every render. Hold the unsubscribe function; one listener per query per page.
- Share: if two modules want the same collection, one listens and hands the data to the other.
- The site has 84 `onSnapshot` call sites (2026-12-03). The most are in `rm/js/chat.js` (10) and `whiteboard.js` (9).

### Heartbeats and presence

A heartbeat is a write on a timer, and every write is a read for each listener watching it:

```
writes a day = 86,400 ÷ seconds between beats        reads a day = that × (listeners − 1)
```

- Beat only while the tab is visible, and stop on leave.
- 60 seconds or slower unless the feature is live (a call, two people in one document).
- A 10-second beat is 8,640 writes a day per open tab: 43% of the free write allowance from one forgotten tab.

### Triggers (functions that fire on a Firestore write)

- **Never write to the document that fired you** without a guard that makes the second run a no-op. An unguarded
  trigger that writes its own document runs until someone notices.
- Make it safe to run twice (triggers can fire more than once).
- Do the least reading that decides what to do. A trigger that scans a collection turns every write into a scan.
- Compare before and after first. `onPaperAuthorSync` fires on every write to a `projects` row, and an open paper
  editor writes its row every five minutes; until V4.120 each of those read every author's profile and rewrote
  `papers/{id}`. It now does that only when a field it copies has changed, and otherwise reads one document.

### Scheduled functions

- The header comment states **reads per run × runs per day**.
- The query is bounded by a time window or a status, never the whole collection.
- When there is nothing to do, the run costs a handful of reads.
- Ask whether the schedule can be slower. Every 10 minutes is 4,320 runs a month.

### Function settings

- Set `maxInstances`. It bounds the compute bill and how fast a bug can read, though not what it reads.
- Give the function the least memory that works. Needing 1 GiB is a sign that it loads too much at once (rule 3).
- Keep `timeoutSeconds` near the real worst case. Do not hold a function open to wait for news: wait in the browser
  on a listener.

### Security rules

- Each document a rule fetches is a billed read. `firestore.rules` has 94 `get()` / `exists()` calls, and
  `isLabMember()` fetches `users/{uid}` on most requests.
- Do not chain lookups. If role checks ever become a visible cost, move the role into an Auth custom claim, which
  costs nothing to read.

### Storage and stored data

- Resize images in the browser before upload (the editors already do) and set a long `Cache-Control` on uploads.
- Do not list a bucket from a client.
- The bucket holds 4.3 GiB of a free 5 GiB (2026-12-03). Recordings are the large files.
- Firestore stores about 3 GiB against a free 1 GiB, mostly Scientia hub rows and ops logs: each edit stores the
  record twice (the row and the op). Give throwaway collections a TTL policy and trim logs.

---

## 6. The budget line (in every plan)

Any plan in `CodeLog/ClaudesPlan/` that adds or changes a Firestore read, a listener, a timer, a function or an
upload carries this block, with numbers:

```
Firebase cost
  reads per run:        ___ documents (what bounds it: ___)
  runs:                 ___ a day per connected client (what starts a run: a change / a timer of ___ s)
  clients:              ___ now, ___ if the whole lab uses it
  reads a day:          ___  →  $___ a month (reads a day × 30 × $0.60 per million)
  cost when idle:       ___ reads a day with a tab open and nothing happening
  when the data is 10× bigger: ___
  on failure:           retries ___ times, backs off to ___, then ___
```

Had the plan for `syncUp` carried it, the line would have read: 3,600 documents, every 60 s while a tab is open, per
notebook: 5.2 million reads a day, $93 a month, the same when idle, ten times that for a notebook ten times the size.
Nobody would have approved that line. The block exists so that the number is written down while it is still a
design.

A cost of zero is a fine answer. Write "no Firebase reads or writes added" and move on.

---

## 7. Review checklist

For your own change, and for a pull request you are reviewing:

1. Does anything run on `setInterval`, a schedule, or "every pull"? What does one run read, and what bounds it?
2. If nothing has changed since the last run, how many documents does this read? (The right answer is 0 or 1.)
3. Does every query have a `where` and a `limit`, or a stated cap?
4. With a tab left open and hidden over a weekend, what does this cost?
5. When the request fails, what happens next, and what does the tenth failure cost?
6. Is "last ran" recorded before the work or after it?
7. Could the answer exceed a few megabytes, or the function's memory? What cuts it off?
8. Does it parse records to filter them? Could a field do the filtering?
9. Listeners: bounded, attached once, detached on leave?
10. Triggers: can this write cause itself to run again?
11. Is the budget line in the plan, with numbers?
12. After it shipped: did `python3 scripts/firebase_usage.py` stay quiet the next morning?

---

## 8. Measuring what the project uses

### The script

```bash
python3 scripts/firebase_usage.py              # the last 14 days
python3 scripts/firebase_usage.py --days 30    # up to about 42: Cloud Monitoring keeps six weeks
python3 scripts/firebase_usage.py --hourly     # adds reads per hour for the last 48 h
python3 scripts/firebase_usage.py --check      # exits 1 if it prints a warning
python3 scripts/firebase_usage.py --prices     # the current Firestore list prices
```

It needs the Google Cloud CLI signed in to an account that can read the project, and `curl`. It reads usage counters
only, changes nothing, and costs nothing to run. How to read it:

- **Per-day table.** Reads, writes, deletes and the cost above the free allowance. Normal for the site, with no
  runaway, is under half a million reads a day.
- **Night floor.** Reads per hour between 01:00 and 05:00 lab time. People are asleep, so this is machines. With
  nothing polling it is under 5,000. On November nights with a Scientia tab left open it was 70,000 to 520,000.
  **This is the single best signal that something polls.**
- **Functions by busy seconds.** One function far above the rest is where to look. In November `scientiahub` was 97%.
- **Server-side share.** The percentage of reads that came through `RunQuery`, which is Cloud Functions and scripts,
  not browser listeners. In November it was 89%: the reading was being done by a function.

Run it the morning after shipping anything that touches Firebase, and once a month.

### The consoles

- **Firebase console → Firestore → Usage:** reads, writes and deletes for the last day, week or month.
- **Google Cloud console → Billing → Reports,** grouped by SKU: the money, about a day behind.
- **Billing → Transactions:** each card charge.
- **Cloud Run → a service → Metrics and Logs:** every Cloud Function here is a Cloud Run service with the function's
  name in lower case.

### Finding what is doing the reading

The order that found the November cause in an afternoon:

1. **How much, since when?** Reads per day for six weeks. A step up on one date points at what shipped that day
   (`CodeLog/Updates/CHANGELOG.md`).
2. **People or machine?** Reads per hour. Flat through the night means a timer.
3. **Browser or server?** The `RunQuery` share. High means a function or a script.
4. **Which function?** Busy seconds and requests per function.
5. **Which route, and who calls it?** That function's request log:

   ```bash
   gcloud logging read 'resource.type="cloud_run_revision" AND resource.labels.service_name="scientiahub"
     AND logName:"run.googleapis.com%2Frequests" AND timestamp>="2026-12-01T07:00:00Z" AND timestamp<"2026-12-02T07:00:00Z"' \
     --project mcgheelab-f56cc --limit 60000 \
     --format="csv[no-heading](timestamp,httpRequest.requestMethod,httpRequest.requestUrl,httpRequest.status,httpRequest.latency,httpRequest.userAgent)"
   ```

   Count by route, by status and by hour. Look for one route called all night, a high share of 5xx, and requests
   that all take the same long time. Logs are kept 30 days.
6. **Why?** The function's own log lines for the same minutes (the same filter with
   `NOT logName:"run.googleapis.com%2Frequests"`). "JavaScript heap out of memory" was sitting there.
7. **Does the arithmetic close?** Count the documents the suspect code reads per run and multiply (§4). Count with
   an aggregation query, which costs one read per 1,000 documents, not by fetching them. If the code explains less
   than about three quarters of the measured rate, keep looking.
8. **Look for a natural experiment:** a time when the suspect was silent. On 2 December the hub received no requests
   from 06:20 to 07:20, and the whole project read about 10 documents in that hour instead of about 500,000. Nights
   with no tab open tell the same story (§12).

---

## 9. When the bill spikes

1. **Measure before you touch anything:** `python3 scripts/firebase_usage.py --hourly`. Note the night floor and the
   top function.
2. **Stop the source in the cheapest way that works:**
   - A browser tab or desktop app that polls: close it. The cost stops within a minute.
   - A scheduled function: `gcloud scheduler jobs pause firebase-schedule-<name>-us-central1 --location us-central1`
     (and `resume` afterwards).
   - A function being called in a loop: lower its ceiling with
     `gcloud run services update <name> --region us-central1 --max-instances 1`, or remove it with
     `firebase functions:delete <name>` and redeploy when it is fixed. Deleting a function loses no data.
3. **Check that it stopped:** run the script again an hour later. The hourly table shows the drop.
4. **Find the cause** with §8, and fix it under §5. Do not just make the timer slower: a slower timer on growing data
   is the same bill a few months later.
5. **Write it down** as a dated note in §12, and correct the inventory in §11.

There is no switch in the code that turns background syncs off without a deploy (§13).

---

## 10. Guardrails

As of 2026-12-03 the project has **no Cloud Monitoring alert policies and no notification channels**. Whether a
billing budget exists could not be read (the Budget API is not enabled on the project); look in the console.

Set these up once. Both are alarms, and neither stops spending.

**A read-rate alert (minutes late, the useful one).** Google Cloud console → Monitoring → Alerting → Create policy.
Metric: Firestore → Document Reads (`firestore.googleapis.com/document/read_count`). Rolling window 1 hour, function
sum, condition above 100,000. Add an email notification channel. A night with nothing polling reads under 5,000 an
hour, and November's open-tab nights ran at 70,000 to 520,000. Raise the line if an ordinary class day trips it.
Or, from the repo: `python3 scripts/firebase_alarms.py --email <address>` (V4.154) makes the same policy and channel
and changes nothing when run again; `--dry-run` says what it would do. The address is passed, never stored here.

**A budget (a day late, catches everything else).** Console → Billing → Budgets & alerts → Create budget. Scope: this
project. Amount $25 a month, alerts at 40%, 100% and 200% ($10, $25, $50), emailed to the billing administrators.

**A monthly look.** `python3 scripts/firebase_usage.py --check` exits 1 when it prints a warning, so it can sit in a
scheduled job that mails its output.

**Function ceilings.** `scientiaHub` allows 4 instances with 1 GiB each. That limits compute, not reads.

Google documents a way to remove billing from a project automatically when a budget is passed. It shuts down every
resource, and Google warns: "Resources might be irretrievably deleted." Do not use it here.

---

## 11. Inventory: everything that runs on a clock

As of 2026-12-07 (V4.154), from reading the code. "Measured" figures are November 2026 unless dated.

### The Scientia hub's background syncs

`quietSyncs()` in [scientia-hub.js](../../functions/scientia-hub.js) runs on every `/api/sync/pull`, `hello` and
`state` that reaches the function. Since V4.154 a job starts only when its interval has passed **and** it has
something to do (`quietPlan()` in [scientia-hub-core.js](../../functions/scientia-hub-core.js)): the notebook changed
since the job last looked (the hub's `seq` against the job's own field), or, for what comes from RM, someone is at the
notebook (the app's pull says `active=1`; `hello`, `state` and the desktop bridge count as active). All the jobs a call
starts are claimed and stamped in one transaction before the work. `labConfig/scientiaHub { backgroundSyncs: false }`
turns them all off without a deploy (read at most every five minutes per instance; a forced "sync now" still runs).

| Job | Interval | Starts when | Reads per run |
|---|---|---|---|
| `syncUp` | 60 s | `seq` moved since `upSeq` | the ops since `upSeq` (at most 2,000), then the notes and projects of new task components; the whole notebook only when the log cannot say, after a capped run, or an hour after an error (`upFullAfter`) |
| `syncTicks` | 5 min | `seq` moved since `tickSeq` | the ops since `tickSeq`; every block only when the log cannot say |
| `mirrorLibrary` (+ equations) | 5 min | someone is at it | one `count()` of RM's library; the whole library (495) and the hub's library rows only when the count differs or 30 min have passed |
| `syncWeekSteps` | 10 min | someone is at it | this week's day plans and the hub's `mwsteps` rows |
| `syncTasks` | 2 min | `seq` moved, or someone is at it | 2 per paired task |
| `syncWhen` | 2 min | `seq` moved, someone is at it, or a new day | the hub's `chores` and `reminders` rows, plus tracked tasks |
| `syncProjects` | 5 min | someone is at it | this person's research foci and projects, plus `projects` and `themes` rows |
| `syncActivity` | 2 min | `seq` moved since its cursor | ops since the cursor (at most 2,000) |
| `syncNotes` | 2 min | `seq` moved since its cursor | ops since the cursor; nothing more when no note changed |
| share sync | 10 min | always | per share, at most hourly: the ops each member logged since the last pass (at most 2,000); a full pass only when one touches the share, or once a day |

A call with nothing due reads the hub doc and stops (about 2 reads with the pull itself). Measured in the emulator for
one pull with every interval passed, a 2,040-row notebook and a 50-paper library: 4,384 reads before V4.154, 6 for a
quiet caller, 133 for one someone is at.

Who calls pull:

| Caller | How often |
|---|---|
| Scientia in a browser tab (`rm/scientia/cloud-sync.js`) | V4.154: the shim waits on a listener of the hub doc and answers "nothing new" itself; the function is called when the notebook changed, when the listener cannot vouch for the hub (cache, offline, another sid, a trimmed log), and every 2 min while someone is at the notebook. A tab nobody is at: only on change. V4.156: also while a change waits for its sync (a cursor on the hub doc behind `seq`, as after the tab's own edits): a minute after the last call, doubling to 30 min while nothing moves. (Before: every 25 s, or 20 s when hidden, for as long as the tab was open.) |
| The desktop bridge (`rm/scientia/scientia-cloud.py`) | `wait=0` about every 30 s while the desktop app and bridge run; no `active` flag |

### Scheduled functions

| Function | Schedule | Runs (measured) | Busy seconds (measured) | Reads |
|---|---|---|---|---|
| `scrapeGmailForAllUsers` | every 10 min | 4,320 | 852 | the connected-Gmail credential documents, then per user |
| `equipmentBookingReminders` | every 15 min | 2,879 | 2,664 | today's confirmed bookings |
| `scrapeCalendarForAllUsers` | every 30 min | 1,439 | 5,131 | not read for this guide |
| `scrapeIcsCalendars` | every 30 min | 1,441 | 6,053 | V4.158: the Outlook credentials (collection group `private`, `provider == 'outlook'`), then per user the credential and `private/outlookCalendarIndex`; writes only new or changed occurrences and one sync stamp (before: every event, every run) |
| `paperYjsSweep` (V4.120; replaces `compactYjsUpdates`) | every hour | not yet measured | not yet measured | 1 when no paper is flagged; else 1 per paper with `yjsDirty == true` (25 a run at most), then one job run each: the job's record, the saved state, the edits not yet folded (4,000 a run at most) and up to 200 folded ones it keeps. `compactYjsUpdates` ran every 6 h (120 runs, 819 busy seconds measured) and read every document in `papers`, about 500, each time. |
| `meetingReminders` | 09:00 and 16:00 | 60 | 288 | not read for this guide |
| `inventoryLowDigest` | daily 07:30 | 30 | 167 | not read for this guide |
| `procurementDailySweep` | daily 08:00 | 30 | 192 | not read for this guide |
| `equipmentWeeklyDigest` | Mondays 07:30 | 5 | 32 | not read for this guide |

`paperYjsSweep` is the model for a scheduled function here (rules 1, 2 and 4): a flag set by the change itself
(`papers/{id}.yjsDirty`, raised by `onPaperAuthorSync` from the editor's activity touch) decides which documents the
run looks at; a paper nobody touched is never read; and each paper carries its own wait, stamped before the work,
doubling after a failure and stopping after five (`papers/{id}/yjs_control/job`). The same job also runs on request
(`paperYjsJob`, HTTPS, from the page when an open read 150 or more edits or a tab that wrote is left), and a request
for a paper that is waiting costs two reads.

All of these together, with every trigger on the site, read **about 10 documents in the hour the hub was silent**
(2 December, 06:20 to 07:20), and nights with no Scientia tab open have a floor under 5,000 reads an hour. They are
not a problem.

### Browser timers that write

| Where | Interval | Notes |
|---|---|---|
| Chat presence, `rm/js/chat.js` | 2 min | only while the tab is visible |
| Paper editor presence, `rm/js/paper-yjs.js` | 20 s | V4.119: only while the tab is visible and touched in the last 5 minutes; hiding the tab deletes the record and detaches the presence listener. One tab per person holds the lock. (20 s, not minutes, because tabs on older code treat 30 s of silence as gone; it slows once none are left.) |
| Protocol editor presence, `rm/js/protocol-yjs.js` | 20 s | V4.154: as the paper editor's (visible, touched in the last 5 minutes, one tab per person; hidden deletes the record). Before: 10 s while a protocol was open, hidden or not. |
| Voice call participant, `rm/js/voice-call.js` | 5 s | during a call |
| Manuscript sockets' mirror, `rm/scientia/lab-mode.js` §20 (V4.164) | on a change, 3 s after | not a clock: a connected component that changed (decided from local signatures, no read) is sent in one session of its paper (the reads of opening the manuscript page; none when it is open already) and one Yjs edit; a figure whose picture changed, one Storage upload. Idle: nothing. Failure: 1, 2, 4, 8, 16 min, then stops until Try again. |

The paper editor's stops when the tab is hidden since V4.119 (`scripts/tests/paper-sync-e2e.test.mjs`, case 9), the
protocol editor's since V4.154 (`scripts/tests/protocol-presence.test.mjs`).

---

## 12. November 2026: what happened

**The numbers.** Firestore served 216 million document reads in November, about $129 at list price, with about $11
of function compute on top. Before 27 October the whole project read 0.3 to 0.5 million documents a day. By late
November it read 12 to 13 million a day, flat through the night.

**Timeline.**

| Date | Event |
|---|---|
| 23 Oct | The Scientia cloud hub goes live (V3.857). Reads stay near 0.5 million a day; the night floor is 2,000 to 15,000 an hour. |
| 26 Oct | V3.927 adds `syncUp` (every 60 s) and `syncTicks` (every 5 min) to the hub. |
| 27 Oct on | On nights when a Scientia tab stays open the floor is 70,000 to 90,000 reads an hour; on nights when none does, about 2,000. Daily reads reach 4 million. |
| 4–19 Nov | Open-tab nights climb to 140,000, then 300,000 an hour, as the notebooks grow. |
| 6 Nov | The function runs out of memory for the first time seen in the logs (379 crashes that day). |
| 19 Nov – 2 Dec | Crashes on nearly every day, up to about 1,470 a day. From 21 Nov open-tab nights run at about 500,000 an hour and daily reads are 10 to 13 million. |
| 28 Nov | Nothing is open overnight: the floor is near zero, and the day reads 7 million against 12 million on either side. |
| 1 Dec | 1,748 of the day's 8,512 pulls fail, including every overnight one, each after about 35 s of work. The overnight caller is one browser tab on one notebook. |
| 2 Dec | 06:20 to 07:20: the hub receives no requests and the project reads about 10 documents. 11:09: V4.116 is deployed, which pages the pull and caps its answer. The crashes stop and the open-tab floor falls to 358,000 an hour. |
| 3 Dec | Diagnosed from the usage counters. The timer jobs are still in place. |

**Two mechanisms, stacked.**

1. **Clock-driven re-reads (rule 1).** Every pull ran `quietSyncs`, and every 60 seconds `syncUp` re-read the whole
   notebook to look for new task components and papers, changed or not. An open tab polled every 20 to 25 seconds,
   idle and hidden (rule 2). So the cost was the size of the notebook times the minutes any tab was open. This is
   still true.
2. **A retry loop on a request that could not succeed (rule 4).** A device that had been away asked for everything it
   had missed. The function read up to 3,000 ops, each holding a whole record, and either ran out of memory at 1 GiB
   or built an answer larger than Cloud Run sends. The device got an error, waited at most 30 seconds, and asked
   again. Each attempt was billed in full. While this went on, the open-tab night floor was about 145,000 reads an
   hour higher than after the fix. Fixed in V4.116.

**Why nobody saw it.** No alert existed. The failure was quiet: a device that could not pull still sent its own
changes, and the sync dot stayed green while every pull failed (fixed in V4.117). The cost arrived as a card charge
weeks later, and a single charge can be a threshold charge, not the month's total.

**How it was found.** The eight steps in §8. The decisive facts were the flat night floor, one function with 97% of
all function time, and the hour on 2 December when the hub fell silent and the project's reads fell to almost
nothing.

**What it teaches.** Each rule in §5 is one line of this story. The `syncUp` plan was reasonable feature work; what it
lacked was one multiplication.

**7 December 2026: V4.116 and V4.117 did not end it.** `firebase_usage.py --days 21 --hourly`: the last seven full
days averaged 10.9 million reads a day (about $6.50 a day at list price), `scientiaHub` had 98% of all function time,
and nights ran at 142,000 to 391,000 reads an hour. In the hub's request log for the 48 hours before, 78% of the reads
came in hours when no browser tab had Scientia on screen: hidden or forgotten tabs pulling every 20 to 25 seconds,
each pull starting the clock-driven jobs. V4.154 is the fix (§11, §13): jobs run on change, an idle tab stops calling
the function, share passes run when the share changed. It needs `firebase deploy --only functions:scientiaHub`;
measure again the morning after.

---

## 13. Open work

The list of 2026-12-03, as it stands after V4.154 (2026-12-07,
[plan](../ClaudesPlan/V4.154_hub_quiet_syncs.md)).

1. ~~**`syncUp` and `syncTicks` run on change.**~~ Done in V4.154: they start only when the hub's `seq` moved since
   they last looked, and read the changed rows from the ops log by cursor (`changesSince`).
2. ~~**`mirrorLibrary` checks before it reads.**~~ Done in V4.154: one `count()` of RM's library between whole mirrors
   (every 30 min), and only while someone is at the notebook.
3. ~~**The web shim stops calling the function when idle.**~~ Done in V4.154: an idle pull is answered in the browser
   from the hub listener; a heartbeat every 2 min while someone is at the notebook.
4. ~~**Stamp before the work.**~~ Done in V4.154: every job a call starts is claimed and stamped in one transaction
   before the work.
5. **The two alarms in §10.** The read-rate alert is one command for Alex: `python3 scripts/firebase_alarms.py --email
   <address>` (V4.154; `--dry-run` first). The budget is still a console step.
6. ~~**A switch.**~~ Done in V4.154: `labConfig/scientiaHub { backgroundSyncs: false }`.
7. ~~**Small fields on hub rows.**~~ Not needed: reading the ops log by cursor reads only the blocks that changed,
   whatever their kind, with no new field, migration or index.
8. ~~**The protocol editor's 10-second heartbeat.**~~ Done in V4.154, as the paper editor's.
9. **New (V4.154):** the desktop bridge still pulls with `wait=0` about every 30 s and is treated as someone at the
   notebook. Cheap after V4.154; change it with the next desktop zip if the bridge is in wide use.

---

## 14. Keeping this document true

- **New timer, scheduled function, background sync or heartbeat:** add its row to §11 in the same change.
- **Prices:** `python3 scripts/firebase_usage.py --prices`. If they differ from §2, change §2 and the constants at the
  top of the script.
- **After a spike:** a dated note in §12 with the numbers, the mechanism and the fix.
- **When an item in §13 ships:** strike it and correct §11.
- **The thresholds in the script** (`READS_PER_DAY_WARN`, `NIGHT_FLOOR_WARN`) describe a lab of about twenty people.
  Raise them only with a reason written here.

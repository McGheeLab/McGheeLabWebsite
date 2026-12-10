/* ================================================================
   ics-scraper.test.js — V4.158: repeating Outlook events
   ================================================================
       node functions/test/ics-scraper.test.js

   Outlook's published feed sends a series once, with an RRULE, plus
   one VEVENT per changed occurrence (same UID, RECURRENCE-ID). This
   pins down the expansion (weekly, monthly by weekday, every other
   month, last weekday, COUNT, all-day yearly), EXDATE, overrides,
   daylight saving in a zone that has it, cancelled and declined
   items, document ids, and the change-only write plan. The Firestore
   plumbing around it needs an emulator and is verified by hand.
   ================================================================ */

'use strict';

process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'test-project';

let I;
try {
  I = require('../ics-scraper')._internal;
} catch (e) {
  console.error('Could not load ics-scraper.js:', e.message);
  process.exit(1);
}

let failed = 0;
let passed = 0;
function check(name, ok, detail) {
  if (ok) { passed += 1; return; }
  failed += 1;
  console.log('FAIL ' + name + (detail !== undefined ? '\n     ' + JSON.stringify(detail) : ''));
}

function feed(...events) {
  return ['BEGIN:VCALENDAR', ...events.flatMap((e) => ['BEGIN:VEVENT', ...e, 'END:VEVENT']), 'END:VCALENDAR', ''].join('\r\n');
}
const MST = 'US Mountain Standard Time';
const lo = Date.UTC(2027, 0, 1);
const hi = Date.UTC(2027, 11, 31);
function docsOf(text, from, to) { return I.buildInstances(I.parseIcs(text), from || lo, to || hi).docs; }
function starts(docs, summary) { return docs.filter((d) => d.summary === summary).map((d) => d.start_at); }

// 1. Weekly on Tuesdays, one date skipped (EXDATE), one moved (RECURRENCE-ID)
{
  const docs = docsOf(feed(
    ['UID:weekly-1', 'SUMMARY:Weekly sync', `DTSTART;TZID=${MST}:20270202T100000`, `DTEND;TZID=${MST}:20270202T110000`,
     'RRULE:FREQ=WEEKLY;UNTIL=20270302T170000Z;INTERVAL=1;BYDAY=TU;WKST=SU', `EXDATE;TZID=${MST}:20270216T100000`],
    ['UID:weekly-1', 'SUMMARY:Weekly sync', `RECURRENCE-ID;TZID=${MST}:20270223T100000`,
     `DTSTART;TZID=${MST}:20270223T150000`, `DTEND;TZID=${MST}:20270223T160000`],
  ));
  check('weekly: four dates, the EXDATE gone, the override moved to 3 pm',
    JSON.stringify(starts(docs, 'Weekly sync').sort()) === JSON.stringify([
      '2027-02-02T10:00:00-07:00', '2027-02-09T10:00:00-07:00', '2027-02-23T15:00:00-07:00', '2027-03-02T10:00:00-07:00']),
    starts(docs, 'Weekly sync'));
  const moved = docs.find((d) => d.start_at === '2027-02-23T15:00:00-07:00');
  check('weekly: the override takes the id of the date it replaces', moved && moved.id === 'ics-weekly-1-20270223T1700', moved && moved.id);
  check('weekly: every occurrence names its series', docs.every((d) => d.recurring_event_id === 'weekly-1'));
  check('weekly: an hour long', docs.every((d) => d.end_at.slice(11, 13) - d.start_at.slice(11, 13) === 1));
}

// 2. Monthly on the 2nd Thursday at 1 pm Pacific: -08:00 in winter, -07:00 in summer
{
  const docs = docsOf(feed(['UID:monthly', 'SUMMARY:Monthly meeting', 'DTSTART;TZID=Pacific Standard Time:20251211T130000',
    'DTEND;TZID=Pacific Standard Time:20251211T140000', 'RRULE:FREQ=MONTHLY;UNTIL=20271209T210000Z;INTERVAL=1;BYDAY=2TH']));
  const s = starts(docs, 'Monthly meeting');
  check('monthly 2nd Thursday: 12 dates in 2027', s.length === 12, s);
  check('monthly 2nd Thursday: Feb 11 at 1 pm PST', s.includes('2027-02-11T13:00:00-08:00'), s);
  check('monthly 2nd Thursday: Jul 8 at 1 pm PDT', s.includes('2027-07-08T13:00:00-07:00'), s);
}

// 3. Every other month on the 2nd Tuesday, and last weekday of the month (BYSETPOS=-1)
{
  const docs = docsOf(feed(
    ['UID:cbp', 'SUMMARY:Program meeting', `DTSTART;TZID=${MST}:20260210T130000`, `DTEND;TZID=${MST}:20260210T140000`,
     'RRULE:FREQ=MONTHLY;UNTIL=20271012T200000Z;INTERVAL=2;BYDAY=2TU'],
    ['UID:eom', 'SUMMARY:Month end', `DTSTART;TZID=${MST}:20270129T090000`, `DTEND;TZID=${MST}:20270129T093000`,
     'RRULE:FREQ=MONTHLY;COUNT=3;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1'],
  ));
  check('every other month: Feb, Apr, Jun, Aug, Oct 2027',
    JSON.stringify(starts(docs, 'Program meeting').map((x) => x.slice(0, 10))) ===
    JSON.stringify(['2027-02-09', '2027-04-13', '2027-06-08', '2027-08-10', '2027-10-12']), starts(docs, 'Program meeting'));
  check('last weekday, COUNT=3: Jan 29, Feb 26, Mar 31',
    JSON.stringify(starts(docs, 'Month end').map((x) => x.slice(0, 10))) === JSON.stringify(['2027-01-29', '2027-02-26', '2027-03-31']),
    starts(docs, 'Month end'));
}

// 4. All-day: a one-off two-day event and a yearly birthday
{
  const docs = docsOf(feed(
    ['UID:wknd', 'SUMMARY:Recruitment weekend', 'DTSTART;VALUE=DATE:20270304', 'DTEND;VALUE=DATE:20270306'],
    ['UID:bday', 'SUMMARY:Birthday', 'DTSTART;VALUE=DATE:20200615', 'DTEND;VALUE=DATE:20200616', 'RRULE:FREQ=YEARLY;BYMONTH=6;BYMONTHDAY=15'],
  ));
  const w = docs.find((d) => d.summary === 'Recruitment weekend');
  check('all-day one-off: dates kept, id unchanged', w && w.start_at === '2027-03-04' && w.end_at === '2027-03-06' && w.all_day && w.id === 'ics-wknd', w);
  const b = docs.filter((d) => d.summary === 'Birthday');
  check('all-day yearly: one in 2027, a day long', b.length === 1 && b[0].start_at === '2027-06-15' && b[0].end_at === '2027-06-16'
    && b[0].id === 'ics-bday-20270615', b);
}

// 5. Cancelled and declined items are left out; an unsupported rule stays one document
{
  const docs = docsOf(feed(
    ['UID:c1', 'SUMMARY:Canceled: Lab meetings', `DTSTART;TZID=${MST}:20270105T090000`, 'RRULE:FREQ=WEEKLY;BYDAY=TU'],
    ['UID:c2', 'SUMMARY:Declined: Seminar', `DTSTART;TZID=${MST}:20270106T120000`],
    ['UID:c3', 'SUMMARY:Gone', 'STATUS:CANCELLED', `DTSTART;TZID=${MST}:20270107T120000`],
    ['UID:odd', 'SUMMARY:Odd rule', `DTSTART;TZID=${MST}:20270108T120000`, 'RRULE:FREQ=YEARLY;BYWEEKNO=20'],
  ));
  check('cancelled and declined: none written', !docs.some((d) => /Canceled|Declined|Gone/.test(d.summary)), docs.map((d) => d.summary));
  const odd = docs.filter((d) => d.summary === 'Odd rule');
  check('unsupported rule: one document, as before V4.158', odd.length === 1 && odd[0].id === 'ics-odd', odd);
}

// 6. The window: occurrences outside it are not written
{
  const docs = docsOf(feed(['UID:pay', 'SUMMARY:Payday', `DTSTART;TZID=${MST}:20251211T080000`, `DTEND;TZID=${MST}:20251211T083000`,
    'RRULE:FREQ=WEEKLY;UNTIL=20271209T150000Z;INTERVAL=2;BYDAY=TH;WKST=SU']), Date.UTC(2027, 0, 1), Date.UTC(2027, 1, 1));
  check('window: biweekly Thursdays in January 2027 only (Jan 7, Jan 21)',
    JSON.stringify(starts(docs, 'Payday').map((x) => x.slice(0, 10))) === JSON.stringify(['2027-01-07', '2027-01-21']), starts(docs, 'Payday'));
}

// 7. The write plan: first run writes all; a quiet run writes nothing; a change writes one; a removal deletes it;
//    a document that only aged out of the window stays
{
  const docs = docsOf(feed(['UID:w', 'SUMMARY:Weekly', `DTSTART;TZID=${MST}:20270105T100000`, `DTEND;TZID=${MST}:20270105T110000`,
    'RRULE:FREQ=WEEKLY;COUNT=3;BYDAY=TU']));
  const first = I.planWrites(null, docs, '2027-01-01');
  check('plan: the first run writes all three', first.writes.length === 3 && first.deletes.length === 0);
  const quiet = I.planWrites(first.next, docs, '2027-01-01');
  check('plan: an unchanged feed writes nothing', quiet.writes.length === 0 && quiet.deletes.length === 0);
  const changed = docs.map((d, i) => (i === 1 ? { ...d, location: 'Room 2' } : d));
  const one = I.planWrites(first.next, changed, '2027-01-01');
  check('plan: one changed occurrence, one write', one.writes.length === 1 && one.writes[0].id === docs[1].id);
  const removed = I.planWrites(first.next, docs.slice(0, 2), '2027-01-01');
  check('plan: a removed occurrence is deleted', removed.deletes.length === 1 && removed.deletes[0] === docs[2].id);
  const aged = I.planWrites(first.next, docs.slice(1), '2027-01-06');
  check('plan: an occurrence that aged out of the window is kept', aged.deletes.length === 0 && !(docs[0].id in aged.next));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

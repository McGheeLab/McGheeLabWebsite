#!/usr/bin/env node
/* seed_grant_card.js — V4.150
 *
 * One-shot, run by Alex: puts a grant written outside RM on the research map
 * from a card file — the grant card (any status), its aims, the link to its
 * grant-writing document in the Manuscript Builder, and the grant it feeds
 * (links.feeds_grant_ids, a feeder grant). First use: the UACC Internal
 * Pilot Award, a feeder of the CRC R01. Plan:
 * CodeLog/ClaudesPlan/V4.150_feeder_grants.md.
 *
 * THE CARD FILE STAYS OUT OF THIS REPOSITORY. It carries a proposal's text
 * and this repository is public. It is written next to the proposal, in the
 * Writing repository (for the UACC IPA: grants/UACC IPA Source-Sink/
 * tools/rm_bundle.py writes rm/grant_card.json beside the paper bundle).
 *
 *   node scripts/seed_grant_card.js --card=<grant_card.json>            # dry run, writes nothing
 *   node scripts/seed_grant_card.js --card=<grant_card.json> --commit   # writes
 *
 * Options:
 *   --feeds=<cardId>  the grant it feeds, when the card file's feeds_match
 *                     rules do not name exactly one grant (the grants are listed)
 *   --draft=<paperId> the builder draft, when the title search finds none or several
 *   --grant=<cardId>  the grant card to fill, when more than one could be it
 *   --no-draft        make the card without a draft link
 *
 * The card file ({ kind: 'rm-grant-card', version: 1 }):
 *   id, title, abbr, one_liner, status (a grant status), answers { aims_sketch,
 *   significance, innovation, agency_fit }, grant_meta { … }, aims [{ id, title,
 *   abbr, one_liner, answers { target_result, how_we_know, feeds, risks } }],
 *   draft_id (the builder draft's id, when known: rm_bundle.py --into writes
 *   it), draft_title (else the draft is found by this exact title),
 *   feeds_match [[regex, …], …] (rules over a grant card's id, title, abbr,
 *   one-liner, funder and mechanism; the first rule that every word of
 *   matches exactly one grant wins), concepts_from_feeds (take the concepts of
 *   the grant it feeds), draft_status (the draft's builder status to set).
 *
 * Writes (with --commit), with the admin SDK:
 *   researchFoci/<id>, researchFoci/<aim ids>   created; never overwritten
 *   projects/<draft>.status                     set to draft_status (merge)
 * The grant it feeds is NOT written: its feeder list is derived
 * (RESEARCH_DATA.feedersOf).
 *
 * A grant card that is already there is FILLED, not duplicated: the card the
 * draft links to (+ New grant makes a card and its draft together), else a
 * grant card with the same title, else the card file's id. Only what it
 * leaves blank is written (abbr, one-liner, the prompts' answers, grant_meta
 * fields, the draft and feeds links, concepts, colour); its status moves only
 * from in_preparation; a description written by hand is kept. Its aims are
 * made only if it has none of its own.
 *
 * Credentials: scripts/service-account.json (gitignored) or
 * GOOGLE_APPLICATION_CREDENTIALS. With FIRESTORE_EMULATOR_HOST set it talks
 * to the emulator only (scripts/tests/seed-grant-card.test.mjs).
 */

const admin = require('firebase-admin');
const path = require('path');
const fs = require('fs');

const COMMIT = process.argv.includes('--commit');
const NO_DRAFT = process.argv.includes('--no-draft');
function arg(name) {
  const a = process.argv.find(x => x.startsWith('--' + name + '='));
  return a ? a.slice(name.length + 3).trim() : null;
}
const CARD_ARG = arg('card'), FEEDS_ARG = arg('feeds'), DRAFT_ARG = arg('draft'), GRANT_ARG = arg('grant');

// research-composer.js TEMPLATES.grant / .aim, in order: the card opens in
// the guided editor with every prompt answered.
const GRANT_TEMPLATE = [['aims_sketch', 'Aims sketch'], ['significance', 'Significance'], ['innovation', 'Innovation'], ['agency_fit', 'Fit']];
const AIM_TEMPLATE = [['target_result', 'Target result'], ['how_we_know', 'How we’ll know'], ['feeds', 'What it feeds'], ['risks', 'Risks']];
const STATUSES = ['in_preparation', 'submitted', 'awarded', 'completed'];
const META_KEYS = ['agency', 'mechanism', 'submit_to', 'submission_url', 'target_deadline', 'scope_html', 'award_number',
  'period_start', 'period_end', 'amount_total', 'major_goals', 'place_of_performance', 'account_numbers'];

function fail(msg) { console.log(msg); process.exit(2); }

/* The card file, checked: a wrong file writes nothing. */
function readCard(p) {
  if (!p) fail('Name the card file: --card=<grant_card.json>.');
  let c;
  try { c = JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { fail('Cannot read the card file ' + p + ': ' + e.message); }
  const errs = [];
  const slug = (s) => typeof s === 'string' && /^[a-z0-9][a-z0-9-]{0,80}$/.test(s);
  const str = (s, max) => typeof s === 'string' && s.trim().length > 0 && s.length <= max;
  const ymd = (s) => s === 'TBD' || (typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s));
  if (c.kind !== 'rm-grant-card' || c.version !== 1) errs.push('kind must be "rm-grant-card", version 1');
  if (!slug(c.id)) errs.push('id: a lowercase slug');
  if (!str(c.title, 300)) errs.push('title');
  if (c.abbr != null && !(typeof c.abbr === 'string' && c.abbr.length <= 40)) errs.push('abbr: at most 40 characters');
  if (!str(c.one_liner, 400)) errs.push('one_liner: at most 400 characters');
  if (STATUSES.indexOf(c.status) === -1) errs.push('status: one of ' + STATUSES.join(', '));
  const a = c.answers || {};
  GRANT_TEMPLATE.forEach(([k]) => { if (a[k] != null && typeof a[k] !== 'string') errs.push('answers.' + k + ': text'); });
  Object.keys(a).forEach((k) => { if (!GRANT_TEMPLATE.some(([t]) => t === k)) errs.push('answers.' + k + ': not a grant prompt'); });
  const gm = c.grant_meta || {};
  Object.keys(gm).forEach((k) => { if (META_KEYS.indexOf(k) === -1) errs.push('grant_meta.' + k + ': not a grant_meta field'); });
  if (gm.target_deadline != null && !ymd(gm.target_deadline)) errs.push('grant_meta.target_deadline: YYYY-MM-DD or TBD');
  ['period_start', 'period_end'].forEach((k) => { if (gm[k] && !ymd(gm[k])) errs.push('grant_meta.' + k + ': YYYY-MM-DD'); });
  if (gm.amount_total != null && !(typeof gm.amount_total === 'number' && gm.amount_total >= 0)) errs.push('grant_meta.amount_total: dollars');
  if (gm.major_goals != null && !(typeof gm.major_goals === 'string' && gm.major_goals.length <= 1500)) errs.push('grant_meta.major_goals: at most 1500 characters');
  if (gm.submission_url && !/^https?:\/\//.test(gm.submission_url)) errs.push('grant_meta.submission_url: http(s)');
  if (!Array.isArray(c.aims)) errs.push('aims: a list (may be empty)');
  (c.aims || []).forEach((m, i) => {
    if (!slug(m.id) || m.id === c.id) errs.push('aims[' + i + '].id: a slug, not the grant\'s');
    if (!str(m.title, 300)) errs.push('aims[' + i + '].title');
    Object.keys(m.answers || {}).forEach((k) => { if (!AIM_TEMPLATE.some(([t]) => t === k)) errs.push('aims[' + i + '].answers.' + k + ': not an aim prompt'); });
  });
  if (c.draft_title != null && !str(c.draft_title, 300)) errs.push('draft_title');
  if (c.draft_id != null && !(typeof c.draft_id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,150}$/.test(c.draft_id))) errs.push('draft_id: a builder paper id');
  if (c.draft_status != null && ['drafting', 'submitted', 'revising', 'rejected', 'published'].indexOf(c.draft_status) === -1) errs.push('draft_status');
  if (c.feeds_match != null) {
    if (!Array.isArray(c.feeds_match) || !c.feeds_match.every((r) => Array.isArray(r) && r.length && r.every((x) => typeof x === 'string'))) errs.push('feeds_match: [[regex, …], …]');
    else c.feeds_match.forEach((r) => r.forEach((x) => { try { new RegExp(x, 'i'); } catch (e) { errs.push('feeds_match: bad regex ' + x); } }));
  }
  if (errs.length) fail('The card file is refused, nothing written:\n  ' + errs.join('\n  '));
  return c;
}

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, ch =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}
// Byte-for-byte the composer's compileDescription().
function compile(template, answers) {
  return template.map(([key, heading]) => {
    const a = (answers[key] || '').trim();
    if (!a) return '';
    const paras = a.split(/\n{2,}/).map(p => '<p>' + esc(p.trim()).replace(/\n/g, '<br>') + '</p>').join('');
    return '<h3>' + esc(heading) + '</h3>' + paras;
  }).filter(Boolean).join('');
}

function initFirestore() {
  if (process.env.FIRESTORE_EMULATOR_HOST) {
    admin.initializeApp({ projectId: process.env.GCLOUD_PROJECT || 'demo-mcgheelab-seed' });
    return { db: admin.firestore(), where: 'the emulator at ' + process.env.FIRESTORE_EMULATOR_HOST };
  }
  const local = path.join(__dirname, 'service-account.json');
  if (fs.existsSync(local)) admin.initializeApp({ credential: admin.credential.cert(require(local)) });
  else admin.initializeApp({ credential: admin.credential.applicationDefault() });
  return { db: admin.firestore(), where: 'production' };
}

// Unset, empty, or the composer's placeholder: what a fill may write over.
function blank(v) {
  return v == null || (typeof v === 'string' && (v.trim() === '' || v.trim() === 'TBD')) || (Array.isArray(v) && v.length === 0);
}
function linksDraft(c, id) {
  return c.source_draft_id === id || (c.grant_meta || {}).promoted_draft_id === id ||
    ((c.links || {}).draft_refs || []).some(r => r && r.id === id);
}

function hay(g) {
  const gm = g.grant_meta || {};
  return [g.id, g.title, g.abbr, g.one_liner, gm.agency, gm.mechanism].filter(Boolean).join(' ');
}
function findFeeds(rules, grants) {
  if (FEEDS_ARG) {
    const hit = grants.find(g => g.id === FEEDS_ARG) || null;
    return { card: hit, why: hit ? '--feeds' : 'No grant card has the id "' + FEEDS_ARG + '"' };
  }
  let last = 'no rule names one grant';
  for (const rule of rules) {
    const hits = grants.filter(g => rule.every(x => new RegExp(x, 'i').test(hay(g))));
    if (hits.length === 1) return { card: hits[0], why: 'matches ' + rule.join(' + ') };
    if (hits.length > 1) { last = hits.length + ' grants match ' + rule.join(' + '); break; }
  }
  return { card: null, why: last };
}

(async () => {
  const card = readCard(CARD_ARG);
  const { db, where } = initFirestore();
  const coll = db.collection('researchFoci');
  const now = new Date().toISOString();
  console.log((COMMIT ? '=== COMMIT' : '=== DRY RUN (no writes; pass --commit)') + ' — ' + where + ' ===');
  console.log('Card     : ' + card.id + ' — "' + card.title + '"');

  const all = (await coll.get()).docs.map(d => Object.assign({ id: d.id }, d.data()));

  // its grant-writing document: --draft, else the card file's draft_id, else its draft_title
  let draft = null;
  const draftId = DRAFT_ARG || card.draft_id || null;
  if (!NO_DRAFT && (draftId || card.draft_title)) {
    if (draftId) {
      const s = await db.collection('projects').doc(draftId).get();
      if (!s.exists) fail('\nNo builder draft has the id "' + draftId + '"' + (DRAFT_ARG ? '.' : ' (the card file\'s draft_id). Pass --draft=<id>.'));
      draft = Object.assign({ id: s.id }, s.data());
    } else {
      const snap = await db.collection('projects').where('title', '==', card.draft_title).get();
      const rows = snap.docs.map(d => Object.assign({ id: d.id }, d.data())).filter(p => (p.paper_type || 'journal') === 'grant');
      if (rows.length !== 1) {
        fail('\n' + (rows.length ? rows.length + ' builder drafts are' : 'No builder draft is') + ' titled "' + card.draft_title + '"' +
          (rows.length ? ': ' + rows.map(p => p.id).join(', ') + '. Pass --draft=<id>.'
            : '.\nImport the paper bundle first (Paper Builder › Import paper), or pass --draft=<id>, or --no-draft.'));
      }
      draft = rows[0];
    }
    console.log('Draft    : ' + draft.id + ' — "' + (draft.title || '') + '" (status ' + (draft.status || '?') + ')');
  } else {
    console.log('Draft    : none');
  }

  // the grant card to fill, if there is one: the draft's, else one with this title, else the card file's id
  let target = null, how = '';
  if (GRANT_ARG) {
    target = all.find(c => c.id === GRANT_ARG && c.level === 'grant') || null;
    if (!target) fail('\nNo grant card has the id "' + GRANT_ARG + '".');
    how = '--grant';
  } else {
    const title = card.title.trim().toLowerCase();
    const rules = [
      ['the card its draft links to', c => c.level === 'grant' && draft && linksDraft(c, draft.id)],
      ['the same title', c => c.level === 'grant' && String(c.title || '').trim().toLowerCase() === title],
      ['the card file\'s id', c => c.id === card.id],
    ];
    for (const [why, test] of rules) {
      const hits = all.filter(test);
      if (hits.length > 1) {
        console.log('\n' + hits.length + ' grant cards could be this one (' + why + '):');
        hits.forEach(g => console.log('  ' + g.id.padEnd(40) + ' ' + String(g.status || '').padEnd(15) + ' ' + (g.title || '')));
        fail('\nRe-run with --grant=<card id>.');
      }
      if (hits.length === 1) { target = hits[0]; how = why; break; }
    }
    if (target && target.level !== 'grant') fail('\n"' + target.id + '" is a ' + target.level + ' card, not a grant. Give the card file another id.');
  }
  const gid = target ? target.id : card.id;
  const grants = all.filter(c => c.level === 'grant' && c.id !== gid);

  // the grant it feeds
  let feeds = null;
  if (card.feeds_match || FEEDS_ARG) {
    const r = findFeeds(card.feeds_match || [], grants);
    if (!r.card) {
      console.log('\nWhich grant does it feed? ' + r.why + '. The grant cards:');
      grants.forEach(g => console.log('  ' + g.id.padEnd(40) + ' ' + String(g.status || '').padEnd(15) + ' ' + (g.title || '')));
      fail('\nRe-run with --feeds=<card id>.');
    }
    feeds = r.card;
    console.log('Feeds    : ' + feeds.id + ' — "' + (feeds.title || '') + '" (' + r.why + ')');
  }

  // the PI: whoever made the grant it feeds, else the first admin
  let author = feeds ? (feeds.created_by || null) : null;
  if (!author) {
    const a = await db.collection('users').where('role', '==', 'admin').limit(1).get();
    author = a.empty ? null : a.docs[0].id;
  }
  const stamp = { created_by: author, created_at: now, updated_by: author, updated_at: now, schema_version: 1 };
  const conceptIds = (card.concepts_from_feeds && feeds) ? ((feeds.links || {}).concept_ids || []).slice() : [];
  const draftRef = draft ? { id: draft.id, title: draft.title || card.title, kind: 'grant' } : null;
  const answers = card.answers || {};
  const members = author ? [author] : [], roles = author ? { [author]: 'lead' } : {};
  const color = feeds ? (feeds.color || '') : '';
  const themeId = feeds ? ((feeds.links || {}).theme_id || null) : null;

  const grantDoc = Object.assign({
    level: 'grant', title: card.title, abbr: card.abbr || '', icon: '', color: color, one_liner: card.one_liner,
    status: card.status, status_source: 'manual',
    template_fields: { template_version: 1, answers: answers },
    description_html: compile(GRANT_TEMPLATE, answers),
    grant_meta: Object.assign({ target_deadline: 'TBD', scope_html: '', award_number: '', period_start: '', period_end: '' },
      card.grant_meta || {}, { promoted_draft_id: draft ? draft.id : null }),
    source_draft_id: draft ? draft.id : null,
    ref_source: draft ? { kind: 'draft_citations', draft_id: draft.id } : null,
    links: {
      specialty_ids: [], concept_ids: conceptIds, grant_ids: [], aim_ids: [], output_ids: [],
      theme_id: themeId,
      draft_refs: draftRef ? [draftRef] : [], patents: [], training_slugs: [], compliance_ids: [],
      feeds_grant_ids: feeds ? [feeds.id] : [],
    },
    member_uids: members, member_roles: roles,
    media: [], overview_blocks: [], published: false, published_at: null, order: 0,
  }, stamp);

  /* A card that is there already: write only what it leaves blank. */
  function fillPatch(ex) {
    const p = {}, said = [];
    const set = (k, v, label) => { p[k] = v; said.push(label || k); };
    const exLinks = ex.links || {};
    if (blank(ex.abbr) && card.abbr) set('abbr', card.abbr);
    if (blank(ex.one_liner)) set('one_liner', card.one_liner, 'one-liner');
    if ((blank(ex.status) || ex.status === 'in_preparation') && ex.status !== card.status) {
      set('status', card.status, 'status ' + (ex.status || 'none') + ' → ' + card.status);
      p.status_source = 'manual';
    }
    const tf = (ex.template_fields && typeof ex.template_fields === 'object') ? ex.template_fields : null;
    const exA = (tf && tf.answers) || {}, merged = Object.assign({}, exA), filled = [];
    GRANT_TEMPLATE.forEach(([k]) => { if (blank(exA[k]) && !blank(answers[k])) { merged[k] = answers[k]; filled.push(k); } });
    if (filled.length) {
      if (tf) p['template_fields.answers'] = merged; else p.template_fields = { template_version: 1, answers: merged };
      said.push('answers: ' + filled.join(', '));
      if (!blank(ex.description_html) && ex.description_html !== compile(GRANT_TEMPLATE, exA)) said.push('(its description, written by hand, is kept)');
      else set('description_html', compile(GRANT_TEMPLATE, merged), 'description');
    }
    const gmIn = Object.assign({}, card.grant_meta || {}, draft ? { promoted_draft_id: draft.id } : {});
    if (ex.grant_meta && typeof ex.grant_meta === 'object') {
      const keys = Object.keys(gmIn).filter(k => blank(ex.grant_meta[k]) && !blank(gmIn[k]));
      keys.forEach(k => { p['grant_meta.' + k] = gmIn[k]; });
      if (keys.length) said.push('grant_meta: ' + keys.join(', '));
    } else {
      set('grant_meta', Object.assign({ target_deadline: 'TBD', scope_html: '', award_number: '', period_start: '', period_end: '' }, gmIn));
    }
    if (draft) {
      if (blank(ex.source_draft_id)) set('source_draft_id', draft.id);
      if (!(exLinks.draft_refs || []).some(r => r && r.id === draft.id)) set('links.draft_refs', admin.firestore.FieldValue.arrayUnion(draftRef), 'draft link');
      if (!ex.ref_source) set('ref_source', { kind: 'draft_citations', draft_id: draft.id }, 'bibliography source');
    }
    if (feeds && (exLinks.feeds_grant_ids || []).indexOf(feeds.id) === -1) set('links.feeds_grant_ids', admin.firestore.FieldValue.arrayUnion(feeds.id), 'feeds ' + feeds.id);
    if (conceptIds.length && blank(exLinks.concept_ids)) set('links.concept_ids', conceptIds, 'concepts ' + JSON.stringify(conceptIds));
    if (themeId && blank(exLinks.theme_id)) set('links.theme_id', themeId, 'theme');
    if (blank(ex.color) && color) set('color', color, 'colour');
    if (blank(ex.member_uids) && author) { set('member_uids', [author], 'lead ' + author); p.member_roles = { [author]: 'lead' }; }
    return { patch: p, said: said };
  }

  // its aims: under the card that is filled (the card file's aim ids follow it), and only if it has none of its own
  const aimId = (id) => (gid !== card.id && id.indexOf(card.id + '-') === 0) ? gid + id.slice(card.id.length) : id;
  const aimDocs = (card.aims || []).map((a, i) => ({ id: aimId(a.id), body: Object.assign({
    level: 'aim', title: a.title, abbr: a.abbr || '', icon: '', color: color, one_liner: a.one_liner || '',
    status: 'planning', status_source: 'manual',
    template_fields: { template_version: 1, answers: a.answers || {} },
    description_html: compile(AIM_TEMPLATE, a.answers || {}),
    grant_meta: null, source_draft_id: null,
    links: { specialty_ids: [], concept_ids: [], grant_ids: [gid], aim_ids: [], output_ids: [],
      theme_id: null, draft_refs: [], patents: [], training_slugs: [] },
    member_uids: members.slice(), member_roles: Object.assign({}, roles),
    media: [], overview_blocks: [], published: false, published_at: null, order: (i + 1) * 10,
  }, stamp) }));
  const mine = aimDocs.map(a => a.id);
  const ownAims = all.filter(c => c.level === 'aim' && ((c.links || {}).grant_ids || []).indexOf(gid) !== -1 && mine.indexOf(c.id) === -1);

  const fill = target ? fillPatch(target) : null;
  if (target) {
    console.log('\nExists   : ' + gid + ' — "' + (target.title || '') + '" (' + how + '); filled, never overwritten');
    console.log('Fill     : ' + (fill.said.length ? fill.said.join('; ') : 'nothing'));
  } else {
    console.log('\nCreate   : ' + card.id + '  grant  status=' + card.status +
      '  concepts=' + JSON.stringify(conceptIds) + (feeds ? '  feeds=' + feeds.id : ''));
  }
  if (ownAims.length) console.log('Aims     : ' + gid + ' has ' + ownAims.length + ' aim' + (ownAims.length === 1 ? '' : 's') + ' of its own, so the card file\'s are not added');
  else aimDocs.forEach(a => console.log((all.some(c => c.id === a.id) ? 'Exists   : ' : 'Create   : ') + a.id + '  aim → ' + gid));
  if (draft && card.draft_status && draft.status !== card.draft_status) console.log('Update   : projects/' + draft.id + '  status ' + (draft.status || '?') + ' → ' + card.draft_status);
  if (card.concepts_from_feeds && feeds && !conceptIds.length) console.log('Note     : ' + feeds.id + ' names no concept, so the card is under none; link one on the map.');

  if (!COMMIT) { console.log('\nDry run — nothing written. Re-run with --commit.'); process.exit(0); }

  if (!target) {
    await coll.doc(card.id).set(grantDoc);
    console.log('\ncreate ' + card.id);
  } else if (fill.said.length) {
    await coll.doc(gid).update(Object.assign({ updated_by: author, updated_at: now }, fill.patch));
    console.log('\nupdate ' + gid + ': ' + fill.said.join('; '));
  } else {
    console.log('\nkeep   ' + gid + ' (nothing blank to fill)');
  }
  if (!ownAims.length) {
    for (const a of aimDocs) {
      if ((await coll.doc(a.id).get()).exists) { console.log('skip   ' + a.id + ' (exists)'); continue; }
      await coll.doc(a.id).set(a.body);
      console.log('create ' + a.id);
    }
  }
  if (draft && card.draft_status && draft.status !== card.draft_status) {
    await db.collection('projects').doc(draft.id).set({ status: card.draft_status, updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
    console.log('update projects/' + draft.id + ' status ' + card.draft_status);
  }
  console.log('\nDone. Lab Management › Grant writing › Grants lists it.');
  process.exit(0);
})().catch(e => { console.error('FAILED:', e.message); process.exit(1); });

/* paper-core-session.js — V4.126 — a paper, open: its state, what can be looked up in it, and the changes made to it.
 *
 * Plan: CodeLog/ClaudesPlan/V4.126_paper_core_session.md (phase 5 of the paper program, slice 3).
 *
 *   var s = PaperCoreSession.create({ paperId, host });
 *   s.state                the paper's state (the connection, the Yjs types, who may edit, presence, filters)
 *   s.findSection(id) …    lookups: sections, blocks, unplaced figures and tables, values, equations, figures,
 *                          tables, section references, the keys cited and where
 *   s.addSection(…) …      changes, each one Yjs transaction: add, delete, move, place and unplace blocks and
 *                          sections, section status, values
 *
 * host (what the page hands in; nothing else from outside is used):
 *   notice(msg)            tell the person something (a change that was refused, and why)
 *   confirm(msg) → bool    ask before deleting a section (the RM page asks with the browser's dialog until slice 8)
 *   userName()             the name to record on a section marked complete or for revision
 *
 * Events (V4.127): s.on(name, fn) → off; s.emit(name, detail). A listener is called with { type, detail }, the shape
 * of the window event it replaces; s.on('*', fn) hears every event as fn(name, detail). Nothing goes to the window:
 * two papers open on one page hear only their own. The RM page relays them to the window for its own modules.
 *   paper-panel-changed      a section's status, or the numbering of equations, figures or tables, may have changed
 *   paper-equations-changed  chips that show a number or a library entry should repaint
 *   paper-values-changed     the value library changed
 *   paper-presence-changed, paper-focus-changed, paper-comment-counts-changed, paper-review-changed,
 *   paper-citations-loaded, paper-value-chip-click, paper-claims-changed
 *
 * Presence and the soft lock on a block (V4.129): s.presenceFor(blockId) (others in it), s.lockHolder(blockId) (the
 * record holding it, `isSelf` when it is this page), s.selfFocusBlockId(), s.focusBlock(blockId), s.releaseLock().
 *
 * Moved from rm/js/paper-editor.js without rewriting: the functions below are the editor's, and the editor's
 * names now point here. The three tree builders are rm/js/paper-tree-build.js's, which the editor had copied.
 */
(function (root) {
  'use strict';

  function create(opts) {
    opts = opts || {};
    var host = opts.host || {};
    ['notice', 'confirm', 'userName'].forEach(function (k) { if (typeof host[k] !== 'function') throw new Error('PaperCoreSession: host.' + k + ' is required'); });
    var ITEM_TOKEN_PREFIX = 'item:';

    /* V4.127 — the session's own events (see the header). */
    var listeners = Object.create(null);
    function on(name, fn) {
      (listeners[name] || (listeners[name] = [])).push(fn);
      return function off() {
        var a = listeners[name];
        var i = a ? a.indexOf(fn) : -1;
        if (i >= 0) a.splice(i, 1);
      };
    }
    function emit(name, detail) {
      var ev = { type: name, detail: detail };
      (listeners[name] || []).slice().forEach(function (fn) {
        try { fn(ev); } catch (e) { console.error('[paper session] a listener for ' + name + ' failed:', e); }
      });
      (listeners['*'] || []).slice().forEach(function (fn) {
        try { fn(name, detail); } catch (e) { console.error('[paper session] a listener for every event failed:', e); }
      });
    }
    function listenerCount() {
      var n = 0;
      for (var k in listeners) n += listeners[k].length;
      return n;
    }
    var state = {
    paperId: opts.paperId || '',
    meta: null,
    conn: null,           // result of PaperYjs.connect (yDoc + presence)
    Y: null,              // Yjs module (cached after connect)
    paperMap: null,       // yDoc.getMap('paper')
    titleY: null,         // Y.Text under paperMap.get('meta')
    sectionsArr: null,    // Y.Array under paperMap.get('sections')
    editable: false,
    viewFilter: 'mixed',
    statusFilter: 'all',  // 'all' | 'draft' | 'needs-review' | 'complete' | 'not-complete'
    activeSectionId: null,
    presenceList: [],
    };

    /* V4.129 — who is in which block, and the soft lock on a block (V3.217), read from the presence list. These were
     * closures on the context the editor drew each block with; the section mount (paper-core-mount.js) hands them on. */
    function presenceFor(blockId) {
      return (state.presenceList || []).filter(function (p) { return !p.isSelf && p.focusBlockId === blockId; });
    }
    /* The first presence record in a block (lowest uid, so every page agrees) holds its lock; the record says whether
     * it is this page's own. The presence layer's 30-second stale check clears a lock its holder left behind. */
    function lockHolder(blockId) {
      if (!blockId) return null;
      var holders = (state.presenceList || []).filter(function (p) { return p.focusBlockId === blockId; });
      if (!holders.length) return null;
      holders.sort(function (a, b) { return (a.uid || '').localeCompare(b.uid || ''); });
      return holders[0];
    }
    function selfFocusBlockId() {
      var self = (state.presenceList || []).find(function (p) { return p.isSelf; });
      return self ? (self.focusBlockId || null) : null;
    }
    function focusBlock(blockId) { if (state.conn) state.conn.setFocusBlock(blockId); }
    function releaseLock() { if (state.conn) state.conn.setFocusBlock(null); }

    /* V4.126 — the one tree builder (rm/js/paper-tree-build.js); the editor had its own copy until now. */
    function appendSectionFromTree(sectionsArr, sec) { return window.PaperTreeBuild.appendSection(sectionsArr, sec, state.Y); }

    function appendBlockFromTree(childrenArr, blk) { return window.PaperTreeBuild.appendBlock(childrenArr, blk, state.Y); }

    function readSectionLabel(secMap) {
      var lbl = secMap.get('label');
      var s = (lbl instanceof state.Y.Text) ? lbl.toString() : String(lbl || '');
      return s || window.PaperSchemas.SECTION_KIND_LABELS[secMap.get('kind')] || 'Untitled';
    }

    function findSection(secId) {
      var arr = state.sectionsArr.toArray();
      for (var i = 0; i < arr.length; i++) {
        if (arr[i].get('id') === secId) return { idx: i, map: arr[i] };
      }
      return null;
    }

    /* ONE table-attr seeder for all three creation paths (addTable /
     * createUnplacedTable / insertBlockAt) — they had drifted (addTable
     * was missing numbered/label/booktabs/header_row/align). Must run
     * inside a transact with `attrs` already attached to the doc. */
    function _seedTableAttrs(attrs) {
      var Y = state.Y;
      attrs.set('rows', 2);
      attrs.set('cols', 2);
      attrs.set('cells', new Y.Map());
      var cells = attrs.get('cells');
      cells.set('0-0', new Y.Text(''));
      cells.set('0-1', new Y.Text(''));
      cells.set('1-0', new Y.Text(''));
      cells.set('1-1', new Y.Text(''));
      attrs.set('caption', new Y.Text(''));
      attrs.set('numbered', true);
      attrs.set('label', '');
      attrs.set('booktabs', true);
      attrs.set('header_row', true);
      attrs.set('align', 'll');
      attrs.set('anchor', 'flow');        // V3.395 — layout intent
      attrs.set('span', 'auto');          // V3.918 — page width only when too wide for a column
      attrs.set('lock', false);
    }

    function addTable(sectionId) {
      var hit = findSection(sectionId);
      if (!hit) return;
      var Y = state.Y;
      state.conn.yDoc.transact(function () {
        var children = hit.map.get('children');
        var m = new Y.Map();
        children.push([m]);
        m.set('id', window.PaperSchemas.shortId('p-'));
        m.set('kind', 'table');
        m.set('status', 'draft');
        m.set('skeleton', new Y.Text(''));
        m.set('body', new Y.Text(''));
        m.set('attrs', new Y.Map());
        _seedTableAttrs(m.get('attrs'));
      }, 'add-table');
    }

    function addEquation(sectionId, opts) {
      var hit = findSection(sectionId);
      if (!hit) return null;
      var Y = state.Y;
      opts = opts || {};
      var blockId = window.PaperSchemas.shortId('p-');
      state.conn.yDoc.transact(function () {
        // Attach-then-mutate pattern (see appendSectionFromTree).
        var children = hit.map.get('children');
        var m = new Y.Map();
        children.push([m]);
        m.set('id', blockId);
        m.set('kind', 'equation');
        m.set('status', 'draft');
        m.set('skeleton', new Y.Text(''));
        m.set('body', new Y.Text(opts.body || ''));
        m.set('attrs', new Y.Map());
        var attrs = m.get('attrs');
        // V3.124 — opts let panel-side "Insert as block" pre-populate
        // a numbered display equation directly. Defaults preserve the
        // pre-V3.124 behavior (display=true, no numbering).
        attrs.set('display', opts.display !== false);
        attrs.set('span', 'column');   // V3.412 — layout span (page = both columns)
        if (opts.numbered) attrs.set('numbered', true);
        if (opts.label) attrs.set('label', opts.label);
      }, 'add-equation');
      return blockId;
    }

    function deleteBlock(sectionId, blockId) {
      var hit = findSection(sectionId);
      if (!hit) return;
      if (_refuseIfOthersIn([blockId], 'this paragraph', 'deleted')) return;   // V4.119
      var children = hit.map.get('children');
      state.conn.yDoc.transact(function () {
        var arr = children.toArray();
        for (var i = 0; i < arr.length; i++) {
          if (arr[i].get('id') === blockId) {
            children.delete(i, 1);
            return;
          }
        }
      }, 'delete-block');
    }

    /* V3.125 — block reorder within a section. Snapshot → delete → re-insert
     * via the attach-then-mutate pattern (same shape as moveSection below).
     * Cross-section moves are out of scope for V3.125. */
    function _findBlockIdx(childrenArr, blockId) {
      var arr = childrenArr.toArray();
      for (var i = 0; i < arr.length; i++) {
        if (arr[i].get('id') === blockId) return i;
      }
      return -1;
    }

    /* V3.127 — recursively snapshot a Y type into a plain JS shape that
     * `_deepHydrateYValue` below can re-create as a fresh Y type. Used by
     * `moveBlockWithinSection` so figure subfigures, table cells, and
     * table caption Y.Texts survive a reorder. */
    function _snapshotYValue(v) {
      if (v == null) return v;
      if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v;
      var Y = state.Y;
      /* Y.Text duck-typed: has toString + length, no forEach/get pair. */
      if (v instanceof Y.Text) {
        return { __ytype: 'text', value: v.toString() };
      }
      if (v instanceof Y.Array) {
        var items = [];
        v.forEach(function (item) { items.push(_snapshotYValue(item)); });
        return { __ytype: 'array', items: items };
      }
      if (v instanceof Y.Map) {
        var entries = {};
        v.forEach(function (val, key) { entries[key] = _snapshotYValue(val); });
        return { __ytype: 'map', entries: entries };
      }
      /* Plain JS object/array (e.g. legacy attrs after extractAttrs). */
      if (Array.isArray(v)) return v.slice();
      if (typeof v === 'object') return Object.assign({}, v);
      return v;
    }

    function _hydrateYValue(snap) {
      if (snap == null) return snap;
      var Y = state.Y;
      if (typeof snap === 'string' || typeof snap === 'number' || typeof snap === 'boolean') return snap;
      if (snap.__ytype === 'text') return new Y.Text(snap.value || '');
      if (snap.__ytype === 'array') {
        var arr = new Y.Array();
        // Y.Array requires attach-then-mutate for nested shared types;
        // we push primitives or hydrated children into a fresh attached
        // array via the parent's transact context.
        return { _isYArraySnapshot: true, items: snap.items };
      }
      if (snap.__ytype === 'map') {
        return { _isYMapSnapshot: true, entries: snap.entries };
      }
      return snap;
    }

    /* Walks an attrs snapshot and writes each value into a fresh Y.Map.
     * Handles nested Y.Array<Y.Map> (subfigures) and Y.Map<Y.Text>
     * (table cells) by attach-then-mutate. */
    function _writeAttrsFromSnapshot(targetAttrs, snapshot) {
      var Y = state.Y;
      Object.keys(snapshot).forEach(function (key) {
        var v = snapshot[key];
        _writeAttrValue(targetAttrs, key, v, Y);
      });
    }

    function _writeAttrValue(parent, key, snap, Y) { return window.PaperTreeBuild.writeAttrValue(parent, key, snap, Y); }

    /* V4.119 — a move deletes the paragraph and re-creates it (Yjs 13 has no
     * move), so whatever a co-author types into it at that moment is lost, and
     * two people moving one paragraph leave it in the paper twice. Until moves
     * are done another way, a paragraph or section someone ELSE is writing in
     * stays where it is, and the page says who. */
    function _othersWritingIn(blockIds) {
      var names = [];
      (state.presenceList || []).forEach(function (p) {
        if (p.isSelf || !p.focusBlockId) return;
        var n = p.name || 'Someone';
        if (blockIds.indexOf(p.focusBlockId) >= 0 && names.indexOf(n) < 0) names.push(n);
      });
      return names;
    }

    function _refuseIfOthersIn(blockIds, what, verb) {
      var names = _othersWritingIn(blockIds);
      if (!names.length) return false;
      var msg = names.join(' and ') + (names.length > 1 ? ' are' : ' is') + ' writing in ' + what +
        '. It cannot be ' + verb + ' until they have finished: what they are typing would be lost.';
      host.notice(msg);
      return true;
    }

    function _blockIdsOf(secMap) {
      var ch = secMap && secMap.get('children');
      return ch ? ch.toArray().map(function (b) { return b.get('id'); }) : [];
    }

    function moveBlockWithinSection(sectionId, blockId, targetIdx) {
      var hit = findSection(sectionId);
      if (!hit) return;
      var children = hit.map.get('children');
      var idx = _findBlockIdx(children, blockId);
      if (idx < 0) return;
      if (targetIdx < 0) targetIdx = 0;
      if (targetIdx > children.length) targetIdx = children.length;
      if (targetIdx === idx || targetIdx === idx + 1) return;
      if (_refuseIfOthersIn([blockId], 'this paragraph', 'moved')) return;
      var Y = state.Y;
      state.conn.yDoc.transact(function () {
        var srcMap = children.get(idx);
        /* V3.127 — capture every Y type on the block recursively so the
         * destination clone faithfully reproduces subfigures (figure),
         * cells (table), caption Y.Text, etc. */
        var snapshot = {
          id: srcMap.get('id'),
          kind: srcMap.get('kind'),
          status: srcMap.get('status'),
          skeleton: _snapshotYValue(srcMap.get('skeleton')),
          skeleton_items: _snapshotYValue(srcMap.get('skeleton_items')),
          body: _snapshotYValue(srcMap.get('body')),
          attrs: _snapshotYValue(srcMap.get('attrs')),
        };
        children.delete(idx, 1);
        var insertAt = targetIdx > idx ? targetIdx - 1 : targetIdx;
        var m = new Y.Map();
        children.insert(insertAt, [m]);
        m.set('id', snapshot.id);
        m.set('kind', snapshot.kind);
        m.set('status', snapshot.status || 'draft');
        _writeAttrValue(m, 'skeleton', snapshot.skeleton, Y);
        if (snapshot.skeleton_items) {
          _writeAttrValue(m, 'skeleton_items', snapshot.skeleton_items, Y);
        }
        _writeAttrValue(m, 'body', snapshot.body, Y);
        m.set('attrs', new Y.Map());
        if (snapshot.attrs && snapshot.attrs.__ytype === 'map') {
          _writeAttrsFromSnapshot(m.get('attrs'), snapshot.attrs.entries);
        }
      }, 'move-block-within-section');
    }

    function moveBlockUp(sectionId, blockId) {
      var hit = findSection(sectionId);
      if (!hit) return;
      var children = hit.map.get('children');
      var idx = _findBlockIdx(children, blockId);
      if (idx <= 0) return;
      moveBlockWithinSection(sectionId, blockId, idx - 1);
    }

    function moveBlockDown(sectionId, blockId) {
      var hit = findSection(sectionId);
      if (!hit) return;
      var children = hit.map.get('children');
      var idx = _findBlockIdx(children, blockId);
      if (idx < 0 || idx >= children.length - 1) return;
      moveBlockWithinSection(sectionId, blockId, idx + 2);
    }

    function moveBlockBefore(sectionId, srcId, targetId) {
      if (srcId === targetId) return;
      var hit = findSection(sectionId);
      if (!hit) return;
      var children = hit.map.get('children');
      var targetIdx = _findBlockIdx(children, targetId);
      if (targetIdx < 0) return;
      moveBlockWithinSection(sectionId, srcId, targetIdx);
    }

    /* V3.132 — block snapshot/hydrate helpers shared by
     * moveBlockWithinSection, placeUnplacedAt, unplaceBlock, and any other
     * cross-container Y.Map move. Y types must be detached from one parent
     * before being attached to another, so a snapshot/hydrate clone is the
     * only safe path. */
    function _snapshotBlockMap(srcMap) {
      return {
        id: srcMap.get('id'),
        kind: srcMap.get('kind'),
        status: srcMap.get('status'),
        skeleton: _snapshotYValue(srcMap.get('skeleton')),
        skeleton_items: _snapshotYValue(srcMap.get('skeleton_items')),
        body: _snapshotYValue(srcMap.get('body')),
        attrs: _snapshotYValue(srcMap.get('attrs')),
      };
    }

    function _hydrateBlockFromSnapshot(m, snapshot) {
      var Y = state.Y;
      m.set('id', snapshot.id);
      m.set('kind', snapshot.kind);
      m.set('status', snapshot.status || 'draft');
      _writeAttrValue(m, 'skeleton', snapshot.skeleton, Y);
      if (snapshot.skeleton_items) {
        _writeAttrValue(m, 'skeleton_items', snapshot.skeleton_items, Y);
      }
      _writeAttrValue(m, 'body', snapshot.body, Y);
      m.set('attrs', new Y.Map());
      if (snapshot.attrs && snapshot.attrs.__ytype === 'map') {
        _writeAttrsFromSnapshot(m.get('attrs'), snapshot.attrs.entries);
      }
    }

    /* V3.132 — unplaced-figure / unplaced-table libraries. Authoring
     * happens in the side panel; the Y.Map block is identical to an
     * in-doc section.children figure/table block. placeUnplacedAt()
     * snapshots the block, deletes it from the library, and re-hydrates
     * inside the destination section's children. */
    function getUnplacedFiguresArr() {
      return state.paperMap ? state.paperMap.get('figure_unplaced') : null;
    }

    function getUnplacedTablesArr() {
      return state.paperMap ? state.paperMap.get('table_unplaced') : null;
    }

    function _findInArrById(arr, blockId) {
      if (!arr || typeof arr.length !== 'number') return -1;
      for (var i = 0; i < arr.length; i++) {
        var m = arr.get(i);
        if (m && m.get('id') === blockId) return i;
      }
      return -1;
    }

    function getUnplacedFigures() {
      var arr = getUnplacedFiguresArr();
      if (!arr) return [];
      var out = [];
      arr.forEach(function (m) { out.push(_figureRowSnapshot(m)); });
      return out;
    }

    function getUnplacedTables() {
      var arr = getUnplacedTablesArr();
      if (!arr) return [];
      var out = [];
      arr.forEach(function (m) { out.push(_tableRowSnapshot(m)); });
      return out;
    }

    function _figureRowSnapshot(m) {
      var attrs = m && m.get && m.get('attrs');
      var Y = state.Y;
      var bodyY = m.get('body');
      return {
        blockId: m.get('id'),
        label: (attrs && attrs.get('label')) || '',
        downloadUrl: (attrs && attrs.get('download_url')) || '',
        caption: (bodyY instanceof Y.Text) ? bodyY.toString() : '',
        numbered: !!(attrs && attrs.get('numbered')),
      };
    }

    function _tableRowSnapshot(m) {
      var attrs = m && m.get && m.get('attrs');
      var Y = state.Y;
      var captionY = attrs && attrs.get('caption');
      return {
        blockId: m.get('id'),
        label: (attrs && attrs.get('label')) || '',
        rows: (attrs && attrs.get('rows')) || 0,
        cols: (attrs && attrs.get('cols')) || 0,
        caption: (captionY instanceof Y.Text) ? captionY.toString() : '',
        numbered: !!(attrs && attrs.get('numbered')),
      };
    }

    function createUnplacedFigure() {
      var arr = getUnplacedFiguresArr();
      if (!arr) return null;
      var Y = state.Y;
      var blockId = window.PaperSchemas.shortId('p-');
      state.conn.yDoc.transact(function () {
        var m = new Y.Map();
        arr.push([m]);
        m.set('id', blockId);
        m.set('kind', 'figure');
        m.set('status', 'draft');
        m.set('skeleton', new Y.Text(''));
        m.set('body', new Y.Text(''));
        m.set('attrs', new Y.Map());
        var attrs = m.get('attrs');
        attrs.set('storage_path', '');
        attrs.set('download_url', '');
        attrs.set('hash', '');
        attrs.set('mime', '');
        attrs.set('width', '\\linewidth');
        attrs.set('placement', 'H');
        attrs.set('centering', true);
        attrs.set('label', '');
        attrs.set('alt', '');
        attrs.set('numbered', true);
        attrs.set('subfigures', new Y.Array());
        attrs.set('anchor', 'flow');        // V3.395 — layout intent
        attrs.set('span', 'column');
        attrs.set('lock', false);
        attrs.set('size_key', 'single');
      }, 'create-unplaced-figure');
      return blockId;
    }

    function createUnplacedTable() {
      var arr = getUnplacedTablesArr();
      if (!arr) return null;
      var Y = state.Y;
      var blockId = window.PaperSchemas.shortId('p-');
      state.conn.yDoc.transact(function () {
        var m = new Y.Map();
        arr.push([m]);
        m.set('id', blockId);
        m.set('kind', 'table');
        m.set('status', 'draft');
        m.set('skeleton', new Y.Text(''));
        m.set('body', new Y.Text(''));
        m.set('attrs', new Y.Map());
        _seedTableAttrs(m.get('attrs'));
      }, 'create-unplaced-table');
      return blockId;
    }

    function findUnplacedYMap(kind, blockId) {
      var arr = (kind === 'figure') ? getUnplacedFiguresArr() : getUnplacedTablesArr();
      if (!arr) return null;
      var i = _findInArrById(arr, blockId);
      if (i < 0) return null;
      return arr.get(i);
    }

    function deleteUnplaced(kind, blockId) {
      var arr = (kind === 'figure') ? getUnplacedFiguresArr() : getUnplacedTablesArr();
      if (!arr) return false;
      var i = _findInArrById(arr, blockId);
      if (i < 0) return false;
      state.conn.yDoc.transact(function () {
        arr.delete(i, 1);
      }, 'delete-unplaced-block');
      return true;
    }

    /* Place an unplaced figure/table at a doc position — snapshot, delete
     * from library, hydrate into section's children. */
    function placeUnplacedAt(kind, blockId, sectionId, idx) {
      var arr = (kind === 'figure') ? getUnplacedFiguresArr() : getUnplacedTablesArr();
      if (!arr) return false;
      var srcIdx = _findInArrById(arr, blockId);
      if (srcIdx < 0) return false;
      var hit = findSection(sectionId);
      if (!hit) return false;
      var children = hit.map.get('children');
      if (idx < 0) idx = 0;
      if (idx > children.length) idx = children.length;
      var Y = state.Y;
      state.conn.yDoc.transact(function () {
        var snapshot = _snapshotBlockMap(arr.get(srcIdx));
        arr.delete(srcIdx, 1);
        var m = new Y.Map();
        children.insert(idx, [m]);
        _hydrateBlockFromSnapshot(m, snapshot);
      }, 'place-unplaced-block');
      return true;
    }

    /* Send an in-doc figure/table block back to the unplaced library. */
    function unplaceBlock(sectionId, blockId) {
      var hit = findSection(sectionId);
      if (!hit) return false;
      var children = hit.map.get('children');
      var idx = _findBlockIdx(children, blockId);
      if (idx < 0) return false;
      var srcMap = children.get(idx);
      var kind = srcMap.get('kind');
      if (kind !== 'figure' && kind !== 'table') return false;
      var arr = (kind === 'figure') ? getUnplacedFiguresArr() : getUnplacedTablesArr();
      if (!arr) return false;
      var Y = state.Y;
      state.conn.yDoc.transact(function () {
        var snapshot = _snapshotBlockMap(srcMap);
        children.delete(idx, 1);
        var m = new Y.Map();
        arr.push([m]);
        _hydrateBlockFromSnapshot(m, snapshot);
      }, 'unplace-block');
      return true;
    }

    /* Move an in-doc block (figure/table/equation) to a new position,
     * possibly across sections. For same-section moves, defers to
     * moveBlockWithinSection. */
    function moveBlockToPosition(srcSectionId, blockId, dstSectionId, dstIdx) {
      if (srcSectionId === dstSectionId) {
        moveBlockWithinSection(srcSectionId, blockId, dstIdx);
        return true;
      }
      var srcHit = findSection(srcSectionId);
      var dstHit = findSection(dstSectionId);
      if (!srcHit || !dstHit) return false;
      var srcChildren = srcHit.map.get('children');
      var dstChildren = dstHit.map.get('children');
      var srcIdx = _findBlockIdx(srcChildren, blockId);
      if (srcIdx < 0) return false;
      if (dstIdx < 0) dstIdx = 0;
      if (dstIdx > dstChildren.length) dstIdx = dstChildren.length;
      if (_refuseIfOthersIn([blockId], 'this paragraph', 'moved')) return false;
      var Y = state.Y;
      state.conn.yDoc.transact(function () {
        var snapshot = _snapshotBlockMap(srcChildren.get(srcIdx));
        srcChildren.delete(srcIdx, 1);
        var m = new Y.Map();
        dstChildren.insert(dstIdx, [m]);
        _hydrateBlockFromSnapshot(m, snapshot);
      }, 'move-block-cross-section');
      return true;
    }

    /* V3.125 — insert a new block of `kind` at position `idx` in section's
     * children array. Used by the inline + Add inserter. Returns the new
     * block id. Mirrors addEquation / addTable (V4.136: addParagraph and addFigure, which nothing called, are gone)
     * but at a specific position rather than push-to-end. */
    function insertBlockAt(sectionId, idx, kind, opts) {
      var hit = findSection(sectionId);
      if (!hit) return null;
      var Y = state.Y;
      var children = hit.map.get('children');
      if (idx < 0) idx = 0;
      if (idx > children.length) idx = children.length;
      var blockId = window.PaperSchemas.shortId('p-');
      opts = opts || {};
      state.conn.yDoc.transact(function () {
        var m = new Y.Map();
        children.insert(idx, [m]);
        m.set('id', blockId);
        m.set('kind', kind);
        m.set('status', 'draft');
        m.set('skeleton', new Y.Text(''));
        m.set('body', new Y.Text(opts.body || ''));
        m.set('attrs', new Y.Map());
        var attrs = m.get('attrs');
        if (kind === 'paragraph') {
          // Skeleton items list (V3.115). Leave empty; renderer migrates.
        } else if (kind === 'subheading') {
          attrs.set('level', opts.level === 3 ? 3 : 2);   // 2 = subsection
        } else if (kind === 'list') {
          attrs.set('list_type', opts.list_type === 'number' ? 'number' : 'bullet');
        } else if (kind === 'equation') {
          attrs.set('display', opts.display !== false);
          attrs.set('span', 'column');   // V3.412
          if (opts.numbered) attrs.set('numbered', true);
          if (opts.label) attrs.set('label', opts.label);
        } else if (kind === 'figure') {
          attrs.set('storage_path', '');
          attrs.set('download_url', '');
          attrs.set('hash', '');
          attrs.set('mime', '');
          attrs.set('width', '\\linewidth');
          attrs.set('placement', 'H');
          attrs.set('centering', true);
          attrs.set('label', '');
          attrs.set('alt', '');
          attrs.set('numbered', true);
          attrs.set('subfigures', new Y.Array());
          attrs.set('anchor', 'flow');      // V3.395 — layout intent
          attrs.set('span', 'column');
          attrs.set('lock', false);
          attrs.set('size_key', 'single');
        } else if (kind === 'table') {
          _seedTableAttrs(attrs);
        }
      }, 'insert-block-at');
      return blockId;
    }

    function moveSection(sectionId, delta) {
      var hit = findSection(sectionId);
      if (!hit) return;
      var idx = hit.idx;
      var target = idx + delta;
      if (target < 0 || target >= state.sectionsArr.length) return;
      if (_refuseIfOthersIn(_blockIdsOf(hit.map), 'this section', 'moved')) return;
      state.conn.yDoc.transact(function () {
        // Snapshot the moving section into a plain JS tree, delete the old
        // Y.Map, then re-insert at target via attach-then-mutate.
        var snapshot = sectionMapToTree(hit.map);
        state.sectionsArr.delete(idx, 1);
        // insertSectionAt helps us insert at a specific index using attach-first.
        var Y = state.Y;
        var m = new Y.Map();
        state.sectionsArr.insert(target, [m]);
        hydrateSectionFromTree(m, snapshot);
      }, 'move-section');
    }

    /* Snapshot a Y.Map section to plain JS, used by move/reorder. */
    function sectionMapToTree(secMap) {
      var Y = state.Y;
      var label = secMap.get('label');
      var labelStr = (label instanceof Y.Text) ? label.toString() : String(label || '');
      var children = [];
      var src = secMap.get('children');
      if (src) src.forEach(function (b) { children.push(blockMapToTree(b)); });
      return {
        id: secMap.get('id'),
        kind: secMap.get('kind'),
        label: labelStr,
        order: secMap.get('order') || 0,
        status: secMap.get('status') || 'draft',
        /* V3.369 — completion survives the snapshot→delete→rehydrate
         * dance of moveSection. */
        completed_at: secMap.get('completed_at') || null,
        completed_by: secMap.get('completed_by') || null,
        /* V3.455 — needs-revision flag metadata survives moves too. */
        revision_by: secMap.get('revision_by') || null,
        revision_at: secMap.get('revision_at') || null,
        /* V3.465 — grant attached-doc upload pointer survives moves too. */
        uploaded_file: secMap.get('uploaded_file') || null,
        /* V3.413 — section styles: survive the reorder snapshot. */
        special: secMap.get('special') || null,
        special_render: secMap.get('special_render') || null,
        appendix: !!secMap.get('appendix'),
        ref_label: secMap.get('ref_label') || null,
        style_overrides: secMap.get('style_overrides') || null,   // V3.742
        children: children,
      };
    }

    function blockMapToTree(b) {
      var Y = state.Y;
      var sk = b.get('skeleton');
      var bd = b.get('body');
      /* Snapshot ALL attrs so they survive moveSection — scalars as-is,
       * deep Y types (table cells/caption, subfigures) via _snapshotYValue
       * (the {__ytype} shapes appendBlockFromTree rehydrates). */
      var attrs = {};
      var ya = b.get('attrs');
      if (ya && typeof ya.forEach === 'function') {
        ya.forEach(function (v, k) {
          attrs[k] = _snapshotYValue(v);
        });
      }
      return {
        id: b.get('id'),
        kind: b.get('kind'),
        status: b.get('status') || 'draft',
        skeleton: (sk instanceof Y.Text) ? sk.toString() : String(sk || ''),
        /* V3.742 — outline items survive a section move (was dropped). */
        skeleton_items: _snapshotYValue(b.get('skeleton_items')),
        body:     (bd instanceof Y.Text) ? bd.toString() : String(bd || ''),
        attrs: attrs,
      };
    }

    /* Hydrate an attached Y.Map with a section tree. m must already be in the doc. */
    function hydrateSectionFromTree(m, sec) {
      var Y = state.Y;
      m.set('id', sec.id);
      m.set('kind', sec.kind);
      m.set('label', new Y.Text(''));
      if (sec.label) m.get('label').insert(0, sec.label);
      m.set('order', sec.order || 0);
      m.set('status', sec.status || 'draft');
      /* V3.369 — completion round-trip (see sectionMapToTree). */
      if (sec.completed_at) m.set('completed_at', sec.completed_at);
      if (sec.completed_by) m.set('completed_by', sec.completed_by);
      /* V3.455 — needs-revision round-trip. */
      if (sec.revision_by) m.set('revision_by', sec.revision_by);
      if (sec.revision_at) m.set('revision_at', sec.revision_at);
      /* V3.465 — grant attached-doc upload pointer round-trip. */
      if (sec.uploaded_file) m.set('uploaded_file', sec.uploaded_file);
      /* V3.413 — section styles round-trip. */
      if (sec.special) m.set('special', sec.special);
      if (sec.special_render) m.set('special_render', sec.special_render);
      if (sec.appendix) m.set('appendix', true);
      if (sec.ref_label) m.set('ref_label', sec.ref_label);
      if (sec.style_overrides && typeof sec.style_overrides === 'object' &&
          Object.keys(sec.style_overrides).length) m.set('style_overrides', sec.style_overrides);   // V3.742
      m.set('children', new Y.Array());
      var children = m.get('children');
      (sec.children || []).forEach(function (blk) {
        appendBlockFromTree(children, blk);
      });
    }

    function deleteSection(sectionId, opts) {
      /* V3.416 — opts.skipConfirm lets the Document view's popover run its
       * own confirm (a nested browser confirm inside the overlay is fine,
       * but the caller owns the phrasing). */
      if (!(opts && opts.skipConfirm) &&
          !host.confirm('Delete this section and all its paragraphs?')) return;
      var hit = findSection(sectionId);
      if (!hit) return;
      state.conn.yDoc.transact(function () {
        state.sectionsArr.delete(hit.idx, 1);
      }, 'delete-section');
      if (state.activeSectionId === sectionId) {
        var arr = state.sectionsArr.toArray();
        state.activeSectionId = arr[0] ? arr[0].get('id') : null;
      }
    }

    /* V3.369/V3.455 — set a section's workflow status. Status + completion
     * are section metadata on the Y.Map, so they sync to every
     * collaborator; the per-section map observer in renderSection
     * re-renders both locally and remotely. */
    function _setSectionStatus(sectionId, status) {
      /* V3.455 — three states: 'draft' (editing, unlocked), 'complete'
       * (locked + final form via completed_at), 'needs-review' (unlocked,
       * red pill — set by the lead author / PI's ⚑). 'needs-review' is
       * already in PaperSchemas.BLOCK_STATUSES, so normalizeTree passes it
       * and every tree round-trip copies it verbatim. */
      if (!state.editable || !state.conn) return;
      if (['draft', 'complete', 'needs-review'].indexOf(status) < 0) return;
      var hit = findSection(sectionId);
      if (!hit) return;
      var name = host.userName();
      state.conn.yDoc.transact(function () {
        hit.map.set('status', status);
        if (status === 'complete') {
          hit.map.set('completed_at', new Date().toISOString());
          hit.map.set('completed_by', name);
        } else {
          hit.map.set('completed_at', null);
          hit.map.set('completed_by', null);
        }
        if (status === 'needs-review') {
          hit.map.set('revision_by', name);
          hit.map.set('revision_at', new Date().toISOString());
        } else {
          hit.map.delete('revision_by');
          hit.map.delete('revision_at');
        }
      }, 'section-status');
      /* Cite numbers / word badges refresh; the map observer already
       * triggered the re-render. */
      emit('paper-panel-changed');
    }

    /* V3.416 — headless section creation (the Document view's Insert menu
     * + the editor palette both funnel here). opts: {special,
     * special_render, atIndex, seedParagraph=true}. Appends, then walks
     * the new section into `atIndex` with the existing moveSection
     * machinery (append-then-reorder — sectionsArr has no insertAt). */
    function addSection(kind, label, opts) {
      if (!state.editable) return null;
      opts = opts || {};
      var schemas = window.PaperSchemas;
      var sec = schemas.newSection(kind, label, state.sectionsArr.length, {
        special: opts.special || null,
        special_render: opts.special_render || null,
      });
      if (opts.seedParagraph !== false) sec.children.push(schemas.newParagraph());
      var newSecId = sec.id;
      state.conn.yDoc.transact(function () {
        appendSectionFromTree(state.sectionsArr, sec);
      }, 'add-section');
      if (typeof opts.atIndex === 'number' && opts.atIndex >= 0 &&
          opts.atIndex < state.sectionsArr.length - 1) {
        var delta = opts.atIndex - (state.sectionsArr.length - 1);
        moveSection(newSecId, delta);
      }
      state.activeSectionId = newSecId;
      return newSecId;
    }

    /* V3.416 — light section listing for menus (singleton greying,
     * landing-position math) without handing out Y types. */
    function getSectionsSummary() {
      var out = [];
      state.sectionsArr.forEach(function (m, i) {
        var labelY = m.get('label');
        out.push({
          id: m.get('id'),
          kind: m.get('kind'),
          label: (labelY && labelY.toString) ? labelY.toString() : String(labelY || ''),
          special: m.get('special') || null,
          index: i,
        });
      });
      return out;
    }

    function _findBlockMapById(blockId) {
      if (!blockId || !state.paperMap) return null;
      var sections = state.paperMap.get('sections');
      if (!sections || typeof sections.forEach !== 'function') return null;
      var hit = null;
      sections.forEach(function (secMap) {
        if (hit) return;
        var children = secMap && secMap.get && secMap.get('children');
        if (!children || typeof children.forEach !== 'function') return;
        children.forEach(function (blk) {
          if (hit) return;
          if (blk && typeof blk.get === 'function' && blk.get('id') === blockId) {
            hit = blk;
          }
        });
      });
      return hit;
    }

    function isItemToken(inner) {
      if (!inner) return false;
      /* Narrative `*` is meaningless for items but strip it defensively
       * so `[@*item:x]` is still excluded from the bibliography. */
      return String(inner).replace(/^\*/, '').indexOf(ITEM_TOKEN_PREFIX) === 0;
    }

    function itemKeyFromToken(inner) {
      return String(inner || '').replace(/^\*/, '').slice(ITEM_TOKEN_PREFIX.length).trim();
    }

    /* Plain-JS projection of the value library, in table order. */
    function getValueEntries() {
      var out = [];
      if (!state.paperMap) return out;
      var lib = state.paperMap.get('value_library');
      if (!lib || typeof lib.forEach !== 'function') return out;
      lib.forEach(function (m) {
        if (!m || typeof m.get !== 'function') return;
        var snapY = m.get('snapshot');
        var snap = { name: '', vendor: '', catalogue_number: '' };
        if (snapY && typeof snapY.get === 'function') {
          snap.name = snapY.get('name') || '';
          snap.vendor = snapY.get('vendor') || '';
          snap.catalogue_number = snapY.get('catalogue_number') || '';
        }
        out.push({
          id: m.get('id') || '',
          key: m.get('key') || '',
          kind: window.PaperSchemas.normalizeValueKind(m.get('kind')),
          note: m.get('note') || '',
          value: m.get('value') || '',
          num: (typeof m.get('num') === 'number') ? m.get('num') : null,
          unit: m.get('unit') || '',
          sigfigs: (typeof m.get('sigfigs') === 'number') ? m.get('sigfigs') : null,
          inv_id: m.get('inv_id') || '',
          inv_kind: m.get('inv_kind') === 'chemical' ? 'chemical' : 'item',
          snapshot: snap,
          format: m.get('format') || window.PaperSchemas.DEFAULT_ITEM_FORMAT,
          refreshed_at: m.get('refreshed_at') || null,
        });
      });
      return out;
    }

    /* Key lookup is case-SENSITIVE and exact: `[!val:MRD]` and
     * `[!val:mrd]` are different keys, matching how citation keys behave.
     * On a duplicate key the first entry wins (the Values page flags the
     * collision rather than silently resolving it here). */
    function getValueByKey(key) {
      if (!key) return null;
      var all = getValueEntries();
      for (var i = 0; i < all.length; i++) {
        if (all[i].key === key) return all[i];
      }
      return null;
    }

    /* Resolve through the ONE shared formatter in paper-schemas so the
     * editor, the Document view and the .tex export can never disagree
     * about what the paper actually says. */
    function resolveValueText(key) {
      var e = getValueByKey(key);
      return e ? window.PaperSchemas.formatValueEntry(e) : null;
    }

    /* ── Value library mutators ──
     * All writes go through here so every caller gets the same transact
     * origin and the same repaint broadcast; a module writing the Y.Array
     * directly would leave stale chips on screen. */
    function _valueLibArr() {
      return state.paperMap ? state.paperMap.get('value_library') : null;
    }

    function _writeValueMap(m, obj, Y) {
      Object.keys(obj).forEach(function (k) {
        if (k === 'snapshot') {
          var sm = m.get('snapshot');
          if (!sm || typeof sm.set !== 'function') { sm = new Y.Map(); m.set('snapshot', sm); }
          Object.keys(obj.snapshot || {}).forEach(function (sk) { sm.set(sk, obj.snapshot[sk]); });
        } else {
          m.set(k, obj[k]);
        }
      });
    }

    function _broadcastValuesChanged() {
      emit('paper-values-changed');
    }

    function addValueEntry(opts) {
      var arr = _valueLibArr();
      if (!arr || !state.conn) return null;
      var Y = state.Y;
      var entry = window.PaperSchemas.newValueEntry(opts || {});
      state.conn.yDoc.transact(function () {
        var m = new Y.Map();
        arr.push([m]);
        _writeValueMap(m, entry, Y);
      }, 'local-values');
      _broadcastValuesChanged();
      return entry;
    }

    function updateValueEntry(id, patch) {
      var arr = _valueLibArr();
      if (!arr || !state.conn || !id) return false;
      var Y = state.Y;
      var found = false;
      state.conn.yDoc.transact(function () {
        arr.forEach(function (m) {
          if (found || !m || typeof m.get !== 'function') return;
          if (m.get('id') !== id) return;
          found = true;
          _writeValueMap(m, patch || {}, Y);
        });
      }, 'local-values');
      if (found) _broadcastValuesChanged();
      return found;
    }

    function deleteValueEntry(id) {
      var arr = _valueLibArr();
      if (!arr || !state.conn || !id) return false;
      var idx = -1, i = 0;
      arr.forEach(function (m) {
        if (idx < 0 && m && typeof m.get === 'function' && m.get('id') === id) idx = i;
        i++;
      });
      if (idx < 0) return false;
      state.conn.yDoc.transact(function () { arr.delete(idx, 1); }, 'local-values');
      _broadcastValuesChanged();
      return true;
    }

    /* V3.649 — every place a [!sec:] token COULD point at, in document
     * order, whether or not it has a ref_label yet.
     *
     * getSectionRefTargets (below) only knows about anchors that already
     * carry a hand-typed `ref_label`, which is why cross-references had no
     * picker: there was nothing to list until the writer had already gone to
     * each section header and invented a label. This walks the real
     * structure instead — sections, and the subheadings nested under them —
     * so the picker can offer everything and mint the label on the way past.
     *
     * Each choice: { id, kind:'section'|'subheading', title, refLabel|null,
     *                sectionId, appendixBoundary }
     */
    function getSectionRefChoices() {
      var out = [];
      var sections = state.sectionsArr;
      if (!sections || typeof sections.forEach !== 'function') return out;
      sections.forEach(function (sec) {
        if (!sec || typeof sec.get !== 'function') return;
        var secId = sec.get('id');
        out.push({
          id: secId,
          kind: 'section',
          title: readSectionLabel(sec),
          refLabel: sec.get('ref_label') || null,
          sectionId: secId,
          appendixBoundary: !!sec.get('appendix'),
        });
        var children = sec.get('children');
        if (!children || typeof children.forEach !== 'function') return;
        children.forEach(function (blk) {
          if (!blk || typeof blk.get !== 'function' || blk.get('kind') !== 'subheading') return;
          var a = blk.get('attrs');
          var bd = blk.get('body');
          out.push({
            id: blk.get('id'),
            kind: 'subheading',
            title: (bd && bd.toString) ? bd.toString() : String(bd || ''),
            refLabel: (a && typeof a.get === 'function' && a.get('ref_label')) || null,
            sectionId: secId,
            appendixBoundary: false,
          });
        });
      });
      return out;
    }

    /* V3.649 — return the anchor's ref_label, minting one from its title if
     * it has none. Mirrors paper-equations' _autoAssignFloatLabel for
     * figures/tables: the writer should never have to invent a label before
     * they can point at something.
     *
     * Slugs collide (two subheadings called "Statistics"), and a collision
     * would silently repoint an existing reference at the wrong heading, so
     * uniqueness is enforced against every label already in the document. */
    function ensureSectionRefLabel(anchorId) {
      if (!anchorId || !state.editable) return null;
      var sections = state.sectionsArr;
      if (!sections || typeof sections.forEach !== 'function') return null;

      var taken = {};
      getSectionRefChoices().forEach(function (c) {
        if (c.refLabel) taken[c.refLabel] = c.id;
      });

      function slugFor(title, id) {
        var base = String(title || '').trim().toLowerCase()
          .replace(/[^a-z0-9\s_-]+/g, '')
          .trim().split(/\s+/).filter(Boolean).slice(0, 5).join('-');
        if (!base) base = String(id || '').replace(/^[a-z]-/, '');
        base = 'sec:' + base.slice(0, 40);
        if (taken[base] == null || taken[base] === id) return base;
        var n = 2;
        while (taken[base + '-' + n] != null) n++;
        return base + '-' + n;
      }

      var result = null;
      sections.forEach(function (sec) {
        if (result || !sec || typeof sec.get !== 'function') return;
        if (sec.get('id') === anchorId) {
          var have = sec.get('ref_label');
          if (have) { result = have; return; }
          var lbl = slugFor(readSectionLabel(sec), anchorId);
          sec.doc.transact(function () { sec.set('ref_label', lbl); }, 'auto-sec-label');
          result = lbl;
          return;
        }
        var children = sec.get('children');
        if (!children || typeof children.forEach !== 'function') return;
        children.forEach(function (blk) {
          if (result || !blk || typeof blk.get !== 'function') return;
          if (blk.get('id') !== anchorId || blk.get('kind') !== 'subheading') return;
          var attrs = blk.get('attrs');
          if (!attrs || typeof attrs.get !== 'function') return;
          var had = attrs.get('ref_label');
          if (had) { result = had; return; }
          var bd = blk.get('body');
          var lbl2 = slugFor((bd && bd.toString) ? bd.toString() : '', anchorId);
          blk.doc.transact(function () { attrs.set('ref_label', lbl2); }, 'auto-sec-label');
          result = lbl2;
        });
      });
      return result;
    }

    /* Map of ref_label → {title, id} across sections + subheading blocks —
     * the anchors a [!sec:label] token can point at. */
    function getSectionRefTargets() {
      var map = {};
      var sections = state.sectionsArr;
      if (!sections || typeof sections.forEach !== 'function') return map;
      sections.forEach(function (sec) {
        if (!sec || typeof sec.get !== 'function') return;
        var rl = sec.get('ref_label');
        if (rl) map[String(rl)] = { title: readSectionLabel(sec), id: sec.get('id') };
        var children = sec.get('children');
        if (children && typeof children.forEach === 'function') {
          children.forEach(function (blk) {
            if (!blk || typeof blk.get !== 'function' || blk.get('kind') !== 'subheading') return;
            var a = blk.get('attrs');
            var brl = a && typeof a.get === 'function' && a.get('ref_label');
            if (brl) {
              var bd = blk.get('body');
              map[String(brl)] = { title: (bd && bd.toString) ? bd.toString() : String(bd || ''), id: blk.get('id') };
            }
          });
        }
      });
      return map;
    }

    /* V3.109 — equation library / numbering helpers. Both walkers read
     * directly from state.paperMap (the active Yjs paper map). They're
     * called from renderParagraphHtml (token expansion), from the
     * equation block renderer (number badge), and from the equations
     * panel UI. The cost is small per call (O(numEquations) for each)
     * and we don't bother caching — Y.Map subscribers in the consuming
     * UIs already debounce re-renders. */
    function getInlineEquationLibrary() {
      if (!state.paperMap) return [];
      var lib = state.paperMap.get('equation_library');
      if (!lib || typeof lib.forEach !== 'function') return [];
      var out = [];
      lib.forEach(function (entry) {
        if (!entry || typeof entry.get !== 'function') return;
        var nameY = entry.get('name');
        var latexY = entry.get('latex');
        // V3.124 — type defaults to 'inline' for legacy V3.109 entries
        // that predate the type field.
        var type = entry.get('type');
        out.push({
          id: entry.get('id') || '',
          name: (nameY && nameY.toString) ? nameY.toString() : String(nameY || ''),
          latex: (latexY && latexY.toString) ? latexY.toString() : String(latexY || ''),
          type: type === 'main' ? 'main' : 'inline',
        });
      });
      return out;
    }

    /* V3.144 — accepts either the raw id (legacy `[!eqi:eq-abc123]`) or
     * a slugified name (new `[!eqi:hookes-law]`). Tries id first, then
     * walks library entries looking for an entry whose slugified name
     * matches. Slug rule mirrors paper-equations.js's `_eqiSlugFromEntry`:
     * lowercase, non-`[a-z0-9_-]` → `-`, strip leading/trailing dashes,
     * cap at 60 chars. */
    function _slugifyEqName(name) {
      var s = (name || '').toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 60);
      return s;
    }

    function getInlineEquationById(idOrName) {
      if (!idOrName || !state.paperMap) return null;
      var lib = state.paperMap.get('equation_library');
      if (!lib || typeof lib.forEach !== 'function') return null;
      var hit = null;
      /* Pass 1: id match (legacy + still produced when name is empty). */
      lib.forEach(function (entry) {
        if (hit) return;
        if (entry && typeof entry.get === 'function' && entry.get('id') === idOrName) {
          hit = entry;
        }
      });
      /* Pass 2: slugified name match. */
      if (!hit) {
        lib.forEach(function (entry) {
          if (hit) return;
          if (!entry || typeof entry.get !== 'function') return;
          var nm = entry.get('name');
          var s = (nm && nm.toString) ? nm.toString() : String(nm || '');
          if (s && _slugifyEqName(s) === idOrName) hit = entry;
        });
      }
      if (!hit) return null;
      var nameY = hit.get('name');
      var latexY = hit.get('latex');
      return {
        id: hit.get('id'),
        name: (nameY && nameY.toString) ? nameY.toString() : String(nameY || ''),
        latex: (latexY && latexY.toString) ? latexY.toString() : String(latexY || ''),
        _yMap: hit,
      };
    }

    /* Doc-order traversal of all equation blocks where attrs.numbered=true
     * AND attrs.display=true. Returns one entry per numbered equation:
     *   { blockId, label, num, latex }
     * Numbers are 1-based. label defaults to 'eq:<blockId>' when
     * attrs.label is unset, so the LaTeX export still compiles. */
    function getNumberedEquations() {
      if (!state.paperMap) return [];
      var sections = state.paperMap.get('sections');
      if (!sections || typeof sections.forEach !== 'function') return [];
      var out = [];
      sections.forEach(function (secMap) {
        var children = secMap && secMap.get && secMap.get('children');
        if (!children || typeof children.forEach !== 'function') return;
        children.forEach(function (blk) {
          if (!blk || typeof blk.get !== 'function') return;
          if (blk.get('kind') !== 'equation') return;
          var attrs = blk.get('attrs');
          if (!attrs || typeof attrs.get !== 'function') return;
          if (!attrs.get('numbered')) return;
          if (!attrs.get('display')) return;
          var blockId = blk.get('id');
          var bodyY = blk.get('body');
          out.push({
            blockId: blockId,
            label: attrs.get('label') || ('eq:' + blockId),
            num: out.length + 1,
            latex: (bodyY && bodyY.toString) ? bodyY.toString() : String(bodyY || ''),
          });
        });
      });
      return out;
    }

    function getNumberedEquationByLabel(label) {
      if (!label) return null;
      var all = getNumberedEquations();
      for (var i = 0; i < all.length; i++) {
        if (all[i].label === label) return all[i];
      }
      return null;
    }

    /* V3.115 — figure walkers. Doc-order traversal of `sections → children`
     * filtered to `kind === 'figure'`. Returns plain JS projections so
     * the caller can read without holding Y refs.
     *
     * getAllFigures() — every figure block in the doc, with `numbered`
     *                  reflecting attrs.numbered and `num` populated only
     *                  when numbered=true (1-based across numbered ones in
     *                  doc order).
     * getNumberedFigures() — filter to `numbered !== false` AND assign
     *                  sequential numbers. Used for [!fig:label] resolution.
     * getNumberedFigureByLabel(label) — lookup by label across numbered figs.
     */
    /* V3.915 — an imported LaTeX figure / table names itself in its own
     * \label{} (attrs.raw_tex), which \cref{} and [!tab:…] refer to. */
    function _rawTexLabel(raw) {
      var m = /\\label\{([^}]*)\}/.exec(String(raw || ''));
      return m ? m[1] : '';
    }

    function getAllFigures() {
      if (!state.paperMap) return [];
      var sections = state.paperMap.get('sections');
      if (!sections || typeof sections.forEach !== 'function') return [];
      var out = [];
      var numCounter = 0;
      sections.forEach(function (secMap) {
        var children = secMap && secMap.get && secMap.get('children');
        if (!children || typeof children.forEach !== 'function') return;
        children.forEach(function (blk) {
          if (!blk || typeof blk.get !== 'function') return;
          if (blk.get('kind') !== 'figure') return;
          var attrs = blk.get('attrs');
          if (!attrs || typeof attrs.get !== 'function') return;
          var blockId = blk.get('id');
          var numbered = attrs.get('numbered') !== false;  // default true
          var num = numbered ? (++numCounter) : null;
          var bodyY = blk.get('body');
          var captionPreview = (bodyY && bodyY.toString) ? bodyY.toString() : '';
          // Trim to first line for the panel preview.
          var firstNewline = captionPreview.indexOf('\n');
          if (firstNewline >= 0) captionPreview = captionPreview.slice(0, firstNewline);
          var subfigures = [];
          var sf = attrs.get('subfigures');
          if (sf && typeof sf.forEach === 'function') {
            sf.forEach(function (m) {
              if (!m || typeof m.get !== 'function') return;
              subfigures.push({
                id: m.get('id') || '',
                label: m.get('label') || '',
              });
            });
          }
          out.push({
            blockId: blockId,
            label: attrs.get('label') || _rawTexLabel(attrs.get('raw_tex')),   // V3.915
            numbered: numbered,
            num: num,
            captionPreview: captionPreview,
            downloadUrl: attrs.get('download_url') || '',
            alt: attrs.get('alt') || '',
            subfigures: subfigures,
          });
        });
      });
      return out;
    }

    function getNumberedFigures() {
      return getAllFigures().filter(function (f) { return f.numbered === true; });
    }

    function getNumberedFigureByLabel(label) {
      if (!label) return null;
      var all = getNumberedFigures();
      for (var i = 0; i < all.length; i++) {
        if (all[i].label === label) return all[i];
      }
      return null;
    }

    /* V3.120 — table walkers. Same shape as figures but no subfigures.
     * Each entry: {blockId, label, num, captionPreview, rows, cols,
     *              booktabs, header_row}. */
    function getAllTables() {
      if (!state.paperMap) return [];
      var sections = state.paperMap.get('sections');
      if (!sections || typeof sections.forEach !== 'function') return [];
      var out = [];
      var numCounter = 0;
      sections.forEach(function (secMap) {
        var children = secMap && secMap.get && secMap.get('children');
        if (!children || typeof children.forEach !== 'function') return;
        children.forEach(function (blk) {
          if (!blk || typeof blk.get !== 'function') return;
          if (blk.get('kind') !== 'table') return;
          var attrs = blk.get('attrs');
          if (!attrs || typeof attrs.get !== 'function') return;
          var blockId = blk.get('id');
          var numbered = attrs.get('numbered') !== false;
          /* V3.918 — an imported table with no \caption has no number in
           * the PDF (TeX numbers captions), so it takes none here either */
          var rawT = attrs.get('raw_tex');
          if (numbered && rawT && !attrs.get('rows') && !/\\caption(?!\*)\s*[\[{]/.test(String(rawT))) numbered = false;
          var num = numbered ? (++numCounter) : null;
          var captionY = attrs.get('caption');
          var captionPreview = '';
          if (captionY && captionY.toString) {
            captionPreview = captionY.toString();
            var firstNewline = captionPreview.indexOf('\n');
            if (firstNewline >= 0) captionPreview = captionPreview.slice(0, firstNewline);
          } else if (typeof captionY === 'string') {
            captionPreview = captionY;
          }
          out.push({
            blockId: blockId,
            label: attrs.get('label') || _rawTexLabel(attrs.get('raw_tex')),   // V3.915
            numbered: numbered,
            num: num,
            captionPreview: captionPreview,
            rows: attrs.get('rows') || 0,
            cols: attrs.get('cols') || 0,
            booktabs: attrs.get('booktabs') !== false,
            header_row: attrs.get('header_row') !== false,
          });
        });
      });
      return out;
    }

    function getNumberedTables() {
      return getAllTables().filter(function (t) { return t.numbered === true; });
    }

    function getNumberedTableByLabel(label) {
      if (!label) return null;
      var all = getNumberedTables();
      for (var i = 0; i < all.length; i++) {
        if (all[i].label === label) return all[i];
      }
      return null;
    }

    /* V3.122 — collect every Pandoc-style [@key] citation in the document.
     * Walks: paragraph bodies, paragraph skeleton bullet text, figure block
     * bodies (captions), table block attrs.caption Y.Text. Returns a unique
     * sorted array of citation keys. */
    /* V3.645 — ONE traversal of every prose surface in the paper, shared
     * by getCitedKeysInPaper and getKeyUsages. Previously this walk was
     * inlined in getCitedKeysInPaper; a second hand-synced copy is
     * exactly how a key used in a table caption ends up invisible to the
     * usage panel while showing up fine in the bibliography.
     *
     * cb(text, meta) where meta = {sectionId, sectionLabel, blockId,
     * kind, field}. `field` distinguishes the several texts a single
     * block can own (body vs skeleton bullet vs table caption). */
    function walkProseTexts(cb) {
      if (!state.paperMap) return;
      var sections = state.paperMap.get('sections');
      if (!sections || typeof sections.forEach !== 'function') return;

      function yTextStr(y) {
        if (!y) return '';
        if (typeof y === 'string') return y;
        if (typeof y.toString === 'function') return y.toString();
        return '';
      }

      sections.forEach(function (secMap) {
        if (!secMap || typeof secMap.get !== 'function') return;
        var children = secMap.get('children');
        if (!children || typeof children.forEach !== 'function') return;
        var secKind = secMap.get('kind');
        var secLabel = secMap.get('label') ||
          (window.PaperSchemas.SECTION_KIND_LABELS || {})[secKind] || secKind || '';
        var secId = secMap.get('id') || '';

        children.forEach(function (blk) {
          if (!blk || typeof blk.get !== 'function') return;
          var kind = blk.get('kind');
          var blockId = blk.get('id') || '';
          function emit(text, field) {
            if (text) cb(text, {
              sectionId: secId, sectionLabel: secLabel,
              blockId: blockId, kind: kind, field: field,
            });
          }
          // body holds the prose for paragraphs / figure captions / subheadings / lists.
          if (kind === 'paragraph' || kind === 'figure' || kind === 'subheading' || kind === 'list') {
            emit(yTextStr(blk.get('body')), 'body');
          }
          // V3.115 — skeleton bullets carry their own text Y.Texts.
          if (kind === 'paragraph') {
            var skItems = blk.get('skeleton_items');
            if (skItems && typeof skItems.forEach === 'function') {
              skItems.forEach(function (it, idx) {
                if (it && typeof it.get === 'function') {
                  emit(yTextStr(it.get('text')), 'skeleton:' + idx);
                }
              });
            }
            // Legacy skeleton Y.Text fallback.
            var legacy = blk.get('skeleton');
            if (legacy) emit(yTextStr(legacy), 'skeleton');
          }
          // V3.120 — table caption is now a Y.Text inside attrs.
          if (kind === 'table') {
            var attrs = blk.get('attrs');
            if (attrs && typeof attrs.get === 'function') {
              emit(yTextStr(attrs.get('caption')), 'caption');
            }
          }
        });
      });
    }

    function getCitedKeysInPaper() {
      var keys = Object.create(null);
      walkProseTexts(function (text) {
        /* V3.920 — \cite{a,b} in the paper's own LaTeX counts too (the PDF
         * cites it; the Document view's References left it out) */
        var rc = /\\(?:cite|citep|citet|citealp|citealt|citeauthor|citeyear|parencite|textcite|autocite)\*?(?:\[[^\]]*\]){0,2}\{([^}]*)\}/g, mc;
        while ((mc = rc.exec(text))) {
          mc[1].split(',').forEach(function (k) { k = (k || '').trim(); if (k && /^[\w:.\-+/]+$/.test(k)) keys[k] = true; });
        }
        var re = /\[@([^\]\n]+)\]/g;
        var m;
        while ((m = re.exec(text))) {
          /* V3.645 — `[@item:KEY]` is an inventory reference sharing the
           * citation namespace. Excluded here or it would show up on the
           * References page and in refs.bib as a phantom entry. */
          if (isItemToken(m[1])) continue;
          m[1].split(/\s*;\s*@?/).forEach(function (k) {
            /* V3.344 — a leading `*` (narrative citation) is not part of
             * the key. */
            k = (k || '').trim().replace(/^\*/, '');
            if (k && /^[\w:.\-+/]+$/.test(k)) keys[k] = true;
          });
        }
      });
      var arr = Object.keys(keys);
      arr.sort();
      return arr;
    }

    /* V3.645 — expand [start,end) out to the sentence containing it, in
     * the SOURCE text. Working on source (not rendered) text matters: a
     * resolved value like "0.5 µm" would otherwise create a false
     * sentence break at its decimal point. Bails to the whole paragraph
     * when no clean boundary is found. */
    function extractSentence(text, start, end) {
      var lo = 0, hi = text.length;
      var i;
      /* Backwards: a boundary is .!? followed by whitespace, where the
       * next non-space character starts a new sentence (uppercase, digit
       * or an opening bracket). The uppercase test is what keeps "e.g."
       * and "Fig." from splitting mid-sentence. */
      for (i = start - 1; i > 0; i--) {
        if (text[i] === '\n') { lo = i + 1; break; }
        if ('.!?'.indexOf(text[i]) >= 0 && /\s/.test(text[i + 1] || ' ')) {
          var j = i + 1;
          while (j < text.length && /\s/.test(text[j])) j++;
          var nxt = text[j];
          if (nxt && (nxt === nxt.toUpperCase()) && /[A-Za-z0-9[]/.test(nxt)) { lo = j; break; }
        }
      }
      /* Forwards: first .!? followed by whitespace or end of text. */
      for (i = end; i < text.length; i++) {
        if (text[i] === '\n') { hi = i; break; }
        if ('.!?'.indexOf(text[i]) >= 0) {
          var after = text[i + 1];
          if (after === undefined || /\s/.test(after)) { hi = i + 1; break; }
        }
      }
      var out = text.slice(lo, hi).trim();
      return out || text.trim();
    }

    /* V3.645 — every place each value key is used, for the fold-out
     * context panel. Returns { key: [ {sectionId, sectionLabel, blockId,
     * kind, field, offset, token, sentence} ] }. Both namespaces are
     * collected into one map because they share one table. */
    function getKeyUsages() {
      var byKey = Object.create(null);
      walkProseTexts(function (text, meta) {
        var re = /\[!val:([A-Za-z0-9][\w-]*)\]|\[@item:([A-Za-z0-9][\w-]*)\]/g;
        var m;
        while ((m = re.exec(text))) {
          var key = m[1] || m[2];
          if (!key) continue;
          (byKey[key] || (byKey[key] = [])).push({
            sectionId: meta.sectionId, sectionLabel: meta.sectionLabel,
            blockId: meta.blockId, kind: meta.kind, field: meta.field,
            offset: m.index, token: m[0],
            sentence: extractSentence(text, m.index, m.index + m[0].length),
          });
        }
      });
      return byKey;
    }

    /* ── V4.164 — what the lab notebook sends to a manuscript (Gabe, 10 Dec 2026: "If you add something to the
     * manuscript via the notebook, it mirrors to the RM side"; plan: CodeLog/ClaudesPlan/V4.164_manuscript_sockets.md).
     * The notebook places a figure, an equation or a table as RM's own Add does (a block in a section), and keeps it
     * as the component it came from changes; a note is a link at its section (kept in the paper's `meta` map, one key
     * per link, so two people adding links at once both keep theirs, and nothing that reads the paper's blocks ever
     * meets one); a value joins the value library. These writers are generic: a page of RM can use them too. ── */

    /** Where a block is in the paper's sections: { secMap, sectionId, index, blockMap }, or null. */
    function locateBlock(blockId) {
      var secs = state.sectionsArr ? state.sectionsArr.toArray() : [];
      for (var i = 0; i < secs.length; i++) {
        var kids = secs[i] && secs[i].get && secs[i].get('children');
        if (!kids) continue;
        var arr = kids.toArray();
        for (var j = 0; j < arr.length; j++) {
          if (arr[j] && arr[j].get && arr[j].get('id') === blockId) return { secMap: secs[i], sectionId: secs[i].get('id'), index: j, blockMap: arr[j] };
        }
      }
      return null;
    }

    /** Plain values into a block's attrs, in one change; a key given null is removed. → false when there is no such block. */
    function setBlockAttrs(blockId, patch, origin) {
      var blk = _findBlockMapById(blockId);
      var attrs = blk && blk.get('attrs');
      if (!attrs || !patch) return false;
      state.conn.yDoc.transact(function () {
        Object.keys(patch).forEach(function (k) {
          var v = patch[k];
          if (v === null || v === undefined) attrs.delete(k);
          else if (attrs.get(k) !== v) attrs.set(k, v);
        });
      }, origin || 'set-block-attrs');
      return true;
    }

    /* a Y.Text made `text`, changing only what differs (the common start and end stay, so a caret elsewhere in it keeps its place) */
    function _setYText(t, text) {
      var cur = t.toString();
      if (cur === text) return false;
      var a = 0;
      while (a < cur.length && a < text.length && cur.charCodeAt(a) === text.charCodeAt(a)) a++;
      var b = 0;
      while (b < cur.length - a && b < text.length - a && cur.charCodeAt(cur.length - 1 - b) === text.charCodeAt(text.length - 1 - b)) b++;
      if (cur.length - a - b > 0) t.delete(a, cur.length - a - b);
      if (text.length - a - b > 0) t.insert(a, text.slice(a, text.length - b));
      return true;
    }

    /** A block's text made `text`: its `body`, or a text kept in its attrs (a table's `caption`). → false when there is no such block. */
    function setBlockText(blockId, key, text, origin) {
      var blk = _findBlockMapById(blockId);
      if (!blk) return false;
      var Y = state.Y, holder = key === 'body' ? blk : blk.get('attrs');
      if (!holder) return false;
      text = String(text == null ? '' : text);
      state.conn.yDoc.transact(function () {
        var t = holder.get(key);
        if (!(t instanceof Y.Text)) { t = new Y.Text(); holder.set(key, t); }
        _setYText(t, text);
      }, origin || 'set-block-text');
      return true;
    }

    /** V4.164 — sending table data (Gabe: "Build a way to send table data"): a table's grid made `grid` (rows of
     * strings), in one change. opts.header_row (bool), opts.caption (text), opts.align (one letter per column; 'l' each
     * when absent). The cells are written whole, as the side panel's structural edits write them; merges, widths and
     * cell styles are dropped only when the shape changes. Refused while someone else is writing in the table (what they
     * type would be lost): → 'busy'; false when there is no such table; else true. */
    function writeTableGrid(blockId, grid, opts) {
      opts = opts || {};
      var blk = _findBlockMapById(blockId);
      if (!blk || blk.get('kind') !== 'table') return false;
      if (_othersWritingIn([blockId]).length) return 'busy';
      var Y = state.Y, attrs = blk.get('attrs');
      if (!attrs) return false;
      grid = Array.isArray(grid) ? grid : [];
      var rows = Math.max(1, grid.length), cols = 1;
      grid.forEach(function (r) { if (Array.isArray(r)) cols = Math.max(cols, r.length); });
      var reshaped = attrs.get('rows') !== rows || attrs.get('cols') !== cols;
      state.conn.yDoc.transact(function () {
        attrs.set('rows', rows);
        attrs.set('cols', cols);
        var cells = new Y.Map();
        attrs.set('cells', cells);                 // integrated before it is filled
        for (var r = 0; r < rows; r++) {
          for (var c = 0; c < cols; c++) {
            var t = new Y.Text();
            cells.set(r + '-' + c, t);
            var v = (grid[r] || [])[c];
            v = v == null ? '' : String(v);
            if (v) t.insert(0, v);
          }
        }
        if (reshaped) ['merges_json', 'widths_json', 'cell_styles_json', 'row_heights_json'].forEach(function (k) { attrs.delete(k); });
        var al = String(opts.align || '');
        if (al.length !== cols) al = new Array(cols + 1).join('l');
        attrs.set('align', al);
        if (typeof opts.header_row === 'boolean') attrs.set('header_row', opts.header_row);
        if (opts.caption != null) {
          var cap = attrs.get('caption');
          if (!(cap instanceof Y.Text)) { cap = new Y.Text(); attrs.set('caption', cap); }
          _setYText(cap, String(opts.caption));
        }
      }, 'table-grid');
      return true;
    }

    /* ── the equation library (the side panel keeps its own writers; these are the same writes, for a page without it) ── */
    function _eqLibEntry(id) {
      var lib = state.paperMap && state.paperMap.get('equation_library'), hit = null, at = -1, i = 0;
      if (lib && typeof lib.forEach === 'function') lib.forEach(function (e) { if (!hit && e && e.get && e.get('id') === id) { hit = e; at = i; } i++; });
      return { lib: lib, entry: hit, index: at };
    }
    /** A new entry: { name, latex, type: 'main' | 'inline' } → its id (null when the paper has no library yet). */
    function addEquationEntry(opts) {
      opts = opts || {};
      var lib = state.paperMap && state.paperMap.get('equation_library');
      if (!lib) return null;
      var Y = state.Y, id = window.PaperSchemas.shortId('eq-');
      state.conn.yDoc.transact(function () {
        var m = new Y.Map();
        lib.push([m]);
        m.set('id', id);
        m.set('name', new Y.Text(String(opts.name || '')));
        m.set('latex', new Y.Text(String(opts.latex || '')));
        m.set('type', opts.type === 'main' ? 'main' : 'inline');
      }, 'eq-library-add');
      emit('paper-equations-changed');
      return id;
    }
    /** An entry's name and LaTeX made those given (only what is given). → false when there is no such entry. */
    function updateEquationEntry(id, patch) {
      var f = _eqLibEntry(id), Y = state.Y;
      if (!f.entry || !patch) return false;
      state.conn.yDoc.transact(function () {
        ['name', 'latex'].forEach(function (k) {
          if (typeof patch[k] !== 'string') return;
          var t = f.entry.get(k);
          if (!(t instanceof Y.Text)) { t = new Y.Text(); f.entry.set(k, t); }
          _setYText(t, patch[k]);
        });
      }, 'eq-library-update');
      emit('paper-equations-changed');
      return true;
    }
    function deleteEquationEntry(id) {
      var f = _eqLibEntry(id);
      if (!f.entry) return false;
      state.conn.yDoc.transact(function () { f.lib.delete(f.index, 1); }, 'eq-library-delete');
      emit('paper-equations-changed');
      return true;
    }

    /* ── note links: a note of the lab notebook, linked at a section (RM shows it as a link that opens the note) ──
     * meta['sisnote:<key>'] = { docId, title, sectionId, by, byName, at } */
    var NOTE_LINK = 'sisnote:';
    function _metaMap() { return state.paperMap ? state.paperMap.get('meta') : null; }
    /** The paper's note links (at one section when sectionId is given), oldest first. */
    function getNoteLinks(sectionId) {
      var meta = _metaMap(), out = [];
      if (!meta || typeof meta.forEach !== 'function') return out;
      meta.forEach(function (v, k) {
        if (String(k).indexOf(NOTE_LINK) !== 0 || !v || typeof v !== 'object') return;
        if (sectionId && v.sectionId !== sectionId) return;
        out.push(Object.assign({}, v, { key: String(k).slice(NOTE_LINK.length) }));
      });
      out.sort(function (a, b) { return (a.at || 0) - (b.at || 0) || (a.key < b.key ? -1 : 1); });
      return out;
    }
    /** A note link written (made or changed): link = { docId, title, sectionId, by, byName, at }. */
    function setNoteLink(key, link) {
      var meta = _metaMap();
      if (!meta || !key || !link) return false;
      var v = { docId: String(link.docId || ''), title: String(link.title || ''), sectionId: String(link.sectionId || ''),
        by: String(link.by || ''), byName: String(link.byName || ''), at: +link.at || Date.now() };
      state.conn.yDoc.transact(function () { meta.set(NOTE_LINK + key, v); }, 'note-link');
      emit('paper-note-links-changed');
      return true;
    }
    function deleteNoteLink(key) {
      var meta = _metaMap();
      if (!meta || !meta.has(NOTE_LINK + key)) return false;
      state.conn.yDoc.transact(function () { meta.delete(NOTE_LINK + key); }, 'note-link');
      emit('paper-note-links-changed');
      return true;
    }

    return {
      state: state,
      on: on,
      emit: emit,
      listenerCount: listenerCount,
      presenceFor: presenceFor,
      lockHolder: lockHolder,
      selfFocusBlockId: selfFocusBlockId,
      focusBlock: focusBlock,
      releaseLock: releaseLock,
      findSection: findSection,
      _seedTableAttrs: _seedTableAttrs,
      addTable: addTable,
      addEquation: addEquation,
      deleteBlock: deleteBlock,
      _findBlockIdx: _findBlockIdx,
      _snapshotYValue: _snapshotYValue,
      _hydrateYValue: _hydrateYValue,
      _writeAttrsFromSnapshot: _writeAttrsFromSnapshot,
      _writeAttrValue: _writeAttrValue,
      _othersWritingIn: _othersWritingIn,
      _refuseIfOthersIn: _refuseIfOthersIn,
      _blockIdsOf: _blockIdsOf,
      moveBlockWithinSection: moveBlockWithinSection,
      moveBlockUp: moveBlockUp,
      moveBlockDown: moveBlockDown,
      moveBlockBefore: moveBlockBefore,
      _snapshotBlockMap: _snapshotBlockMap,
      _hydrateBlockFromSnapshot: _hydrateBlockFromSnapshot,
      getUnplacedFiguresArr: getUnplacedFiguresArr,
      getUnplacedTablesArr: getUnplacedTablesArr,
      _findInArrById: _findInArrById,
      getUnplacedFigures: getUnplacedFigures,
      getUnplacedTables: getUnplacedTables,
      _figureRowSnapshot: _figureRowSnapshot,
      _tableRowSnapshot: _tableRowSnapshot,
      createUnplacedFigure: createUnplacedFigure,
      createUnplacedTable: createUnplacedTable,
      findUnplacedYMap: findUnplacedYMap,
      deleteUnplaced: deleteUnplaced,
      placeUnplacedAt: placeUnplacedAt,
      unplaceBlock: unplaceBlock,
      moveBlockToPosition: moveBlockToPosition,
      insertBlockAt: insertBlockAt,
      moveSection: moveSection,
      sectionMapToTree: sectionMapToTree,
      blockMapToTree: blockMapToTree,
      hydrateSectionFromTree: hydrateSectionFromTree,
      deleteSection: deleteSection,
      _setSectionStatus: _setSectionStatus,
      addSection: addSection,
      getSectionsSummary: getSectionsSummary,
      readSectionLabel: readSectionLabel,
      _findBlockMapById: _findBlockMapById,
      appendSectionFromTree: appendSectionFromTree,
      appendBlockFromTree: appendBlockFromTree,
      getValueEntries: getValueEntries,
      getValueByKey: getValueByKey,
      resolveValueText: resolveValueText,
      _valueLibArr: _valueLibArr,
      _writeValueMap: _writeValueMap,
      _broadcastValuesChanged: _broadcastValuesChanged,
      addValueEntry: addValueEntry,
      updateValueEntry: updateValueEntry,
      deleteValueEntry: deleteValueEntry,
      getSectionRefChoices: getSectionRefChoices,
      ensureSectionRefLabel: ensureSectionRefLabel,
      getSectionRefTargets: getSectionRefTargets,
      getInlineEquationLibrary: getInlineEquationLibrary,
      _slugifyEqName: _slugifyEqName,
      getInlineEquationById: getInlineEquationById,
      getNumberedEquations: getNumberedEquations,
      getNumberedEquationByLabel: getNumberedEquationByLabel,
      _rawTexLabel: _rawTexLabel,
      getAllFigures: getAllFigures,
      getNumberedFigures: getNumberedFigures,
      getNumberedFigureByLabel: getNumberedFigureByLabel,
      getAllTables: getAllTables,
      getNumberedTables: getNumberedTables,
      getNumberedTableByLabel: getNumberedTableByLabel,
      walkProseTexts: walkProseTexts,
      getCitedKeysInPaper: getCitedKeysInPaper,
      extractSentence: extractSentence,
      getKeyUsages: getKeyUsages,
      isItemToken: isItemToken,
      itemKeyFromToken: itemKeyFromToken,
      // V4.164 — what the lab notebook sends (and any page may use)
      locateBlock: locateBlock,
      setBlockAttrs: setBlockAttrs,
      setBlockText: setBlockText,
      writeTableGrid: writeTableGrid,
      addEquationEntry: addEquationEntry,
      updateEquationEntry: updateEquationEntry,
      deleteEquationEntry: deleteEquationEntry,
      getNoteLinks: getNoteLinks,
      setNoteLink: setNoteLink,
      deleteNoteLink: deleteNoteLink,
    };
  }

  root.PaperCoreSession = { create: create };
})(typeof window !== 'undefined' ? window : globalThis);

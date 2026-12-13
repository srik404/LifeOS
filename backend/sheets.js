/**
 * Life OS data in Google Sheets: one tab per domain, created on first use.
 * Text columns are formatted as plain text so Sheets never turns '2026-12-10' or '06:50'
 * into dates. Rows are read back as plain objects keyed by column name.
 *
 * Run setupLifeOS() once from the editor after pushing (authorizes Sheets, creates tabs).
 */

// [column, type]: t = text, n = number
const SCHEMA = {
  Sleep:      [['date', 't'], ['bed', 't'], ['wake', 't'], ['hours', 'n'], ['source', 't'], ['loggedAt', 't']],
  Workout:    [['date', 't'], ['exercise', 't'], ['kg', 'n'], ['reps', 'n'], ['sets', 'n'], ['volume', 'n'], ['e1rm', 'n'], ['loggedAt', 't']],
  Run:        [['date', 't'], ['km', 'n'], ['minutes', 'n'], ['pace', 'n'], ['loggedAt', 't']],
  Meditation: [['date', 't'], ['minutes', 'n'], ['rating', 'n'], ['loggedAt', 't']],
  Weight:     [['date', 't'], ['kg', 'n'], ['loggedAt', 't']],
  Settings:   [['key', 't'], ['value', 't']],
};
const DATA_TABS = ['Sleep', 'Workout', 'Run', 'Meditation', 'Weight'];

// Editable later from the web Settings page (brief §11).
const SETTINGS_DEFAULT = {
  siteName: 'WAR ROOM', codename: 'NIGHTJAR',
  proteinPerKg: '1.6', proteinDefault: '100',
  sleepMin: '7', sleepMax: '9',
};

let ssCache = null;
function ss() {
  if (ssCache) return ssCache;
  const id = prop('SHEET_ID');
  let s = null;
  if (id) { try { s = SpreadsheetApp.openById(id); } catch (e) { s = null; } }
  if (!s) { s = SpreadsheetApp.create('Life OS Data'); setProp('SHEET_ID', s.getId()); }
  return (ssCache = s);
}

const tabCache = {};
function tab(name) {
  if (tabCache[name]) return tabCache[name];
  const cols = SCHEMA[name];
  let sh = ss().getSheetByName(name);
  if (!sh) {
    sh = ss().insertSheet(name);
    cols.forEach((c, i) => { if (c[1] === 't') sh.getRange(1, i + 1, sh.getMaxRows(), 1).setNumberFormat('@'); });
    sh.getRange(1, 1, 1, cols.length).setValues([cols.map(c => c[0])]);
    sh.setFrozenRows(1);
  }
  return (tabCache[name] = sh);
}

const stamp = () => fmt(Date.now(), 'yyyy-MM-dd HH:mm');
const isDate = v => Object.prototype.toString.call(v) === '[object Date]';

// A cell Sheets turned into a Date anyway (typed by hand, or a row past the formatted range).
function asText(v, col) {
  if (!isDate(v)) return String(v);
  if (col === 'date') return fmt(v.getTime(), 'yyyy-MM-dd');
  if (col === 'bed' || col === 'wake') return fmt(v.getTime(), 'HH:mm');
  return fmt(v.getTime(), 'yyyy-MM-dd HH:mm');
}

function addRow(name, obj) {
  tab(name).appendRow(SCHEMA[name].map(c => {
    const v = obj[c[0]];
    if (v === undefined || v === null || v === '') return '';
    return c[1] === 't' ? String(v) : Number(v);
  }));
}

// All rows as objects (with _row = sheet row number), optionally only date >= since.
function readRows(name, since) {
  const cols = SCHEMA[name];
  return tab(name).getDataRange().getValues().slice(1).map((r, i) => {
    const o = { _row: i + 2 };
    cols.forEach((c, j) => {
      const v = r[j];
      o[c[0]] = c[1] === 'n' ? (v === '' || v === null ? null : Number(v)) : asText(v === null ? '' : v, c[0]);
    });
    return o;
  }).filter(o => !since || o.date >= since);
}

// Deletes rows matching fn (bottom up, so row numbers stay valid). Returns how many.
function deleteRows(name, fn) {
  const hit = readRows(name).filter(fn).map(o => o._row).sort((a, b) => b - a);
  hit.forEach(r => tab(name).deleteRow(r));
  return hit.length;
}

function settings() {
  const out = Object.assign({}, SETTINGS_DEFAULT);
  readRows('Settings').forEach(r => { if (r.key) out[r.key] = r.value; });
  return out;
}

function setSetting(key, value) {
  const row = readRows('Settings').find(r => r.key === key);
  if (row) tab('Settings').getRange(row._row, 2).setValue(String(value));
  else addRow('Settings', { key: key, value: value });
}

const strip = rows => rows.map(r => { const o = Object.assign({}, r); delete o._row; return o; });

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require('node:path').join(__dirname, '../content.js'), 'utf8');

function depthControls(state = {}) {
  const presets = source.match(/const SEARCH_DEPTHS = .*;/)[0];
  const functions = ['clampDepth', 'renderDepthOptions', 'effectiveDepth', 'preferenceDocument', 'persistentPreferenceDocument']
    .map(name => {
      const start = source.indexOf('function ' + name + '(');
      return source.slice(start, source.indexOf('\n  }', start) + 4);
    });
  return vm.runInNewContext([presets, ...functions, '({clampDepth, renderDepthOptions, effectiveDepth, preferenceDocument, persistentPreferenceDocument})'].join('\n'),
    { state, ranking: require('../ranking.js') });
}

test('ordinary search offers exactly five presets and migrates legacy depths to the nearest one', async () => {
  const {clampDepth:clamp, renderDepthOptions:render} = depthControls();
  for (const value of [undefined, null, '', 'invalid', 0, 1, -1]) assert.equal(clamp(value), 2);
  const depths = [2, 3, 4, 8, 15];
  assert.equal(clamp(99), 15);
  assert.deepEqual([5,6,7,9,10,11,12,13,14].map(clamp), [4,4,8,8,8,8,15,15,15]);
  assert.match(source, /id="depth" .*?state.highQuality .*?"disabled".*?renderDepthOptions\(effectiveDepth\(\)\)/);
  assert.match(source, /id="high-quality" type="checkbox"/);
  for (const depth of depths) {
    assert.equal(clamp(String(depth)), depth);
    const options = render(depth);
    assert.deepEqual([...options.matchAll(/value="(\d+)"/g)].map(m => +m[1]), depths);
    assert.ok(options.includes('value="' + depth + '" title="每组最多 ' + depth * 20 + ' 位" selected>' + depth + ' 页'));
    const pages = { baseline: [], 'factor-1:1': [] };
    const prefs = { depth: clamp(depth), desiredFactors: [{ type: 1, num: 1 }] };
    await require('../ranking.js').discoverCandidates(prefs, new Map(), async (plan, page) => {
      pages[plan.id].push(page);
      return { records: [], hasNext: plan.id !== 'baseline' };
    });
    assert.deepEqual(pages.baseline, [1]);
    assert.deepEqual(pages['factor-1:1'], Array.from({length: depth}, (_, i) => i + 1));
  }
});

test('minimum wins survives preference reload and stays independent of quality and ordinary depth', async () => {
  const state = { selected: new Map() };
  const controls = depthControls(state);
  const ranking = require('../ranking.js');
  const stored = { depth: 4, highQuality: true };
  const start = source.indexOf('async function loadPreferences(');
  const load = vm.runInNewContext(source.slice(start, source.indexOf('\n  }', start) + 4) + '\nloadPreferences', {
    state, ranking, clampDepth: controls.clampDepth, STORAGE_KEY: 'prefs', SESSION_GET: 'session',
    chrome: {
      storage: { local: { get: async () => ({ prefs: stored }) } },
      runtime: { sendMessage: async () => ({ ok: true, value: { minWinRaceCount: 30 } }) }
    }
  });
  assert.match(source, /<input id="min-wins" type="number"[^>]*min="0" step="1" placeholder="不限"/);
  const valid = [0, 1, 12, 15, 20, 23, 25, 30, 37, 99, '25', ' 023 ', ''];
  const invalid = [undefined, null, 'invalid', -1, 25.5, [25], true, '1e2', '0x17', Infinity, Number.MAX_SAFE_INTEGER + 1];
  for (const value of [...valid, ...invalid]) {
    stored.minWinRaceCount = value;
    await load();
    const wins = valid.includes(value) ? Number(value) : 0;
    assert.equal(controls.preferenceDocument().minWinRaceCount, wins);
    assert.equal(controls.persistentPreferenceDocument().minWinRaceCount, wins);
    assert.equal(controls.effectiveDepth(), 15);
    assert.equal(controls.persistentPreferenceDocument().depth, 4);
  }
});

test('quality forces 15 pages without overwriting the ordinary preset or adding more actions', () => {
  const state = { depth: 4, highQuality: true, colorOrder: [], selectedRoleIds: new Set(), selected: new Map() };
  const api = depthControls(state);
  assert.equal(api.effectiveDepth(), 15);
  assert.equal(api.preferenceDocument().depth, 15);
  assert.equal(api.persistentPreferenceDocument().depth, 4);
  state.highQuality = false;
  assert.equal(api.effectiveDepth(), 4);
  assert.equal(api.preferenceDocument().depth, 4);
  const actions = source.match(/<div class="search-actions">([\s\S]*?)<\/div>/)[1];
  assert.deepEqual([...actions.matchAll(/<button [^>]*id="([^"]+)"/g)].map(m => m[1]), ['search-button','stop-button']);
  assert.doesNotMatch(source, /nextDepth|continue-button|deepen-button|继续至|深入搜索|继续搜索/);
});

function priorityControls() {
  const colors = ['blue', 'red', 'green', 'white'];
  const state = {colorOrder: colors};
  const events = {};
  const items = colors.map((color, i) => ({
    dataset: {color}, classList: {add() {}, remove() {}, toggle() {}},
    getBoundingClientRect: () => ({left: i * 120, width: 90}),
    closest: selector => selector === '.priority-item' ? items[i] : null
  }));
  const list = {
    querySelectorAll: () => items,
    getBoundingClientRect: () => ({left:0, top:0, right:450, bottom:43}),
    addEventListener(key, fn) { events[key] = fn; },
    setPointerCapture(id) { assert.equal(id, 1); }
  };
  let saved;
  const start = source.indexOf('function moveColor(');
  const end = source.indexOf('function updateFactorCatalog(', start);
  vm.runInNewContext(source.slice(start, end) + '\nbindPriorityDrag(list);', {
    state, list, ranking: require('../ranking.js'), render() {},
    shadow: {querySelector() {}}, savePreferences() { saved = [...state.colorOrder]; }
  });
  const pointer = (i, x, y = 20) => ({
    target:items[i], pointerId:1, button:0, isPrimary:true, clientX:x, clientY:y
  });
  function drag(from, x, y, finish = 'pointerup') {
    events.pointerdown(pointer(from, from * 120 + 45));
    events.pointermove(pointer(from, x, y));
    events[finish]({...pointer(from, x, y), type:finish});
  }
  return {events, items, drag, saved: () => saved, order: () => [...state.colorOrder]};
}

test('dropping on either edge of a numbered slot moves to that exact position', () => {
  for (const x of [241, 329]) {
    const ui = priorityControls();
    ui.drag(0, x);
    assert.deepEqual(ui.order(), ['red', 'green', 'blue', 'white']);
    assert.deepEqual(ui.saved(), ui.order());
  }
  const ui = priorityControls();
  ui.drag(3, 3);
  assert.deepEqual(ui.saved(), ['white', 'blue', 'red', 'green']);
});

test('a click, an outside drop or an interrupted drag cannot change the order', () => {
  for (const [x, y, finish] of [[47,20], [220,90], [270,12,'pointercancel'], [340,20,'lostpointercapture']]) {
    const ui = priorityControls();
    ui.drag(0, x, y, finish);
    assert.equal(ui.saved(), undefined);
    assert.deepEqual(ui.order(), ['blue', 'red', 'green', 'white']);
  }
});

test('swap buttons and keyboard arrows move exactly one neighbor and respect the ends', () => {
  const swap = priorityControls();
  swap.events.click({target:{closest:() => ({dataset:{swap:'1'}})}});
  assert.deepEqual(swap.saved(), ['blue','green','red','white']);
  for (const [index,key,expected] of [
    [1, 'ArrowRight', swap.order()], [2, 'ArrowLeft', swap.order()],
    [0, 'ArrowLeft', undefined], [3, 'ArrowRight', undefined]
  ]) {
    const ui = priorityControls();
    ui.events.keydown({target:ui.items[index], key, preventDefault() {}});
    assert.deepEqual(ui.saved(), expected);
  }
});

test('one selected factor editor provides accessible removal and a narrow layout', () => {
  assert.match(source, /class="selected-remove".*aria-label="删除.*移除/);
  assert.match(source, /\.selected-remove:is\(:hover,:focus-visible\)/);
  assert.match(source, /@container optimizer-panel \(max-width:485px\)[\s\S]*?\.editing-name\{grid-column:1\/-1/);
  assert.match(source, /forced-colors:active\)\s*\{\s*\.selected-card select\s*\{ appearance:auto/);
});
test('priority and catalog use the same four columns and independently centered labels', () => {
  assert.match(source, /\.priority-list,\.factor-tabs\s*\{[^}]*grid-template-columns:repeat\(4,minmax\(0,1fr\)\)/);
  assert.match(source, /\.priority-item,\.factor-tab\s*\{[^}]*grid-template-columns:minmax\(0,1fr\) auto minmax\(0,1fr\)/);
  assert.match(source, /\.color-label\s*\{[^}]*grid-column:2/);
  assert.match(source, /\.rank-number,\.tab-dot\s*\{[^}]*grid-column:1/);
  assert.match(source, /\.swap-priority\s*\{[^}]*position:absolute/);
  assert.match(source, /@container optimizer-panel \(max-width:530px\)[\s\S]*?\.priority-suffix\{display:none\}/);
  assert.equal(source.includes('__FACETS__'), false);
  assert.equal(source.includes('__SHOES__'), false);
});

test('factor choices and selected chips stay readable even in the narrow sidebar', () => {
  assert.match(source, /\.factor-option\s*\{[^}]*min-height:42px/);
  assert.match(source, /\.factor-option-name\s*\{[^}]*font-size:16px/);
  assert.match(source, /\.picked-factor\s*\{[^}]*min-height:40px[^}]*font-size:16px/);
  assert.match(source, /@container optimizer-panel \(max-width:640px\)[\s\S]*?\.factor-option-name,\.picked-factor\{font-size:15px\}/);
  assert.doesNotMatch(source, /\.(?:factor-option-name|picked-factor)\s*\{[^}]*font-size:1[0-4]px/);
});

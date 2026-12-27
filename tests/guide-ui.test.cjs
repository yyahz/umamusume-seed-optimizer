const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ranking = require('../ranking.js');
const recognizer = require('../factor-recognizer.js');
const traditionalNameMap = require('../traditional-name-map.js');
const goldSkillMap = require('../gold-skill-map.js');
const source = fs.readFileSync(path.join(__dirname, '../content.js'), 'utf8');
const harness = fs.readFileSync(path.join(__dirname, 'harness.html'), 'utf8');

function part(text, from, to) {
  const start = text.indexOf(from);
  const end = text.indexOf(to, start);
  assert.ok(start >= 0 && end > start, from);
  return text.slice(start, end);
}

// Exercise the extension's actual renderers, parser and import actions with the offline catalog.
function sidebar() {
  const fixture = vm.runInNewContext(part(harness, 'const factors =', '// The three cards') + '\n({factors,heroCards})');
  const input = {value:'', focus() {}};
  const feedback = {};
  const nodes = {'bulk-factor-input':input, 'recognition-feedback':feedback};
  const timers = new Set();
  const ui = vm.runInNewContext([
    part(source, 'const COLOR_META =', 'const pending ='),
    part(source, 'function escapeHtml(', 'function clampDepth('),
    part(source, 'function factorVisualMeta(', 'function savePreferences('),
    part(source, 'function filteredRoles(', 'function renderResultFactors('),
    part(source, 'function updateFactorCatalog(', 'function bindRenderedEvents('),
    '({state, GUIDE_EXAMPLE, updateGuideText, renderQuickRecognizer, renderRoleSelector, renderColorOrder, renderConfigurator,',
    'renderSelectedFactors, stageRecognizedFactors, clearPendingRecognition, applyPendingRecognizedFactors,',
    'undoRecognizedFactorImport, resetSelectedFactors, bindSelectedFactors, sessionPreferenceDocument})'
  ].join('\n'), {
    ranking, recognizer, traditionalNameMap, shadow:{getElementById:id => nodes[id]},
    render() {}, savePreferences() {}, updateActionBar() {},
    setTimeout(fn) { timers.add(fn); return fn; }, clearTimeout(fn) { timers.delete(fn); }
  });
  Object.assign(ui.state, {
    loadingFactors:false, loadingRoles:false, guideOpen:true,
    factors:goldSkillMap.extendFactorCatalog(ranking.flattenFactorResponse(fixture.factors)),
    roles:ranking.flattenHeroCardResponse(fixture.heroCards)
  });
  ui.type = (value, composing = false) => {
    input.value = value;
    ui.updateGuideText(value, composing);
  };
  ui.flush = () => {
    for (const timer of [...timers]) { timers.delete(timer); timer(); }
    return feedback.innerHTML;
  };
  ui.paste = text => { ui.type(text); return ui.flush(); };
  return ui;
}

test('original example previews and imports in one step, keeping existing tiers and implicit stars', () => {
  const ui = sidebar();
  const {state} = ui;
  const current = state.factors.find(f => f.name === '位置感');
  const key = ranking.factorKey(current.type, current.num);
  state.selected.set(key, {...current, minStars:7, minSelfStars:2, tier:ranking.REQUIRED_TIER});
  assert.match(ui.renderQuickRecognizer(), /placeholder="例如：毅力9本体3，英里9本体3，心头一击，位置感打基础点燃青春智，URA剧本"/);
  const preview = ui.paste(ui.GUIDE_EXAMPLE);
  assert.match(preview, /识别到 7 项/);
  assert.match(preview, /必需<\/b><span>位置感 7★\(本体2\)/);
  assert.match(preview, /英里 9★\(本体3\)/);
  assert.equal(state.selected.size, 1);
  ui.applyPendingRecognizedFactors();
  assert.equal(state.selected.size, 7);
  assert.equal(state.guideOpen, false);
  assert.equal(state.quickFactorText, '');
  assert.equal(state.recognition, null);
  const chips = ui.renderSelectedFactors();
  assert.match(chips, /必需<\/b><span>位置感 7★\(本体2\)/);
  assert.match(chips, /毅力 9★\(本体3\)/);
  assert.match(chips, /撤销本次导入/);
  ui.undoRecognizedFactorImport();
  assert.equal(state.selected.size, 1);
  assert.equal(state.selected.get(key).tier, ranking.REQUIRED_TIER);
});

test('pending edits, IME composition and invalid text cannot commit an earlier preview or staged subset', () => {
  const ui = sidebar();
  ui.paste('速度3');
  ui.stageRecognizedFactors();
  ui.paste('耐力5');
  ui.type('英里9', true);
  assert.match(ui.flush(), /正在识别/);
  ui.applyPendingRecognizedFactors();
  assert.equal(ui.state.selected.size, 0);
  ui.type('耐力7');
  ui.type('英里99本体4');
  ui.applyPendingRecognizedFactors();
  assert.equal(ui.state.selected.size, 0);
  const error = ui.flush();
  assert.match(error, /需要修改/);
  assert.match(error, /id="apply-pending-recognition"[^>]*disabled/);
  ui.applyPendingRecognizedFactors();
  assert.equal(ui.state.selected.size, 0);
  assert.equal(ui.state.recognitionBatches.length, 1);
  const valid = ui.paste('速度7本体2，英里3');
  assert.match(valid, /共 2 段 · 2 项/);
  assert.match(valid, /导入 2 项/);
  ui.applyPendingRecognizedFactors();
  const values = [...ui.state.selected.values()];
  assert.deepEqual(values.map(i => [i.name,i.minStars,i.minSelfStars]), [['速度',7,2],['英里',3,0]]);
  ui.undoRecognizedFactorImport();
  assert.equal(ui.state.selected.size, 0);
});

test('multi-part draft alone can be applied, cleared or reset without leaking text into preferences', () => {
  const ui = sidebar();
  const {state} = ui;
  ui.paste('耐力5');
  ui.stageRecognizedFactors();
  assert.equal(state.quickFactorText, '');
  assert.doesNotMatch(JSON.stringify(ui.sessionPreferenceDocument()), /耐力|quickFactorText|recognition/);
  ui.applyPendingRecognizedFactors();
  assert.equal(state.selected.size, 1);
  ui.paste('英里');
  ui.stageRecognizedFactors();
  ui.paste('草地');
  ui.clearPendingRecognition();
  assert.equal(state.recognitionBatches.length, 0);
  assert.equal(state.quickFactorText, '');
  assert.equal(state.selected.size, 1);
  ui.type('速度');
  ui.resetSelectedFactors();
  ui.flush();
  assert.equal(state.recognition, null);
  assert.equal(state.selected.size, 0);
  ui.undoRecognizedFactorImport();
  assert.equal(state.selected.size, 1);
});

test('ordered tiers span batches and duplicate skills count just once', () => {
  const ui = sidebar();
  const all = Array.from({length:21}, (_,i) => ({
    factor:{type:4,num:i+1,colorId:'white',name:'技能'+i,subtype:'技能'}
  }));
  ui.state.recognitionBatches = [{resolved:all.slice(0,12)}];
  ui.state.quickFactorText = '后半段';
  ui.state.recognition = {canApply:true,resolved:all.slice(10)};
  const html = ui.renderQuickRecognizer();
  assert.match(html, /导入 21 项/);
  assert.match(html, /技能20 1★ · 低/);
  ui.applyPendingRecognizedFactors();
  assert.deepEqual([...ui.state.selected.values()].map(x=>x.tier), [...Array(10).fill(1),...Array(10).fill(2),3]);
});

test('color slots, swap handles and tabs stay paired after arbitrary reordering', () => {
  const ui = sidebar();
  ui.state.colorOrder = ['green', 'white', 'red', 'blue'];
  const priority = ui.renderColorOrder();
  const tabs = ui.renderConfigurator();
  assert.equal((priority.match(/class="priority-slot"/g) || []).length, 4);
  assert.deepEqual([...priority.matchAll(/data-color="(\w+)"/g)].map(m => m[1]), ui.state.colorOrder);
  assert.deepEqual([...tabs.matchAll(/data-tab="(\w+)"/g)].map(m => m[1]), ui.state.colorOrder);
  assert.deepEqual([...priority.matchAll(/class="rank-number">(\d+)/g)].map(m => +m[1]), [1,2,3,4]);
  assert.deepEqual([...priority.matchAll(/data-swap="\d+" aria-label="([^"]+)"/g)].map(m => m[1]),
    ['交换绿因子和白因子','交换白因子和红因子','交换红因子和蓝因子']);
  for (const markup of [priority,tabs]) {
    assert.deepEqual([...markup.matchAll(/class="color-label">([绿白红蓝])/g)].map(m => m[1]), ['绿','白','红','蓝']);
  }
});

test('manual search examples stay aligned and the shared editor preserves search planning order', () => {
  const ui = sidebar();
  const {state} = ui;
  for (const [color,subtype,placeholder] of [
    ['blue','','蓝因子，如速度、耐力'], ['red','','红因子，如草地、短距离、领跑'],
    ['green','','绿因子，如璀璨流星、胜利的鼓动'], ['white','剧本','白因子·剧本，如URA剧本、青春杯剧本'],
    ['white','技能','白因子·技能，如顺时针○、标准距离○'], ['white','比赛','白因子·比赛，如中京短途赛、中山大奖赛']
  ]) {
    state.activeColor = color;
    state.activeSubtype = subtype;
    assert.ok(ui.renderConfigurator().includes('placeholder="搜索'+placeholder+'"'));
  }
  ui.paste('英里，耐力，皋月奖');
  ui.applyPendingRecognizedFactors();
  const keys = [...state.selected.keys()];
  const events = {};
  const container = {addEventListener(type, fn) {events[type] = fn;}, querySelector() {}};
  ui.bindSelectedFactors(container);
  state.editingFactor = keys[2];
  events.change({target:{dataset:{tierKey:keys[2]},value:'4'}});
  events.change({target:{dataset:{totalStarKey:keys[2]},value:'9'}});
  events.change({target:{dataset:{selfStarKey:keys[2]},value:'3'}});
  const html = ui.renderSelectedFactors();
  assert.match(html, /必需<\/b><span>皋月奖 9★\(本体3\)/);
  assert.ok(html.indexOf('皋月奖') < html.indexOf('英里'));
  assert.ok(html.includes('耐力'));
  assert.equal(html.match(/id="factor-editor"/g).length, 1);
  assert.equal(state.importUndo, null);
  // A completed undo has a notice but no undo snapshot. Editing must clear that notice too.
  state.recognitionNotice = {kind:'success',message:'已撤销上一次攻略导入。'};
  events.change({target:{dataset:{tierKey:keys[0]},value:'4'}});
  assert.equal(state.recognitionNotice, null);
  state.colorOrder = ['white','blue','red','green'];
  const required = ui.renderSelectedFactors();
  assert.ok(required.indexOf('皋月奖') < required.indexOf('英里'));
  assert.ok(required.indexOf('英里') < required.indexOf('耐力'));
  assert.deepEqual([...state.selected.keys()], keys);
  events.click({target:{closest:() => ({dataset:{removeFactor:keys[2]}})}});
  assert.equal(state.selected.size, 2);
  assert.equal(state.editingFactor, null);
});

test('collapsed role selection keeps portraits and both costumes across filters and pages', () => {
  const ui = sidebar();
  const {state} = ui;
  state.selectedRoleIds = new Set(['100101','100707']);
  state.rolePage = 2;
  state.roleRarity = '1';
  state.roleQuery = '无匹配';
  state.rolesCollapsed = true;
  const html = ui.renderRoleSelector();
  assert.match(html, /特别追梦者/);
  assert.match(html, /全国第一总大将/);
  assert.equal(html.match(/<img /g).length, 2);
  assert.doesNotMatch(html, /id="role-search"/);
  state.rolesCollapsed = false;
  assert.match(ui.renderRoleSelector(), /placeholder="搜索角色名称"/);
  assert.equal(state.selectedRoleIds.size, 2);
});

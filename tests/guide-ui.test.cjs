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
  const input = {value:'', focus() {}, addEventListener() {}};
  const listeners = {};
  const feedback = {addEventListener(name, fn) { listeners[name] = fn; }, querySelector() {return {scrollTop:0};}};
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
    'undoRecognizedFactorImport, resetSelectedFactors, bindSelectedFactors, bindGuideInput, sessionPreferenceDocument})'
  ].join('\n'), {
    ranking, recognizer, traditionalNameMap, CSS:{escape:String}, shadow:{getElementById:id => nodes[id]},
    render() {}, savePreferences() {}, updateActionBar() {},
    setTimeout(fn) { timers.add(fn); return fn; }, clearTimeout(fn) { timers.delete(fn); }
  });
  Object.assign(ui.state, {
    loadingFactors:false, loadingRoles:false, guideOpen:true,
    factors:goldSkillMap.extendFactorCatalog(ranking.flattenFactorResponse(fixture.factors)),
    roles:ranking.flattenHeroCardResponse(fixture.heroCards)
  });
  ui.bindGuideInput(input);
  ui.toggleOrder = checked => listeners.change({target:{id:'use-guide-order',checked}});
  ui.chooseStyle = guideStyle => {
    listeners.click({target:{closest:() => ({dataset:{guideStyle}})}});
    return feedback.innerHTML;
  };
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

// Check the visible group heading and count rather than the hover text.
function visibleTiers(html) {
  const pairs = [];
  const groups = html.matchAll(/<div class="tier-block" data-factor-tier="(\d)"[^>]*>\s*<div class="tier-label"[^>]*><span class="tier-caption">([^<]+)<span class="tier-count">(\d+)<\/span><\/span><\/div>\s*<div class="tier-items">([\s\S]*?)<\/div>/g);
  for (const [,tier,heading,count,contents] of groups) {
    const label = ['','高','中','低','必需'][tier];
    assert.equal(heading, tier === '4' ? label : label + '优先级');
    const chips = [...contents.matchAll(/<span>([^<]+)<\/span>/g)];
    assert.equal(chips.length, Number(count));
    pairs.push(...chips.map(([,body]) => [body,label]));
  }
  assert.equal(pairs.length, (html.match(/class="picked-factor\b/g) || []).length);
  assert.doesNotMatch(html, /class="factor-tier/);
  return Object.fromEntries(pairs);
}

test('an empty guide keeps the example and disabled import together without an instruction or blank list', () => {
  const ui = sidebar();
  const empty = ui.renderQuickRecognizer();
  const preview = ui.paste(ui.GUIDE_EXAMPLE);
  assert.doesNotMatch(preview, /id="fill-example"/);
  for (const html of [empty, ui.paste('  \n')]) {
    assert.doesNotMatch(html, /支持必备|<strong>|recognition-preview-list/);
    assert.match(html, /id="fill-example">填入示例<\/button>/);
    assert.match(html, /id="apply-pending-recognition"[^>]*disabled>导入<\/button>/);
  }
});

test('original example previews and imports in one step, keeping existing tiers and implicit stars', () => {
  const ui = sidebar();
  const {state} = ui;
  const current = state.factors.find(f => f.name === '位置感');
  const key = ranking.factorKey(current.type, current.num);
  state.selected.set(key, {...current, minStars:7, minSelfStars:2, tier:ranking.REQUIRED_TIER});
  assert.match(ui.renderQuickRecognizer(), /placeholder="例如：毅力9本体3，英里9本体3，心头一击，位置感打基础点燃青春智，URA剧本"/);
  const preview = ui.paste(ui.GUIDE_EXAMPLE);
  assert.match(preview, /识别到 7 项/);
  assert.equal(visibleTiers(preview)['位置感 7★(本体2)'], '必需');
  assert.match(preview, /英里 9★\(本体3\)/);
  assert.equal(visibleTiers(preview)['英里 9★(本体3)'], '高');
  assert.equal(state.selected.size, 1);
  ui.applyPendingRecognizedFactors();
  assert.equal(state.selected.size, 7);
  assert.equal(state.guideOpen, false);
  assert.equal(state.quickFactorText, '');
  assert.equal(state.recognition, null);
  const chips = ui.renderSelectedFactors();
  assert.equal(visibleTiers(chips)['位置感 7★(本体2)'], '必需');
  assert.match(chips, /毅力 9★\(本体3\)/);
  assert.deepEqual(visibleTiers(chips), visibleTiers(preview));
  assert.match(chips, /撤销本次导入/);
  ui.undoRecognizedFactorImport();
  assert.equal(state.selected.size, 1);
  assert.equal(state.selected.get(key).tier, ranking.REQUIRED_TIER);
});

test('a single group has one heading and the selected list keeps three compact drop targets', () => {
  const ui = sidebar();
  assert.doesNotMatch(ui.renderSelectedFactors(), /data-factor-tier/);
  const preview = ui.paste('位置感、速度、打基础、英里');
  assert.deepEqual(Object.values(visibleTiers(preview)), Array(4).fill('高'));
  assert.equal((preview.match(/class="tier-caption"/g) || []).length, 1);
  assert.match(preview, /高优先级<span class="tier-count">4<\/span>/);
  assert.doesNotMatch(preview, /vacant|draggable="true"/);
  ui.applyPendingRecognizedFactors();
  const selected = ui.renderSelectedFactors();
  assert.equal((selected.match(/class="tier-caption"/g) || []).length, 4);
  assert.deepEqual([...selected.matchAll(/tier-block vacant" data-factor-tier="(\d)"/g)].map(m=>m[1]), ['4','2','3']);
  assert.deepEqual(visibleTiers(selected),visibleTiers(preview));
  assert.deepEqual([...ui.state.selected.values()].map(f=>f.name), ['位置感','速度','打基础','英里']);
  ui.undoRecognizedFactorImport();
  assert.doesNotMatch(ui.renderSelectedFactors(), /data-factor-tier/);
});

test('all four priority groups follow manual edits in both lists and keep the original selection order', () => {
  const ui = sidebar();
  const preview = ui.paste('必备：位置感；T1：速度6；T2：英里；T3：圆弧艺术家');
  const expected = {'位置感 1★':'必需','速度 6★':'高','英里 1★':'中','圆弧艺术家 → 弯道恢复○ 1★':'低'};
  assert.deepEqual(visibleTiers(preview), expected);
  assert.deepEqual([...preview.matchAll(/data-factor-tier="(\d)"/g)].map(m => m[1]), ['4','1','2','3']);
  ui.applyPendingRecognizedFactors();
  assert.deepEqual(visibleTiers(ui.renderSelectedFactors()), expected);
  const originalKeys = [...ui.state.selected.keys()];
  ui.state.guideOpen = true;
  ui.paste('必备：速度');
  const events = {};
  const container = {addEventListener(type, fn) {events[type] = fn;}, querySelector() {}, querySelectorAll() {return [];}};
  ui.bindSelectedFactors(container);
  for (const [tier, label] of [[2,'中'],[3,'低'],[4,'必需'],[1,'高']]) {
    events.change({target:{dataset:{tierKey:'1:1'},value:String(tier)}});
    assert.deepEqual(visibleTiers(container.innerHTML), {...expected, '速度 6★':label});
    assert.deepEqual(visibleTiers(ui.renderQuickRecognizer()), {'速度 6★':label});
    assert.deepEqual([...ui.state.selected.keys()], originalKeys);
    assert.equal((container.innerHTML.match(/class="tier-block vacant"/g) || []).length, tier === 1 ? 0 : 1);
  }
});

test('successful previews hide informational notes while blocking issues remain visible and escaped', () => {
  const ui = sidebar();
  ui.paste('通用技能：顺时针○\n领跑技能：抢先\n跟前技能：尾流');
  ui.state.recognition.warnings.push(
    {code:'guide-context',message:'已跳过单独列出的回复点法。'},
    {code:'guide-context',message:'分档标题挤在一起，这一段按未标注处理。'},
    {code:'table-unmatched',text:'<未知词条>'}
  );
  const html = ui.renderQuickRecognizer();
  assert.doesNotMatch(html, /recognition-issue-summary|跳过|分档标题|自动纠错|未知词条|<details>/);
  assert.match(html, /仅通用/);
  assert.match(html, /导入 1 项/);
  assert.deepEqual(visibleTiers(html), {'顺时针○ 1★':'高'});
  ui.state.recognition = {canApply:false,unknown:[{text:'<未知词条>'}]};
  const error = ui.renderQuickRecognizer();
  assert.match(error, /role="alert"[^]*&lt;未知词条&gt;/);
  assert.doesNotMatch(error, /<未知词条>/);
  assert.match(error, /id="apply-pending-recognition"[^>]*disabled/);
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
  assert.match(error, /总星数 99 超出 1–9 星范围、本体星数 4 超出 0–3 星范围。/);
  assert.match(error, /英里 · 星级待修正/);
  assert.doesNotMatch(error, /英里 9★|。。|。、/);
  assert.match(error, /速度 3★/);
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
  assert.deepEqual(Object.values(visibleTiers(html)), [...Array(10).fill('高'),...Array(10).fill('中'),'低']);
  ui.applyPendingRecognizedFactors();
  assert.deepEqual([...ui.state.selected.values()].map(x=>x.tier), [...Array(10).fill(1),...Array(10).fill(2),3]);
});

test('guide tags set actual tiers, skip negatives and keep manual selections through undo', () => {
  const ui = sidebar();
  const {state} = ui;
  const skill = state.factors.find(f => f.name === '打基础');
  state.selected.set(ranking.factorKey(skill.type, skill.num), {...skill,tier:3,minStars:7,minSelfStars:2});
  const html = ui.paste('必备：位置感、打基础；T1：速度六星本體二星；可选：英里；不推荐：抢先');
  assert.match(html, /按攻略标注分档/);
  assert.match(html, /1 项沿用已选优先级/);
  assert.deepEqual(visibleTiers(html), {'位置感 1★':'必需','打基础 7★(本体2)':'低','速度 6★(本体2)':'高','英里 1★':'低'});
  assert.doesNotMatch(html, /use-guide-order|抢先|跳过不推荐项|recognition-issue-summary/);
  assert.equal(state.selected.size, 1);
  ui.applyPendingRecognizedFactors();
  assert.deepEqual([...state.selected.values()].map(i => [i.name,i.tier,i.minStars,i.minSelfStars]), [
    ['打基础',3,7,2], ['位置感',4,1,0], ['速度',1,6,2], ['英里',3,1,0]
  ]);
  assert.doesNotMatch(JSON.stringify(ui.sessionPreferenceDocument()), /不推荐|explicitTier|useGuideOrder/);
  ui.undoRecognizedFactorImport();
  assert.deepEqual([...state.selected.values()].map(i => [i.name,i.tier]), [['打基础',3]]);
});

test('batches and gold/lower names merge threshold and label independently before one import', () => {
  const ui = sidebar();
  ui.paste('可选：圆弧艺术家6星；不建议：打基础');
  ui.stageRecognizedFactors();
  const html = ui.paste('必需：弯道恢复○3星本体2；T2：危险回盗、位置感');
  assert.match(html, /共 2 段 · 3 项/);
  assert.doesNotMatch(html, /跳过不推荐项|自动纠错|重复因子|recognition-issue-summary/);
  assert.deepEqual(visibleTiers(html), {'圆弧艺术家 → 弯道恢复○ 6★(本体2)':'必需','危险回避 1★':'中','位置感 1★':'中'});
  ui.applyPendingRecognizedFactors();
  assert.deepEqual([...ui.state.selected.values()].map(i => [i.name,i.tier,i.minStars,i.minSelfStars]), [
    ['圆弧艺术家',4,6,2],['危险回避',2,1,0],['位置感',2,1,0]
  ]);
  assert.equal(ui.state.selected.get('4:200352').virtualGold, true);
  ui.undoRecognizedFactorImport();
  assert.equal(ui.state.selected.size, 0);
});

test('a bad star count flags only its merged gold or lower skill until the player corrects the draft', () => {
  const ui = sidebar();
  ui.paste('可选：圆弧艺术家、位置感');
  ui.stageRecognizedFactors();
  for (const suffix of ['本体4', '本体']) {
    const preview = ui.paste('必需：弯道恢复○3星' + suffix);
    assert.equal(visibleTiers(preview)['圆弧艺术家 → 弯道恢复○ · 星级待修正'], '必需');
    assert.equal(visibleTiers(preview)['位置感 1★'], '低');
    assert.doesNotMatch(preview, /弯道恢复○ 3★|。。/);
    assert.match(preview, /id="apply-pending-recognition"[^>]*disabled/);
    ui.applyPendingRecognizedFactors();
    assert.equal(ui.state.selected.size, 0);
    assert.equal(ui.state.recognitionBatches.length, 1);
  }
  const fixed = ui.paste('必需：弯道恢复○3星本体1');
  assert.doesNotMatch(fixed, /星级待修正|需要修改/);
  assert.equal(visibleTiers(fixed)['圆弧艺术家 → 弯道恢复○ 3★(本体1)'], '必需');
  ui.applyPendingRecognizedFactors();
  const gold = ui.state.selected.get('4:200352');
  assert.deepEqual([gold.minStars,gold.minSelfStars,gold.tier], [3,1,4]);
});

test('a stronger label from a corrected duplicate stays visible before import', () => {
  const ui = sidebar();
  ui.paste('可选：危险回避');
  ui.stageRecognizedFactors();
  const preview = ui.paste('必备：危险回盗、位置感');
  assert.doesNotMatch(preview, /自动纠错|recognition-issue-summary/);
  assert.equal(visibleTiers(preview)['危险回避 1★'], '必需');
  assert.match(preview, /导入 2 项/);
  ui.clearPendingRecognition();
  assert.deepEqual(visibleTiers(ui.paste('危险回避、危险回盗')), {'危险回避 1★':'高'});
});

test('unlabelled lists let users opt out of order tiers without changing the existing 20 skill default', () => {
  const ui = sidebar();
  const names = ui.state.factors.filter(x => x.type === 4 && !x.virtualGold).map(x => x.name);
  const preview = ui.paste(names.join('、'));
  assert.match(preview, /导入 23 项/);
  assert.match(preview, /id="use-guide-order"[^>]*checked/);
  assert.equal(visibleTiers(preview)['神速 1★'], '低');
  ui.toggleOrder(false);
  const html = ui.renderQuickRecognizer();
  assert.match(html, /新增技能都设为高/);
  assert.doesNotMatch(html, /id="use-guide-order"[^>]*checked/);
  assert.deepEqual(Object.values(visibleTiers(html)), Array(23).fill('高'));
  ui.applyPendingRecognizedFactors();
  assert.deepEqual([...ui.state.selected.values()].map(i => i.tier), Array(names.length).fill(1));
  assert.equal(ui.state.useGuideOrder, true);
  ui.undoRecognizedFactorImport();
  assert.equal(ui.state.selected.size, 0);
  ui.paste(names.slice(0,-1).join('、'));
  ui.stageRecognizedFactors();
  const labelled = ui.paste('T3：神速');
  assert.match(labelled, /未标注的新项设为高/);
  assert.equal(visibleTiers(labelled)['神速 1★'], '低');
  assert.equal(visibleTiers(labelled)['沙浴○ 1★'], '高');
  assert.doesNotMatch(labelled, /use-guide-order/);
  ui.applyPendingRecognizedFactors();
  assert.deepEqual([...ui.state.selected.values()].map(i => i.tier), [...Array(22).fill(1),3]);
});

test('unfamiliar tier headings show the effective priority and never inherit required', () => {
  const ui = sidebar();
  const html = ui.paste('必备：位置感\nT1.5：打基础');
  assert.doesNotMatch(html, /未识别分档|recognition-issue-summary/);
  assert.equal(visibleTiers(html)['打基础 1★'], '高');
  assert.match(html, /未标注的新项设为高/);
  ui.applyPendingRecognizedFactors();
  assert.deepEqual([...ui.state.selected.values()].map(i=>[i.name,i.tier]), [['位置感',4],['打基础',1]]);
});

test('negative-only drafts do not echo skipped text or accidentally submit a prior batch', () => {
  const ui = sidebar();
  ui.paste('T2：速度');
  ui.stageRecognizedFactors();
  const html = ui.paste('不推荐：<img src=x onerror=boom()>抢先');
  assert.doesNotMatch(html, /<img|&lt;img|onerror|抢先/);
  assert.match(html, /本段没有可导入的因子/);
  assert.match(html, /id="apply-pending-recognition"[^>]*disabled/);
  ui.applyPendingRecognizedFactors();
  assert.equal(ui.state.selected.size, 0);
  ui.clearPendingRecognition();
  assert.doesNotMatch(ui.renderQuickRecognizer(), /抢先|跳过不推荐/);
});

test('switching styles previews only common and chosen skills and submits once', () => {
  const ui = sidebar();
  const text = '通用技能：位置感\n领跑必备：打基础\n跟前可选：尾流';
  const initial = ui.paste(text);
  assert.match(initial, /仅通用/);
  assert.match(initial, /导入 1 项/);
  assert.doesNotMatch(initial, /打基础 1★|尾流 1★|领跑 1★/);
  const front = ui.chooseStyle('领跑');
  assert.match(front, /data-guide-style="领跑" aria-pressed="true"/);
  assert.equal(visibleTiers(front)['打基础 1★'], '必需');
  assert.match(front, /导入 2 项/);
  assert.equal(ui.state.selected.size, 0);
  const pace = ui.chooseStyle('跟前');
  assert.doesNotMatch(pace, /打基础 1★/);
  assert.deepEqual(visibleTiers(pace), {'位置感 1★':'高','尾流 1★':'低'});
  assert.equal(ui.chooseStyle('invalid'), pace);
  assert.match(ui.chooseStyle(''), /导入 1 项/);
  ui.chooseStyle('跟前');
  ui.applyPendingRecognizedFactors();
  assert.deepEqual([...ui.state.selected.values()].map(i => [i.name,i.tier]), [['位置感',1],['尾流',3]]);
  ui.undoRecognizedFactorImport();
  assert.equal(ui.state.selected.size,0);
  const next = ui.paste('领跑技能：打基础\n跟前技能：尾流');
  assert.match(next, /选择跑法/);
  assert.doesNotMatch(next, /仅通用|没有识别到可用因子|尾流 1★/);
  assert.match(next, /id="apply-pending-recognition"[^>]*disabled/);
  ui.chooseStyle('领跑');
  ui.stageRecognizedFactors();
  const single = ui.paste('后追技能：危险回避');
  assert.doesNotMatch(single, /data-guide-style/);
  assert.match(single, /导入 2 项/);
  ui.applyPendingRecognizedFactors();
  assert.deepEqual([...ui.state.selected.values()].map(i => i.name), ['打基础','危险回避']);
});

test('guide warnings explain ambiguous choices and protect previous staged factors', () => {
  const ui = sidebar();
  ui.paste('必备：位置感');
  ui.stageRecognizedFactors();
  const ambiguous = ui.paste('蓝因子：三星耐力或力量\n备选：英里');
  assert.match(ambiguous, /三星耐力或力量/);
  assert.match(ambiguous, /只保留要用的一种/);
  assert.match(ambiguous, /id="apply-pending-recognition"[^>]*disabled/);
  ui.applyPendingRecognizedFactors();
  assert.equal(ui.state.selected.size,0);
  assert.equal(ui.state.recognitionBatches.length,1);
  const corrected = ui.paste('蓝因子：三星耐力\n备选：英里');
  assert.match(corrected, /导入 3 项/);
  ui.applyPendingRecognizedFactors();
  assert.deepEqual([...ui.state.selected.values()].map(x=>[x.name,x.tier,x.minStars]),[
    ['位置感',4,1],['耐力',1,3],['英里',3,1]
  ]);
});

test('plain text cannot carry highlighting or convert a runner rank to a factor', () => {
  const ui = sidebar();
  const notes = ui.paste('备选绿：顺时针双圈\n标红的是必带的');
  assert.doesNotMatch(notes, /纯文本没有这些格式|双圈技能对应|recognition-issue-summary/);
  assert.deepEqual(visibleTiers(notes), {'顺时针○ 1★':'低'});
  const roles = ui.paste('T1：甲(领头)乙(跟前)\nT2：丙(后追)丁(居中)');
  assert.match(roles, /本段没有可导入的因子/);
  assert.doesNotMatch(roles, /已跳过角色强度榜|领跑 1★|居中 1★/);
  ui.applyPendingRecognizedFactors();
  assert.equal(ui.state.selected.size,0);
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
  const container = {addEventListener(type, fn) {events[type] = fn;}, querySelector() {}, querySelectorAll() {return [];}};
  ui.bindSelectedFactors(container);
  state.editingFactor = keys[2];
  events.change({target:{dataset:{tierKey:keys[2]},value:'4'}});
  events.change({target:{dataset:{totalStarKey:keys[2]},value:'9'}});
  events.change({target:{dataset:{selfStarKey:keys[2]},value:'3'}});
  const html = ui.renderSelectedFactors();
  assert.equal(visibleTiers(html)['皋月奖 9★(本体3)'], '必需');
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

test('partly recognized required columns keep the partial import button without a warning panel', () => {
  const ui = sidebar();
  const guide=[
    '技能推荐 领跑/跟前',
    '必学：打基础、缺少的词条', '高优先：位置感', '次优先：危险回避',
    '必学：位置感', '高优先：打基础', '次优先：点燃青春智'
  ].join('\n');
  let html = ui.paste(guide);
  assert.match(html,/选择跑法/);
  assert.match(html,/id="apply-pending-recognition"[^>]*disabled/);
  html = ui.chooseStyle('领跑');
  assert.doesNotMatch(html,/必学栏有内容未导入|查看未导入|缺少的词条|recognition-issue-summary|<details>/);
  assert.match(html,/导入已识别 3 项/);
  assert.deepEqual(visibleTiers(html), {'打基础 1★':'必需','位置感 1★':'高','危险回避 1★':'中'});
  html = ui.chooseStyle('跟前');
  assert.doesNotMatch(html,/缺少的词条/);
  assert.match(html,/导入 3 项/);
  assert.equal(ui.state.selected.size,0);
  ui.applyPendingRecognizedFactors();
  assert.deepEqual(Object.fromEntries(Array.from(ui.state.selected.values(), f=>[f.name,f.tier])),
    {位置感:4,打基础:1,'点燃青春·智':2});
  ui.undoRecognizedFactorImport();
  assert.equal(ui.state.selected.size,0);
});

test('unmatched common text stays out of the preview and does not create an empty common option', () => {
  const ui = sidebar();
  const guide = '技能推荐\n领跑必学：打基础\n跟前必学：位置感\n通用继承固有：<未知角色>';
  for (const html of [ui.paste(guide),ui.chooseStyle('跟前')]) {
    assert.doesNotMatch(html,/通用技能已包含|仅通用|<未知角色>/);
    assert.match(html,/选择跑法/);
    assert.doesNotMatch(html,/未知角色|recognition-issue-summary/);
  }
});

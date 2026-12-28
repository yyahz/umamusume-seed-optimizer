const {test} = require('node:test');
const assert = require('node:assert/strict');
const recognizer = require('../factor-recognizer.js');
const gold = require('../gold-skill-map.js');

// Synthetic fragments exercise layouts without shipping source guides or a
// cached response from the toolbox. All IDs here are local test IDs.
function makeCatalog() {
  let n = 900000;
  const add = (type, names) => names.map(name => ({type, name, num:++n}));
  return gold.extendFactorCatalog([
    ...add(1, ['速度', '耐力']),
    ...add(2, ['英里', '领跑', '跟前', '居中', '后追']),
    ...add(3, ['愿者上钩', '胜利凯歌，嘿呦！', '向着，更远的地方……', '威风堂堂，锦绣逐梦！',
      '胜利者☆飞扑', '红焰档/LP1211-M', '震天高呼！特雷森后援团！！']),
    ...add(4, ['打基础', '抢先', '位置感', '危险回避', '点燃青春·智', '全神贯注', '翘尾巴', '准备突围',
      '大展身手', '一鼓作气', '回避失速优俊少女', '优俊少女爱好者', '正面较量', '压力', '777',
      '领跑弯道○', '领跑直线○', '跟前弯道○', '跟前直线○', '后追直线○', '领跑踌躇',
      '居中弯道○', '居中直线○', '逆时针○', '顺时针○', '尾流', '变速', '跟前诀窍○',
      '比赛的真谛·速', '比赛的真谛·耐', '营养补给', '弯道恢复○', '要强', '最后冲刺']),
    ...add(6, ['URA剧本'])
  ]);
}
const catalog = makeCatalog();
const index = recognizer.buildCatalogIndex(catalog);
const parse = (source, style, db = index) => recognizer.recognizeFactorText(source, db, {style});
const names = result => result.resolved.map(r => r.factor.name);
const levels = result => Object.fromEntries(result.resolved.map(i => [i.factor.name, i.explicitTier ?? null]));
function spans(source, result) {
  for (const r of result.resolved) {
    for (const o of r.occurrences) assert.equal(source.slice(o.span.start, o.span.end), o.sourceText);
  }
}

test('two role columns require matching cycles and never merge the two required sections', () => {
  const text = [
    '技能推荐 领跑／跟前', '必学：抢先打基础', '高优先：位置感', '次优先：尾流', '优先级低：变速',
    '必学：怪物或下位白', '高优先：翘尾巴', '次优先：喜马', '优先级低：要强'
  ].join('\r\n');
  const first = parse(text);
  assert.deepEqual(first.styles, ['领跑', '跟前']);
  assert.equal(first.hasCommon, false);
  assert.equal(first.canApply, false);
  assert.deepEqual(names(first), []);
  const a = parse(text, '领跑');
  const b = parse(text, '跟前');
  assert.deepEqual(levels(a), {抢先:4, 打基础:4, 位置感:1, 尾流:2, 变速:3});
  assert.deepEqual(levels(b), {怪物:4, 翘尾巴:1, 优俊少女爱好者:2, 要强:3});
  assert.equal(b.canApply, true);
  assert.equal(b.resolved[0].factor.lowerSkillName, '大展身手');
  spans(text, a);
  spans(text, b);
  for (const broken of [text.replace('必学：怪物', '怪物'), text.replace('跟前', '领跑'), text.split('必学：怪物')[0]]) {
    assert.equal(parse(broken).canApply, false);
    assert.deepEqual(names(parse(broken)), []);
    assert.ok(parse(broken).warnings.some(w => w.message.includes('单独粘贴')));
  }
});

test('conditional and inline headings, inherited skills, and local notes stay in the right section', () => {
  const source = [
    '技能推荐', '● 领跑必学：愿者上钩北黑大 可学：喜马未收录词条', '领跑有必学：打基础',
    '跟前必学：怪物或下位白', '居中优先：彼方白垂', '后追必学：迫影/一鼓作气（强度略有不足）',
    '●通用继承固有：胜利者☆飞扑', '注：没有对应继承的可以考虑抢先', '位置感'
  ].join('\n');
  assert.deepEqual(names(parse(source)), ['胜利者☆飞扑']);
  const front = parse(source, '领跑');
  assert.equal(front.canApply,true);
  assert.deepEqual(levels(front), {'愿者上钩':4, '胜利凯歌，嘿呦！':4, 优俊少女爱好者:3, 打基础:1, '胜利者☆飞扑':null});
  assert.ok(front.warnings.some(w => w.code === 'table-unmatched' && w.text.includes('未收录')));
  assert.deepEqual(names(parse(source,'居中')), ['向着，更远的地方……','回避失速优俊少女','胜利者☆飞扑']);
  assert.deepEqual(names(parse(source,'跟前')), ['怪物','胜利者☆飞扑']);
  const closer = parse(source,'后追');
  assert.deepEqual(names(closer), ['迫近的暗影','一鼓作气','胜利者☆飞扑']);
  spans(source, closer);
  spans(source, front);
});

test('a gold or its implicit lower rank is one condition only with the same live ID', () => {
  const result = parse('必学：怪物或下位白');
  assert.equal(result.canApply, true);
  assert.equal(levels(result).怪物, 4);
  const broken = recognizer.buildCatalogIndex(catalog.map(x => x.name === '怪物' ? {...x, num:0} : x));
  for (const r of [parse('怪物或下位白', null, broken),parse('怪物或抢先'),parse('打基础或下位白'),parse('速度或力量')]) {
    assert.equal(r.canApply, false);
    assert.ok(r.errors.some(e=>e.code==='factor-choice'));
  }
});

test('short pasted aliases require the whole list and unique available targets', () => {
  const txt = '必学：北黑继承、白垂、喜马、彼方';
  const result = parse(txt);
  assert.deepEqual(names(result), ['胜利凯歌，嘿呦！','回避失速优俊少女','优俊少女爱好者','向着，更远的地方……']);
  assert.ok(result.resolved.every(item=>item.explicitTier === 4));
  spans(txt,result);
  assert.deepEqual(names(parse('神鹰继承、丸善继承、星云继承')), ['胜利者☆飞扑','红焰档/LP1211-M','愿者上钩']);
  assert.equal(parse('必需：打基础、未知技能').canApply, false);
  assert.equal(parse('喜马拉雅').canApply,false);
  assert.equal(parse('轰').canApply,false);
  const without = recognizer.buildCatalogIndex(catalog.filter(x=>x.name!=='优俊少女爱好者'));
  assert.equal(parse('喜马',null,without).canApply,false);
  const preferred = recognizer.buildCatalogIndex([...catalog, {type:4,num:50,name:'喜马'}]);
  assert.deepEqual(names(parse('喜马',null,preferred)),['喜马']);
});

test('three positioning skills are all present, inherit the label and point to one source span', () => {
  for (const source of ['必备：三走位、抢先','必备：3走位、抢先']) {
    const r = parse(source);
    assert.equal(r.canApply,true);
    assert.deepEqual(levels(r), {'危险回避':4,'位置感':4,'点燃青春·智':4, '抢先':4});
    spans(source, r);
    assert.equal(r.resolved[0].sourceText,r.resolved[2].sourceText);
    assert.equal(r.resolved[0].matchKind,'alias');
    const missing = recognizer.buildCatalogIndex(catalog.filter(x=>x.name!=='位置感'));
    assert.equal(parse(source,null,missing).canApply,false);
  }
  assert.deepEqual(names(parse('2走位')),[]);
});

test('flattened optional and recommended columns never lower an entire unlabelled skill list', () => {
  const source = [
    '短距离大赛--关键技能推荐', '领跑推荐', '愿者上钩', '领跑选学', '胜利者☆飞扑', '抢先', '翘尾巴',
    '跟前推荐','跟前选学','准备突围','速度之星','尾流','绿技能推荐','逆时针。'
  ].join('\n');
  const first = parse(source);
  assert.deepEqual(names(first), ['逆时针○']);
  assert.deepEqual(levels(parse(source, '领跑')), {'愿者上钩':1,'胜利者☆飞扑':3,抢先:null,翘尾巴:null,'逆时针○':null});
  const r = parse(source, '跟前');
  assert.deepEqual(levels(r), {准备突围:null,速度之星:null,尾流:null,'逆时针○':null});
  assert.ok(r.warnings.some(w=>w.message.includes('分档标题')));
});

test('a wrapped inherited skill wins over an exact gold match of its first line only', () => {
  const source = ['赛前技能推荐','领跑推荐','威风堂堂，','锦绣逐梦！','打基础','跟前推荐','抢先'].join('\r\n');
  const r = parse(source,'领跑');
  assert.deepEqual(names(r),['威风堂堂，锦绣逐梦！','打基础']);
  assert.equal(r.resolved[0].sourceText,'威风堂堂，\r\n锦绣逐梦！');
  spans(source,r);
  const split = source.replace('锦绣逐梦！','领跑选学\n锦绣逐梦！');
  assert.ok(!names(parse(split,'领跑')).includes('威风堂堂，锦绣逐梦！'));
});

test('order, notes and numeric icon noise do not manufacture star thresholds or red/blue factors', () => {
  const source = ['技能推荐','T1','必学','技能梯度榜（跟前）','固有','领跑','速度','英里','准备突围','3',
    '尾流2','777','T2','优秀','逆时针','跑法诀窍','技能效果0.15目标速度持续3s'].join('\n');
  const r = parse(source);
  assert.equal(r.canApply,true);
  assert.deepEqual(levels(r), {准备突围:4,尾流:4,'777':4,'逆时针○':2,'跟前诀窍○':2});
  assert.ok(r.resolved.every(x=>!x.explicitTotal && !x.explicitSelf));
  assert.ok(!r.styles);
  const manual = parse(source.replace('尾流2','尾流2星'));
  assert.equal(manual.resolved.find(x=>x.factor.name==='尾流').minStars,2);
  const invalid = parse(source.replace('尾流2','尾流12星'));
  assert.equal(invalid.canApply,false);
  assert.ok(invalid.errors.some(x=>x.code==='total-stars-out-of-range'));
  const mixed = parse('技能推荐\n领跑必学：打基础\n跟前必学：准备突围\n蓝因子：速度6星', '领跑');
  assert.equal(mixed.resolved.find(x=>x.factor.name==='速度').minStars,6);
});

test('a readable priority panel ends the required section even when skills is repeated in the label', () => {
  const r = parse('技能（必学）\n愿者上钩\n技能（可学技能）\n翘尾巴\n弯道恢复\n注释\n末盘3秒效果0.2\n抢先的效果很强');
  assert.deepEqual(levels(r), {愿者上钩:4, 翘尾巴:3, '弯道恢复○':3});
  const colliding = parse('技能推荐\nT1\n必学\nT2\n优秀\n技能梯度榜（领跑）\n抢先\n打基础');
  assert.deepEqual(levels(colliding),{抢先:null,打基础:null});
});

test('reference bullet titles recover only explicit requirements and respect negative footnotes', () => {
  const text = [
    '前列技能参考','● 必不可缺','正面较量','优先学习','● 高优先级','可选学习','翘尾巴',
    '比赛的真谛·而','一般收益','打基础','本期不推荐学习','位置感','抢先'
  ].join('\n');
  const r = parse(text);
  assert.equal(r.canApply,true);
  assert.deepEqual(levels(r), {正面较量:4, 翘尾巴:null,打基础:3});
  assert.ok(r.warnings.some(w=>w.code==='table-unmatched' && w.text.includes('真谛')));
  assert.equal(parse('比赛的真谛').canApply,false);
  assert.equal(parse(text.replace('比赛的真谛·而','点燃青春·智+')).canApply,false);
  const short = parse('技能名称\n速度之星\n准备突围\n高优先级技能-跟前\n推荐来源');
  assert.deepEqual(names(short),['速度之星','准备突围']);
});

test('an isolated recovery plan and secondary panels do not become general requirements', () => {
  const source = [
    '大赛技能推荐','领跑推荐','愿者上钩','领跑选学','抢先','跟前推荐','准备突围',
    '777','营养补给','4回复点法：777+2中盘回复','弯道恢复。','绿技能推荐','顺时针。',
    '技能方面大家尽力而为即可','例如绿技能/抢先/专注力'
  ].join('\n');
  assert.deepEqual(names(parse(source)),['顺时针○']);
  assert.deepEqual(names(parse(source,'跟前')),['准备突围','顺时针○']);
  assert.deepEqual(names(parse('777、营养补给')),['777','营养补给']);
});

test('misplaced style anchors are distinct from a debuff mentioning the same style', () => {
  const source = [
    '关键技能推荐','领跑推荐','愿者上钩','跟前推荐','准备突围','领跑弯道。','位置感',
    '领跑直线。','跟前直线。','领跑踌躇','跟前弯道。','绿技能推荐','逆时针。'
  ].join('\n');
  assert.deepEqual(names(parse(source,'领跑')),['愿者上钩','领跑弯道○','位置感','领跑直线○','逆时针○']);
  assert.deepEqual(names(parse(source,'跟前')),['准备突围','跟前直线○','领跑踌躇','跟前弯道○','逆时针○']);
  const green = parse('技能推荐\n居中推荐\n翘尾巴\n后追推荐\n一鼓作气\n绿技能推荐\n逆时针。\n居中直线。\n后追直线。\n顺时针。');
  assert.deepEqual(names(green),['逆时针○','顺时针○']);
});

test('interleaved charts without headings use only supported exclusive skills, never global or mandatory guesses', () => {
  const text = ['技能推荐','T0必学','抢先','打基础','领跑直线','技能推荐','跟前弯道','跟前直线','尾流'].join('\n');
  const first=parse(text);
  assert.deepEqual(first.styles,['领跑','跟前']);
  assert.equal(first.canApply,false);
  assert.ok(first.warnings.some(w=>w.message.includes('交错')));
  assert.deepEqual(levels(parse(text,'领跑')), {抢先:null,'领跑直线○':null});
  assert.deepEqual(levels(parse(text,'跟前')), {'跟前弯道○':null,'跟前直线○':null});
  const insufficient = parse(text.replace('跟前弯道','尾流'));
  assert.equal(insufficient.canApply,false);
  assert.equal(insufficient.styles,undefined);
});

test('a common block and corroborated role headings can survive an otherwise interleaved grid', () => {
  const text = [
    '技能推荐','大差距','领跑','推荐','抢先','位置感','领跑','领跑直线','打基础',
    '技能推荐','领跑弯道','跟前弯道','跟前直线','尾流','通用','顺时针','领跑踌躇','翘尾巴'
  ].join('\r\n');
  const first = parse(text);
  assert.deepEqual(first.styles, ['大差距领跑','领跑','跟前']);
  assert.equal(first.hasCommon, true);
  const common = ['顺时针○','领跑踌躇','翘尾巴'];
  assert.deepEqual(names(first),common);
  assert.deepEqual(names(parse(text,'大差距领跑')), ['抢先','位置感',...common]);
  assert.deepEqual(names(parse(text,'领跑')), ['领跑直线○','打基础','领跑弯道○',...common]);
  assert.deepEqual(names(parse(text,'跟前')), ['跟前弯道○','跟前直线○',...common]);
  for (const role of first.styles) spans(text,parse(text,role));
});

test('stacked or conflicting headings do not authorize importing unrelated skills from a grid', () => {
  const text = [
    '技能推荐','领跑','跟前','跟前直线','跟前弯道','尾流','领跑','抢先','跟前直线','位置感',
    '技能推荐','领跑弯道','通用技能','顺时针','跟前直线','技能推荐','翘尾巴'
  ].join('\n');
  assert.deepEqual(names(parse(text)),['顺时针○']);
  assert.deepEqual(names(parse(text,'领跑')),['抢先','领跑弯道○','顺时针○']);
  assert.deepEqual(names(parse(text,'跟前')),['跟前直线○','跟前弯道○','顺时针○']);
  const partial = parse('技能推荐\n领跑直线\n技能推荐\n跟前直线\n共通技能\n打基础');
  assert.deepEqual(names(partial),['打基础']);
  assert.equal(partial.styles,undefined);
});

test('stored scope data stays in sync with the local skill catalog', async () => {
  const {guideScopes} = await import('../scripts/build-guide-scopes.mjs');
  const {skills}=require('../hint-finder/data/cn.json');
  const source = require('node:fs').readFileSync(require.resolve('../factor-recognizer.js'),'utf8').replace(/\r\n/g,'\n');
  assert.ok(source.includes(guideScopes(skills)));
  const sample = guideScopes([...skills, {name:'不能确定', scope:'跟前, 居中'}, {name:'抢先', scope:'通用'}]);
  assert.doesNotMatch(sample, /"不能确定"|"抢先"/);
});

test('traditional correction paths survive the skill-only view of the catalog', () => {
  const db = recognizer.buildCatalogIndex([...catalog, {type:3,num:75,name:'夏日光晕'}], {
    aliases:[{alias:'夏日天空下的光暈', target:'夏日光晕', matchKind:'traditional'}]
  });
  const source='关键技能推荐\n领跑推荐\n夏日天空下的光量\n跟前推荐\n准备突围';
  const r=parse(source,'领跑',db);
  assert.equal(r.resolved[0].matchKind,'traditional-fuzzy');
  assert.deepEqual(names(r),['夏日光晕']);
  spans(source,r);
});

test('an explicit seed summary keeps scenario names and stat variants, but not other styles’ restricted skills', () => {
  const db=recognizer.buildCatalogIndex([...catalog,{type:6,num:10,name:'巅峰杯剧本'},{type:4,num:36,name:'比赛的真谛·耐+'}]);
  const source='技能推荐\n领跑必学：愿者上钩\n后追必学：打基础\n种马因子推荐：真谛耐+巅峰杯一鼓作气';
  const a=parse(source,'领跑',db);
  assert.deepEqual(names(a),['愿者上钩','比赛的真谛·耐+','巅峰杯剧本']);
  assert.deepEqual(names(parse(source,'后追',db)),['打基础','比赛的真谛·耐+','巅峰杯剧本','一鼓作气']);
  assert.deepEqual(names(parse('真谛·耐',null,db)),['比赛的真谛·耐']);
  assert.equal(parse('真谛',null,db).canApply,false);
  assert.equal(parse('真谛耐+').canApply,false);
});

test('a common heading without any recognized item never creates an empty common preview button', () => {
  const guide='技能推荐\n领跑必学：愿者上钩 不推荐抢先\n跟前必学：准备突围\n通用继承固有：某角色待定';
  const first=parse(guide);
  const selected=parse(guide,'领跑');
  assert.equal(first.hasCommon,false);
  assert.equal(selected.hasCommon,false);
  assert.equal(first.canApply,false);
  assert.deepEqual(names(selected),['愿者上钩']);
  assert.ok(selected.warnings.some(w=>w.code==='excluded-section'));
});

test('an explicit named straight can be recovered without moving adjacent general skills', () => {
  const guide='关键技能推荐\n居中推荐\n翘尾巴\n后追推荐\n一鼓作气\n居中直线。\n尾流';
  assert.deepEqual(names(parse(guide,'居中')),['翘尾巴','居中直线○']);
  assert.deepEqual(names(parse(guide,'后追')),['一鼓作气','尾流']);
});

test('one-character aliases need a real skill boundary and unknown explicit stars remain blocking', () => {
  const source='技能推荐\n居中必学：轰翘尾巴\n后追必学：一鼓作气\n后追优先：今天真轰动啊';
  assert.deepEqual(names(parse(source,'居中')),['震天高呼！特雷森后援团！！','翘尾巴']);
  assert.deepEqual(names(parse(source,'后追')),['一鼓作气']);
  const wrong=parse(source.replace('今天真轰动啊','未知三十星'),'后追');
  assert.equal(wrong.canApply,false);
  assert.ok(wrong.unknown.length);
});

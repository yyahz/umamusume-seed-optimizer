const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ranking = require("../ranking.js");

const source = fs.readFileSync(path.join(__dirname, "../content.js"), "utf8");

test("an unopened sidebar injects just its launcher and does not contact storage or the page", () => {
  const work = [];
  const shadow = {
    getElementById(id) {
      assert.equal(id, "launcher");
      return { addEventListener() {} };
    },
    addEventListener() {}
  };
  const host = { style:{setProperty() {}}, dataset:{}, attachShadow:()=>shadow };
  const context = {
    UmaSeedRanking:ranking,
    window:{ addEventListener() {}, postMessage:()=>work.push("bridge"), innerWidth:1280, innerHeight:720 },
    chrome:{
      runtime:{ getURL:p=>p, sendMessage:()=>work.push("session") },
      storage:{local:{get:()=>work.push("preferences")}}
    },
    document:{createElement:()=>host, documentElement:{appendChild() {}}}
  };
  vm.runInNewContext(source, context);
  assert.deepEqual(work, []);
  assert.match(shadow.innerHTML, /id="launcher"/);
  assert.doesNotMatch(shadow.innerHTML, /<iframe|id="panel"/);
});

function loadSeedFunctions(names, context) {
  const definitions = names.map(name => {
    const start = source.search(new RegExp("  (async )?function " + name + "\\("));
    assert.notEqual(start, -1, name);
    return source.slice(start, source.indexOf("\n  }", start) + 4);
  });
  return vm.runInNewContext(definitions.join("\n") + "\n({" + names.join(",") + "})", context);
}

const factorPalette = vm.runInNewContext(
  source.slice(source.indexOf("  const COLOR_META ="), source.indexOf("  const ICONS =")) +
  "\n({ COLOR_META, WHITE_SUBTYPE_META })"
);

function resultRenderer(colorOrder = ranking.DEFAULT_COLOR_ORDER) {
  const state = { resultTotal: 1, resultContext: { colorOrder, collapsedIds: new Set() }, factorCatalogNames: new Map(), roles: [] };
  const api = loadSeedFunctions(["renderResults", "renderResultCards", "renderResultFactors", "escapeHtml", "handleResultClick", "factorVisualMeta"], {
    state, ranking, ...factorPalette,
    ICONS: { copy: "", down: "" }
  });
  return { state, ...api };
}

test("result cards distinguish ordinary scores, required coverage and both missing star amounts", () => {
  const { state, renderResults } = resultRenderer();
  const speed = { type: 1, num: 1, name: "速度", minStars: 9, minSelfStars: 3, tier: 1 };
  const mud = { type: 2, num: 34, name: "泥地", minStars: 1, tier: ranking.REQUIRED_TIER };
  const candidate = { role_id: "demo", hero_card: { factors: [
    { ...speed, total_rarity: 7, rarity: 2 }, { ...mud, total_rarity: 1, rarity: 0 }
  ] } };
  const render = (...desiredFactors) => {
    state.results = ranking.rankCandidates([candidate], { desiredFactors });
    const html = renderResults();
    assert.doesNotMatch(html, /紧凑|完整|列表默认视图|data-view|分色评分|breakdown|result-hint|先比必需|按必需因子|综合分仅用于|★ 为家系合计/);
    return html;
  };
  const mixed = render(speed, mud);
  assert.match(mixed, /必需达标 1\/1/);
  assert.match(mixed, /score-value">41\.1<\/div><div class="score-label">偏好分/);
  assert.match(mixed, /总达标 1\/2/);
  assert.match(mixed, /速度 7★\(本体2\)<strong>家系差2★ · 本体差1★/);
  assert.match(mixed, /class="required-tag">必需<\/b><span class="required-name">泥地 1★/);
  assert.ok(mixed.indexOf("泥地") < mixed.indexOf("速度"));
  assert.doesNotMatch(mixed, /其他因子|detail-toggle|result-details/);
  const required = render({ ...speed, tier: ranking.REQUIRED_TIER }, mud);
  assert.match(required, /50.0%/);
  assert.match(required, /score-label">必需达标率/);
  assert.match(required, /required-factor shortfall"[^>]*><b class="required-tag">必需<\/b><span class="required-name">速度 7★\(本体2\)<strong>家系差2★ · 本体差1★/);
  assert.doesNotMatch(required, /双门槛达标/);
  const ordinary = render(speed);
  assert.match(ordinary, /score-label">综合匹配/);
  assert.doesNotMatch(ordinary, /required-factor|required-tag|必需达标/);
});

test("a maximum-depth quality search ranks all candidates, keeps only visible scores and does not rebuild controls for progress", async () => {
  let requests = 0, detailed = 0, formWrites = 0, resultWrites = 0, cooldowns = 0;
  const state = {
    open:true, selected:new Map([["1:1",{}]]), results:[], colorOrder:ranking.DEFAULT_COLOR_ORDER,
    depth:15, highQuality:true, filterFull:true, busy:false
  };
  const context = {
    AbortController, state, RESULT_LIMIT:80, MANY_FACTOR_COOLDOWN_THRESHOLD:15, controlsDirty:false, restoreSeedScroll:false,
    elements:{body:{scrollTop:200,getBoundingClientRect:()=>({top:100}),scrollTo({top}){this.scrollTop=top;}},
      results:{set innerHTML(html){if(html) resultWrites++;}}},
    host:{dataset:{windowScale:"1.08"}}, window:{matchMedia:()=>({matches:true})},
    renderedResults:null,
    ranking:{
      ...ranking,
      createSearchScorer(prefs) {
        const scorer = ranking.createSearchScorer(prefs);
        return { ...scorer, details(item) { detailed++; return scorer.details(item); } };
      }
    },
    preferenceDocument:()=>({depth:state.depth, highQuality:state.highQuality, desiredFactors:Array.from({length:42},(_,num)=>({type:4,num,tier:num===0?4:1}))}),
    searchGuard:{beginBatch() {}, endBatch() {}, finishSearch() { cooldowns++; }, async request() {
      requests++;
      const records = Array.from({length:20},(_,i)=>{
        const id = (requests-1)*20+i+1;
        return {role_id:id, hero_card:{win_race_count:id, factors:[{type:4,num:1,rarity:2}]}};
      });
      return {cached:true,value:{code:0,data:{records,has_next_page:true}}};
    }},
    shadow:{getElementById:id=>id==="results-section" ? {getBoundingClientRect:()=>({top:1180})} : null},
    renderControls(){formWrites++;}, renderResults:()=>state.results.length ? "cards" : "",
    updateActionBar(){}, cooldownSeconds:()=>0
  };
  const api = loadSeedFunctions(["searchCandidates","responseRecords","refreshSeedTab","refreshResults","render"],context);
  await api.searchCandidates();
  assert.equal(state.statusKind,"success",state.status);
  assert.equal(requests,255); // no productive groups to earn additional pages
  assert.equal(cooldowns,1);
  assert.equal(detailed,80);
  assert.equal(state.resultTotal,5100);
  assert.equal(context.elements.body.scrollTop,1186); // 200 + 1080 / 1.08 - 14
  assert.equal(state.results.length,80);
  assert.equal(state.results[0].candidate.role_id,5100);
  assert.equal(formWrites,0);
  assert.equal(resultWrites,1);
  api.render();
  assert.equal(formWrites,1);
  assert.equal(resultWrites,1);
  state.colorOrder = [...state.colorOrder].reverse();
  api.render();
  assert.equal(resultWrites,1, "changing the next search's color order should not recreate the visible cards");
});

test("long-closed panels release the index and card DOM, retaining the selection, results and scroll position", () => {
  const rows = [{score:100}];
  const state = {open:true, results:rows, factorIndex:{}, colorOrder:["blue"], selected:new Map([["1:1",{}]])};
  const elements = { body:{scrollTop:250}, results:{innerHTML:"cards",replaceChildren(){this.innerHTML="";}} };
  const context = {state,elements,closedPanelTimer:1,renderedResults:rows,restoreSeedScroll:false,lastSeedScroll:0,renderResults:()=>"cards"};
  const api = loadSeedFunctions(["releaseClosedPanel","refreshResults"],context);
  api.releaseClosedPanel();
  assert.equal(elements.results.innerHTML,"cards");
  state.open = false;
  api.releaseClosedPanel();
  assert.equal(elements.results.innerHTML,"");
  assert.equal(state.factorIndex,null);
  assert.equal(state.results,rows);
  assert.equal(state.selected.size,1);
  elements.body.scrollTop = 0;
  state.open = true;
  api.refreshResults();
  assert.equal(elements.results.innerHTML,"cards");
  assert.equal(elements.body.scrollTop,250);
});

test("bounded ranking and summary scores match full stable ranking, including ties and replaced role records", () => {
  const desiredFactors = Array.from({length:24}, (_,i) => ({
    type: 1+i%6, num: i, tier: 1+i%4, minStars: 1+i%7, minSelfStars: i%3
  }));
  for (const colorOrder of [ranking.DEFAULT_COLOR_ORDER, [...ranking.DEFAULT_COLOR_ORDER].reverse()]) {
    const prefs = {desiredFactors, colorOrder};
    const scorer = ranking.createSearchScorer(prefs);
    const pool = Array.from({length:170}, (_,i)=>({
      role_id:String(i%50),
      hero_card:{win_race_count:i%7, factors:desiredFactors.filter(f=>(i+f.num)%3)
        .map(f=>({type:f.type,num:f.num,total_rarity:(i+f.num)%10,rarity:i%4}))}
    }));
    pool.push(structuredClone(pool[0]));
    const full = ranking.rankCandidates(pool, prefs);
    const light = pool.map(scorer.summary);
    assert.equal(light[0],scorer.summary(pool[0]));
    assert.notEqual(light[0],light[50]);
    for (const limit of [10,30,80,200]) {
      const top = ranking.topScores(light.values(), prefs, limit);
      for (const [i,item] of top.entries()) {
        assert.equal(item.candidate,full[i].candidate);
        assert.deepEqual(item.breakdown, full[i].breakdown);
        assert.deepEqual(item.satisfied.map(f=>f.num),full[i].satisfied.map(f=>f.num));
      }
      assert.deepEqual(top.map(item=>scorer.details(item.candidate)),full.slice(0,limit));
    }
  }
});

test("compact search pages keep aliases, unrequested factors, duplicate resolution, avatars and risk signals", () => {
  const bridge = require("../page-bridge.js");
  const row = {role_id:"123", unused:"omit", hero_card:{card_name:"名", win_race_count:12,
    icon_url:"self",icon_url_f:"father",icon_url_m:"mother", unused:"omit", factors:[
      {type:1, factor_num:2, factor_name:"耐力", rarity:2, other:"omit"},
      {type:1, num:2, name:"耐力", rarity:1, total_rarity:8},
      {type:4, factor_id:4, factor_name:"打基础", rarity:3}
    ]}};
  const src = {code:0, riskControl:true, data:{has_next_page:true, records:[row]}};
  const page = bridge.compactSearchResponse(src);
  assert.equal(page.data.has_next_page,true);
  assert.equal(page.riskControl,true);
  assert.ok(!JSON.stringify(page).includes("omit"));
  const compact = page.data.records[0];
  assert.deepEqual(ranking.summarizeCandidateFactors(compact),ranking.summarizeCandidateFactors(row));
  assert.equal(compact.hero_card.name,"名");
  for (const key of ["icon_url","icon_url_f","icon_url_m","win_race_count"]) {
    assert.equal(compact.hero_card[key],row.hero_card[key]);
  }
  const login = {code:-101,message:"登录"};
  assert.equal(bridge.compactSearchResponse(login),login);
});

test("only create visible batches, preserve the viewed extent and ignore detached observers", () => {
  let callback, target;
  const list = {lastElementChild:null, insertAdjacentHTML(_, text) {
    this.lastElementChild = {parentElement:this, text};
  }};
  const results = {
    set innerHTML(text) { list.insertAdjacentHTML("beforeend",text); },
    contains(card) {return card.parentElement===list;},
    querySelector() { return list; }
  };
  const state = {colorOrder:["blue"], results:Array.from({length:78},(_,i)=>i)};
  const elements = {results,body:{}};
  const context = { state, elements, renderedResults:null, restoreSeedScroll:false,
    CARD_BATCH_SIZE:10,renderResults:n=>"0-"+n,renderResultCards:(start,end)=>start+"-"+end,
    IntersectionObserver:class {
      constructor(cb) {callback=cb;}
      observe(node) {target=node;}
      disconnect(){target=null;}
    }
  };
  const api=loadSeedFunctions(["refreshResults","appendResultCards"],context);
  api.refreshResults();
  const stale=target;
  assert.equal(target.text,"0-10");
  callback([{target,isIntersecting:true}]);
  assert.equal(target.text,"10-20");
  state.results=state.results.slice();
  api.refreshResults();
  assert.equal(target.text,"0-20");
  callback([{target:stale,isIntersecting:true}]);
  assert.equal(elements.cardCount,20);
  for(let i=20;i<78;i+=10) callback([{target,isIntersecting:true}]);
  assert.equal(list.lastElementChild.text,"70-78");
  assert.equal(target,null);
  state.results=[];
  api.refreshResults();
  assert.equal(elements.cardCount,0);
});

test("fresh pages share only identical compact factors within a run, preserving multiplicity and cached rows", () => {
  const {responseRecords}=loadSeedFunctions(["responseRecords"],{});
  const base={type:4, num:100, name:"技能", rarity:2, total_rarity:5};
  const pool=new Map();
  function records(factors, dictionary) {
    return responseRecords({data:{records:[{hero_card:{factors}}]}},dictionary)[0].hero_card.factors;
  }
  const first=records([base],pool);
  const variants=[{...base},{...base},{...base,num:"100"},{...base,type:5},{...base,name:"另一个"},
    {...base,rarity:1},{...base,total_rarity:7}];
  const expected=structuredClone(variants);
  const second=records(variants,pool);
  assert.deepEqual(second,expected);
  assert.equal(second[0],first[0]);
  assert.equal(second[1],first[0]);
  for(const other of second.slice(2)) assert.notEqual(other,first[0]);
  const cached=Object.freeze([{...base}]);
  assert.equal(records(cached,null),cached);
  assert.notEqual(records([{...base}],new Map())[0],first[0]);
});

test("red-first results keep the required race, both red factors, then both blue factors together", () => {
  const colorOrder = ["red", "blue", "green", "white"];
  const { state, renderResults } = resultRenderer(colorOrder);
  const stamina = { type: 1, num: 2, name: "耐力", total_rarity: 3 };
  const mile = { type: 2, num: 32, name: "英里", total_rarity: 5, rarity: 2 };
  const required = { type: 5, num: 8, name: "皋月奖", tier: ranking.REQUIRED_TIER, total_rarity: 2, rarity: 2 };
  const factors = [
    { type: 1, num: 1, name: "速度", total_rarity: 6, rarity: 3 },
    { type: 2, num: 21, name: "领跑", total_rarity: 2 },
    stamina, mile, required
  ];
  state.results = ranking.rankCandidates([{ role_id: "sample", hero_card: { factors } }],
    { colorOrder, desiredFactors: [stamina, mile, required] });
  const html = renderResults();
  assert.match(html, /皋月奖 2★\(本体2\).*英里 5★\(本体2\).*领跑 2★.*耐力 3★.*速度 6★\(本体3\)/);
  assert.doesNotMatch(html, /extra-factor|detail-toggle/);
  assert.equal((html.match(/class="required-tag"/g) || []).length, 1);
});

test("all 24 color orders group chips on each side of a single other-factors divider", () => {
  function permutations(colors) {
    if (colors.length === 0) return [[]];
    return colors.flatMap(c => permutations(colors.filter(other => other !== c)).map(rest => [c, ...rest]));
  }
  const groups = {
    blue: ["耐力", "速度"], red: ["英里", "领跑"], green: ["固有乙", "固有甲"],
    white: ["剧本乙", "剧本甲", "比赛乙", "技能乙", "技能甲", "比赛甲"]
  };
  const extraNames = new Set(["固有甲", "剧本甲", "技能甲", "比赛甲"]);
  const types = [1, 1, 2, 2, 3, 3, 6, 6, 5, 4, 4, 5];
  const factors = Object.values(groups).flat().map((name, i) => ({
    type: types[i], num: i + 1, name, total_rarity: 2
  }));
  // The first gray race precedes the selected skill, even as the unused skill
  // and race are sorted by subtype. Both share the same gray appearance.
  const desiredFactors = factors.filter((_, i) => [0, 2, 4, 6, 8, 9].includes(i));
  const required = { type: 5, num: 20, name: "必选比赛", tier: ranking.REQUIRED_TIER, rarity: 2 };
  desiredFactors.push(required);
  const candidate = { role_id: "sample", hero_card: { factors: [required, ...factors.slice().reverse()] } };
  const orders = permutations(ranking.DEFAULT_COLOR_ORDER);
  assert.equal(orders.length, 24);
  for (const colorOrder of orders) {
    const { state, renderResultCards } = resultRenderer(colorOrder);
    state.results = ranking.rankCandidates([candidate], { colorOrder, desiredFactors });
    const before = structuredClone(state.results);
    state.colorOrder = [...colorOrder].reverse();
    const html = renderResultCards(0, 1);
    const [main, extras, duplicate] = html.split('class="detail-toggle"');
    assert.ok(extras);
    assert.equal(duplicate, undefined);
    const names = section => [...section.matchAll(/title="([^"]+) · ([^"]+) · 家系 /g)].map(m => m[2]);
    const ordered = colorOrder.flatMap(c => groups[c]);
    assert.deepEqual(names(main), ["必选比赛", ...ordered.filter(n => !extraNames.has(n))]);
    assert.deepEqual(names(extras), ordered.filter(n => extraNames.has(n)));
    assert.doesNotMatch(main, /extra-factor/);
    assert.doesNotMatch(extras, /selected-factor|required-factor/);
    assert.equal((html.match(/other-factor extra-factor/g) || []).length, 4);
    assert.deepEqual(state.results, before);
  }
});

test("results show every extra factor by default, with required misses first and no duplicates", () => {
  const { state, renderResults } = resultRenderer();
  const make = (type, num, name) => ({ type, num, name, total_rarity: 3, rarity: 1, minStars: 2, tier: 1 });
  const skill = make(4, 6, "技能甲");
  const speed = make(1, 1, "速度");
  const extra = make(4, 7, "技能乙");
  const required = { ...make(4, 8, "必选<技能>"), tier: ranking.REQUIRED_TIER };
  const candidate = { role_id: "demo", hero_card: { name: "<test>", factors: [
    extra, skill, make(2, 2, "草地"), speed, extra, make(3, 5, "固有"), make(5, 9, "比赛"), make(6, 1, "剧本")
  ] } };
  state.results = ranking.rankCandidates([candidate], { desiredFactors: [skill, speed, make(4,10,"丙"), make(4,11,"丁"), required] });
  const html = renderResults();
  assert.match(html, /推荐列表.*共 1 位候选/);
  assert.match(html, /必需达标 0\/1/);
  assert.match(html, /&lt;test&gt;/);
  assert.doesNotMatch(html, /<test>|<技能>|分色评分|全部因子与评分/);
  assert.ok(html.indexOf("data-copy-id") < html.indexOf("hero-family"));
  const [primary, details] = html.split('class="detail-toggle"');
  assert.match(primary, /速度 3★.*草地 3★.*技能甲 3★/);
  assert.match(primary, /其他缺项 · 2/);
  assert.match(primary, /class="missing-chip required-factor"[^>]*><b class="required-tag">必需<\/b><span class="required-name">必选&lt;技能&gt; · 未找到/);
  assert.ok(primary.indexOf("必选") < primary.indexOf("速度"));
  assert.equal(primary.split("必选&lt;技能&gt;").length - 1, 1);
  assert.match(primary, /class="missing-chip">丁<\/span>/);
  assert.match(details, /aria-expanded="true" aria-controls="extras-0"><span class="detail-title">其他因子<\/span><span class="detail-action">收起/);
  assert.match(details, /class="factor-chip-list result-details" id="extras-0">/);
  assert.match(details, /固有 3★.*技能乙 3★.*比赛 3★.*剧本 3★/);
  assert.doesNotMatch(details, /缺项|未找到|技能甲/);
  for (const name of ["技能乙","固有","比赛","剧本"]) {
    assert.equal(html.split(">" + name + " 3★").length - 1, 1);
    assert.ok(details.includes(">" + name + " 3★"));
  }
});

test("one card can collapse without hiding misses or changing other rows during live ranking and lazy loads", () => {
  const { state, renderResultCards, renderResults, handleResultClick } = resultRenderer();
  const desired = { type: 1, num: 1, name: "速度" };
  const missing = { type: 5, num: 7, name: "皋月奖", tier: ranking.REQUIRED_TIER };
  const extra = { type: 4, num: 2, name: "弯道能手" };
  state.results = ranking.rankCandidates(Array.from({length: 11}, (_, i) => ({
    role_id: 100 + i, hero_card: { factors: [desired, extra] }
  })), { desiredFactors: [desired, missing] });
  state.resultContext.live = true;
  const id = String(state.results[0].candidate.role_id);
  const details = { hidden: false };
  const card = { dataset: { index: "0" }, querySelector: selector => selector === ".result-details" ? details : null };
  const label = {};
  const toggle = {
    closest: selector => selector === ".detail-toggle" ? toggle : selector === ".result-card" ? card : null,
    querySelector: selector => selector === ".detail-action" ? label : null,
    setAttribute(k, v) { this[k] = v; }
  };
  const visible = renderResults(10);
  assert.match(visible, /class="results-heading"><h2>推荐列表<\/h2><\/div>/);
  assert.doesNotMatch(visible, /分批更新|class="result-count"/);
  assert.equal((visible.match(/aria-expanded="true"/g) || []).length, 10);
  handleResultClick({ target: toggle });
  assert.equal(details.hidden, true);
  assert.equal(label.textContent, "展开");
  assert.equal(toggle["aria-expanded"], "false");
  assert.deepEqual([...state.resultContext.collapsedIds], [id]);
  assert.match(renderResultCards(10, 11), /aria-expanded="true" aria-controls="extras-10"/);
  state.results = [...state.results].reverse();
  state.resultContext = { ...state.resultContext, live: false, partial: true };
  assert.match(renderResults(), /搜索中断，仅展示已取得的部分结果/);
  assert.match(renderResultCards(0, 1), /aria-expanded="true"/);
  const moved = renderResultCards(10, 11);
  assert.match(moved, /皋月奖.*速度[\s\S]*aria-expanded="false" aria-controls="extras-10".*其他因子.*展开/);
  assert.match(moved, /class="factor-chip-list result-details" id="extras-10" hidden>.*extra-factor.*弯道能手/);
  card.dataset.index = "10";
  handleResultClick({ target: toggle });
  assert.equal(details.hidden, false);
  assert.equal(label.textContent, "收起");
  assert.equal(toggle["aria-expanded"], "true");
  assert.equal(state.resultContext.collapsedIds.size, 0);
  assert.match(renderResultCards(10, 11), /aria-expanded="true" aria-controls="extras-10".*其他因子.*收起[\s\S]*id="extras-10">/);
});

test("required badges cover every color, including mapped gold skills, with no extra empty section", () => {
  const { state, renderResults } = resultRenderer();
  const desiredFactors = [
    { type: 1, num: 1, name: "速度" },
    { type: 2, num: 2, name: "英里" },
    { type: 3, num: 3, name: "固有" },
    { type: 4, num: 4, name: "金技能", virtualGold: true, lowerSkillName: "白技能" },
    { type: 5, num: 5, name: "皋月奖" },
    { type: 6, num: 6, name: "剧本" }
  ].map(f => ({...f, tier: ranking.REQUIRED_TIER, minStars: 2, minSelfStars: 1}));
  const factors = desiredFactors.map(f => ({ ...f, total_rarity: 2, rarity: 1 }));
  state.results = ranking.rankCandidates([{role_id: "1", hero_card: { factors }}], { desiredFactors });
  const html = renderResults();
  assert.match(html, /必需达标 6\/6/);
  assert.equal((html.match(/class="required-tag">必需/g) || []).length, 6);
  assert.match(html, /class="required-name">金技能 → 白技能 2★\(本体1\)/);
  assert.doesNotMatch(html, /其他因子|detail-toggle|missing-chip|shortfall/);
});

test("required factor names keep the category background when met, short or missing", () => {
  const { state, renderResults } = resultRenderer();
  const palette = ["#DFF6FD", "#FFECF1", "#E3F2C8", "#EBEFF4", "#EBEFF4", "#FFF5BF"];
  const desiredFactors = palette.flatMap((_, i) => ["达标", "不足", "缺失"].map((label, j) => ({
    type: i + 1, num: j + 1, name: label + (i + 1), tier: ranking.REQUIRED_TIER, minStars: 2
  })));
  const factors = desiredFactors.filter(f => f.num !== 3)
    .map(f => ({ ...f, total_rarity: f.num === 1 ? 2 : 1, rarity: 1 }));
  state.results = ranking.rankCandidates([{ role_id: "demo", hero_card: { factors } }], { desiredFactors });
  const html = renderResults();
  const chips = [...html.matchAll(/<span class="([^"]*required-factor[^"]*)" style="[^"]*--factor-soft:(#[A-F0-9]+)"[^>]*><b class="required-tag">必需<\/b><span class="required-name">([^<]+)(?:<strong>[^<]+<\/strong>)?<\/span>/g)];
  assert.equal(chips.length, desiredFactors.length);
  for (const [, classes, soft, text] of chips) {
    const factor = desiredFactors.find(f => text.startsWith(f.name));
    assert.equal(soft, palette[factor.type - 1], text);
    assert.equal(classes.includes("shortfall"), factor.num === 2, text);
    assert.equal(classes.includes("missing-chip"), factor.num === 3, text);
  }
});

test("copy from the banner uses the friend ID independently of the other factors", async () => {
  const copies = [];
  const button = { dataset:{copyId:"001234567890"} };
  const {handleResultClick} = loadSeedFunctions(["handleResultClick","copyResultId"], {
    navigator:{clipboard:{writeText:async value=>copies.push(value)}}, ICONS:{check:"✓"}
  });
  await handleResultClick({target:{closest:selector=>selector==="[data-copy-id]" ? button : null}});
  assert.deepEqual(copies,["001234567890"]);
  assert.equal(button.innerHTML,"✓已复制");
});

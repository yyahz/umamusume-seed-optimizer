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

test("a full search ranks all candidates, keeps only visible scores and does not rebuild controls for progress", async () => {
  let requests = 0, ranked = 0, formWrites = 0, resultWrites = 0;
  const state = {
    open:true, selected:new Map([["1:1",{}]]), results:[], colorOrder:ranking.DEFAULT_COLOR_ORDER,
    depth:5, filterFull:true, busy:false
  };
  const context = {
    state, RESULT_LIMIT:80, MANY_FACTOR_COOLDOWN_THRESHOLD:15, controlsDirty:false, restoreSeedScroll:false,
    elements:{body:{},results:{set innerHTML(html){if(html) resultWrites++;}}},
    renderedResults:null, renderedOrder:"",
    ranking:{
      planQueries:()=>Array.from({length:14},()=>({label:"offline",filters:[]})),
      rankCandidates:items=>{ranked=items.length;return items.reverse();}
    },
    preferenceDocument:()=>({desiredFactors:[{}]}),
    searchGuard:{async request() {
      requests++;
      const records = Array.from({length:20},(_,i)=>({role_id:(requests-1)*20+i+1}));
      return {value:{code:0,data:{records,has_next_page:true}}};
    }},
    shadow:{getElementById:()=>null},
    renderControls(){formWrites++;}, renderResults:()=>state.results.length ? "cards" : "",
    updateActionBar(){}, cooldownSeconds:()=>0
  };
  const api = loadSeedFunctions(["searchCandidates","responseRecords","refreshSeedTab","refreshResults","render"],context);
  await api.searchCandidates();
  assert.equal(state.statusKind,"success",state.status);
  assert.equal(requests,70);
  assert.equal(ranked,1400);
  assert.equal(state.resultTotal,1400);
  assert.equal(state.results.length,80);
  assert.equal(state.results[0].role_id,1400);
  assert.equal(formWrites,0);
  assert.equal(resultWrites,1);
  api.render();
  assert.equal(formWrites,1);
  assert.equal(resultWrites,1);
  state.colorOrder = [...state.colorOrder].reverse();
  api.render();
  assert.equal(resultWrites,2);
});

test("long-closed panels release the index and card DOM, retaining the selection, results and scroll position", () => {
  const rows = [{score:100}];
  const state = {open:true, results:rows, factorIndex:{}, colorOrder:["blue"], selected:new Map([["1:1",{}]])};
  const elements = { body:{scrollTop:250}, results:{innerHTML:"cards",replaceChildren(){this.innerHTML="";}} };
  const context = {state,elements,closedPanelTimer:1,renderedResults:rows,renderedOrder:"blue",restoreSeedScroll:false,lastSeedScroll:0,renderResults:()=>"cards"};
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

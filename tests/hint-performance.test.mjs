import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import * as search from '../hint-finder/search.mjs';

const read = name => readFileSync(new URL('../hint-finder/' + name, import.meta.url), 'utf8');
const data = JSON.parse(read('data/cn.json'));
const groups = search.groupSkills(data.skills);

test('suggestion counts match every direct result, including merged grades and duplicate sources', () => {
  const lookup = search.createSkillLookup(data.cards, groups);
  for (const skill of data.skills) {
    const state = search.selectSkill(search.defaultState(),skill.id);
    assert.equal(lookup.count(skill.id), search.findCards(data.cards,state,groups).length, skill.name);
  }
  assert.equal(lookup.count(-1),0);
});

test('suggestions rank an exact match before the limit without rereading the catalog', () => {
  const skills = Array.from({length:30}, (_,i)=>({id:i+1,name:'一'+i+'马'}));
  skills.push({id:31,name:'马○'},{id:32,name:'马◎'});
  let reads = 0;
  const cards = [{get training(){ reads++; return [31]; }, event:[31,32]}];
  const lookup = search.createSkillLookup(cards,search.groupSkills(skills));
  const before = reads;
  for (const value of ['马', ' 马◎ ', '马〇', '马○/◎']) {
    const suggestions = lookup.suggest(value);
    assert.equal(suggestions.length,24);
    assert.equal(suggestions[0].id,31);
    assert.equal(lookup.count(32),1);
  }
  assert.equal(reads,before);
});

test('multiple lower skills score distinct matches before rarity and card ID', () => {
  const sample = search.groupSkills([{id:1,name:'甲○'}, {id:2,name:'甲◎'}, {id:3,name:'乙'}]);
  const cards = [
    {id:10,rarity:'SSR',training:[1,2],event:[1]},
    {id:11,rarity:'R',training:[1],event:[3]},
    {id:12,rarity:'SSR',training:[],event:[2]},
    {id:13,rarity:'SR',training:[3],event:[]}
  ];
  const state = {...search.defaultState(), selected:[1,2,3]};
  assert.deepEqual(search.findCards(cards,state,sample).map(c=>c.id),[11,12,10,13]);
});

test('the hidden tier is built on first visit, reused on return and invalidated on a new query', async () => {
  // Count actual card markup writes in the app, rather than relying on a timer.
  const nodes = new Map();
  function element(selector) {
    if (!nodes.has(selector)) nodes.set(selector, {
      html:'', writes:0, querySelector:element, querySelectorAll:()=>[], setAttribute(){}, removeAttribute(){},
      addEventListener(name,fn){ this[name]=fn; },
      set innerHTML(value){ this.html=value; this.writes++; },
      replaceChildren(){ this.html=''; }
    });
    return nodes.get(selector);
  }
  const document = element('document');
  const context = {
    ...search, document, window:element('window'), URLSearchParams,
    fetch:async()=>({ok:true,json:async()=>data}), history:{replaceState(){}}, location:{search:''}
  };
  const app = read('app.mjs').replace(/^import[^;]+;/,'');
  await runInNewContext(app,context);
  const direct = element('#results'), lower = element('#lower-results');
  const switchTo = resultTier => element('#tier-switch').click({target:{closest:()=>({dataset:{resultTier}})}});
  const choose = name => {
    element('#skill-input').value = name;
    element('#skill-search-button').click();
  };
  choose('紫电圆刃');
  assert.ok(direct.html.includes('紫电圆刃'));
  assert.equal(lower.writes,0);
  assert.equal(element('#skill-options').writes,0);
  const directWrites = direct.writes;
  switchTo('lower');
  assert.ok(lower.html.includes('短距离弯道'));
  switchTo('gold');
  switchTo('lower');
  assert.equal(lower.writes,1);
  assert.equal(direct.writes,directWrites);
  choose('百万马力');
  assert.equal(lower.html,'');
  switchTo('lower');
  assert.ok(lower.html.includes('十万马力'));
  assert.equal(lower.writes,2);
});

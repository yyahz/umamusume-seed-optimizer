import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { defaultState, groupSkills, findCardSections, skillIds, safeImageUrl } from '../hint-finder/search.mjs';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const seed = read('content.js');
const hints = read('hint-finder/app.mjs');

// Test the same rendering functions as the extension without starting browser APIs.
function definition(source, name) {
  const start = source.indexOf('function ' + name + '(');
  assert.notEqual(start, -1, name);
  const end = source.indexOf(source === seed ? '\n  }' : '\n}', start);
  assert.notEqual(end, -1, name);
  return source.slice(start, source.indexOf('}', end) + 1);
}

test('manual factor selection can undo a reset with the recognizer closed', () => {
  const state = { selected:new Map(), guideOpen:false, recognitionNotice:{message:'已重置'}, importUndo:{kind:'reset'} };
  const render = runInNewContext(['escapeHtml','renderRecognitionNotice','renderSelectedFactors']
    .map(name => definition(seed, name)).join('\n') + '\nrenderSelectedFactors', {state, ICONS:{}, ranking:{REQUIRED_TIER:4}});
  assert.match(render(), /id="undo-factor-import"[^>]*>撤销本次重置/);
  state.importUndo = null;
  assert.doesNotMatch(render(), /id="undo-factor-import"/);
});

test('role tiles separate the costume, escape names and hide redundant pagination', () => {
  const role = {name:'[特别追梦者]特别周', card_id:1, rarity:3, icon_url:'portrait.png'};
  const state = {roles:[role,{name:'名字<测试>',card_id:2,rarity:1}], rolePage:1, roleRarity:'all', selectedRoleIds:new Set(['1'])};
  const render = runInNewContext(['escapeHtml','filteredRoles','renderRoleCatalog']
    .map(name => definition(seed,name)).join('\n') + '\nrenderRoleCatalog', {state, ROLE_PAGE_SIZE:1, ICONS:{}});
  assert.match(render(), /<img class="role-image" src="portrait\.png" alt="" loading="lazy" draggable="false">/);
  assert.match(seed, /\.role-image\s*\{[^}]*object-fit:contain/);
  assert.match(render('名字'), /role-image-fallback/);
  assert.match(render(), /class="role-option-name">特别周</);
  assert.match(render(), /class="role-costume">特别追梦者</);
  assert.match(render(), /aria-pressed="true"/);
  assert.doesNotMatch(render(), /class="catalog-pagination"[^>]*hidden/);
  assert.match(render('名字'), /class="catalog-pagination"[^>]*hidden/);
  assert.match(render('名字'), /名字&lt;测试&gt;/);
});

test('support and lower-only pagers disappear on one page and disable only the unavailable direction', () => {
  for (const key of ['pageOffset', 'lowerOffset']) {
    const buttons = [-1,1].map(offset => ({dataset:{[key]:String(offset)}}));
    const label = {};
    const nav = {querySelector:()=>label, querySelectorAll:()=>buttons};
    const update = runInNewContext('(' + definition(hints,'syncPagination') + ')', {$:()=>nav});
    update('nav', key, {page:1, totalPages:1});
    assert.equal(nav.hidden, true);
    for (const page of [1,2,3]) {
      update('nav', key, {page, totalPages:3});
      assert.equal(nav.hidden, false);
      assert.equal(label.textContent, '第 ' + page + ' / 3 页');
      assert.deepEqual(buttons.map(b=>b.disabled), [page === 1, page === 3]);
    }
  }
});

test('short previews put the requested skill or its lower grade first and keep full detail counts', () => {
  const data = JSON.parse(read('hint-finder/data/cn.json'));
  const groups = groupSkills(data.skills);
  const gold = groups.find(s=>s.name==='紫电圆刃');
  const state = {...defaultState(), selected:[gold.id]};
  const {direct, lower} = findCardSections(data.cards,state,groups);
  const skills = new Map(data.skills.map(s=>[s.id,s]));
  const ids = new Map(groups.flatMap(g=>g.ids.map(id=>[id,g.id])));
  const render = runInNewContext(['cardHeading','skillAppearance','skillIcon','pill','allCardSkills','renderCards']
    .map(name => definition(hints,name)).join('\n') + '\nrenderCards',
    {state,skills,skillIds,safeImageUrl,escape:String,colors:{},groupId:id=>ids.get(id) ?? id});
  const solo = render([direct[0]]);
  assert.ok(solo.includes('共 ' + skillIds(direct[0]).size + ' 个技能'));
  assert.equal(solo.match(/data-skill=/g).length, Math.min(skillIds(direct[0]).size, 6));
  assert.equal(Number(solo.match(/data-skill="(\d+)"/)[1]),gold.id);
  const cards = render(lower).split('<article ').slice(1);
  assert.ok(cards.length > 1);
  for (const card of cards) {
    const preview = [...card.matchAll(/data-skill="(\d+)"/g)];
    assert.ok(preview.length <= 3);
    assert.ok(gold.lowerSkills.some(s=>ids.get(s.id)===ids.get(Number(preview[0][1]))));
  }
});

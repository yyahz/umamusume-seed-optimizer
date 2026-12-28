const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const contentSource = fs.readFileSync(path.join(__dirname, "..", "content.js"), "utf8");

test("factor UI includes the current official foreground and background palette", () => {
  const officialTokens = [
    "#008AC5", "#DFF6FD",
    "#E84B85", "#FFECF1",
    "#4E8E04", "#E3F2C8",
    "#4D5D7C", "#EBEFF4",
    "#AA7D00", "#FFF5BF"
  ];

  for (const token of officialTokens) {
    assert.ok(contentSource.includes(token), `missing official factor color ${token}`);
  }
});

test("white factor subtypes keep scenario gold separate from skill and race blue-gray", () => {
  assert.match(contentSource, /剧本:\s*\{[^}]*color:\s*"#AA7D00"[^}]*soft:\s*"#FFF5BF"/);
  assert.match(contentSource, /技能:\s*\{[^}]*color:\s*"#4D5D7C"[^}]*soft:\s*"#EBEFF4"/);
  assert.match(contentSource, /比赛:\s*\{[^}]*color:\s*"#4D5D7C"[^}]*soft:\s*"#EBEFF4"/);
});

test("manual factor search matches bundled Traditional aliases and keeps Simplified results", () => {
  assert.match(contentSource, /factorSearchAliases:\s*new Map\(\)/);
  assert.match(contentSource, /function normalizeCatalogSearch\(value\)/);
  assert.match(contentSource, /state\.factorSearchAliases\.get\(factor\.name\)/);
  assert.match(contentSource, /aliases\.push\(normalizeCatalogSearch\(item\.alias\)\)/);
  assert.match(contentSource, /state\.factorSearchAliases\.set\(item\.target, aliases\)/);
  assert.match(contentSource, /factor\.name\.toLocaleLowerCase|normalizeCatalogSearch\(factor\.name\)/);
});

test("result cards keep names, star values, and the copy action compact", () => {
  assert.equal(contentSource.includes("好友种马 #"), false);
  assert.equal(contentSource.includes("${match.stars}/${match.minStars}★"), false);
  assert.equal(contentSource.includes("${match.selfStars}/${match.minSelfStars}★"), false);
  assert.match(contentSource, /\.copy-button\s*\{[^}]*white-space:nowrap/);
});

test("required factors use a distinct gold label and a red warning for both kinds of unmet requirements", () => {
  assert.match(contentSource, /\.required-tag\s*\{[^}]*background:#ffcb4b; color:#512e00;[^}]*white-space:nowrap/);
  assert.match(contentSource, /\.required-factor:is\(\.shortfall,\.missing-chip\) \.required-tag\s*\{[^}]*background:#bd3446; color:white/);
  assert.match(contentSource, /\.required-name\s*\{[^}]*min-width:0[^}]*background:var\(--factor-soft\)/);
  assert.match(contentSource, /\.factor-chip-list \.required-factor\s*\{[^}]*max-width:100%/);
});

test("result cards show the body and both parent portraits from the search response", () => {
  assert.match(contentSource, /const parentImages = \[hero\.icon_url_f \|\| "", hero\.icon_url_m \|\| ""\]/);
  assert.match(contentSource, /class="hero-family"/);
  assert.match(contentSource, /class="parent-images"/);
  assert.match(contentSource, /class="parent-image"/);
  assert.match(contentSource, /\.hero-image,\.parent-image\s*\{[^}]*aspect-ratio:1[^}]*object-fit:contain/);
});

test("parent portraits share one row on wide cards and stack on narrow panels", () => {
  assert.match(contentSource, /\.hero-family\s*\{[^}]*grid-template-columns:73px auto/);
  assert.match(contentSource, /\.parent-images\s*\{[^}]*grid-template-columns:repeat\(2,52px\)/);
  const queries = contentSource.split("@container optimizer-panel");
  for (const [width, size] of [[530, 40], [440, 36]]) {
    const query = queries.find(css => css.trimStart().startsWith(`(max-width:${width}px)`) && css.includes(".parent-images"));
    assert.ok(query?.includes(`.parent-images { grid-template-columns:${size}px;`), `expected stacked parents at ${width}px`);
  }
});

test("selected factors can be reset in one click and restored", () => {
  assert.match(contentSource, /id="reset-factors"[^>]*>\$\{ICONS\.reset\}重置因子<\/button>/);
  assert.match(contentSource, /function resetSelectedFactors\(\)/);
  assert.match(contentSource, /state\.selected\.clear\(\)/);
  assert.match(contentSource, /撤销本次重置/);
  assert.match(contentSource, /角色、颜色顺序和搜索范围保持不变/);
  assert.match(contentSource, /state\.results = Array\.isArray\(undo\.results\)/);
});

test("required leads the group list and the existing editor offers all four priorities", () => {
  assert.match(contentSource, /new Map\(\[ranking\.REQUIRED_TIER, 1, 2, 3\]/);
  assert.match(contentSource, /const tierOptions = \[1, 2, 3, ranking\.REQUIRED_TIER\]/);
  assert.match(contentSource, /tier === ranking\.REQUIRED_TIER \? "必需" : \["高", "中", "低"\]\[tier - 1\]/);
  assert.match(contentSource, /tierLabel\(value\)/);
  assert.match(contentSource, /未达双门槛时不算合格/);
  assert.match(contentSource, /必需达标/);
  assert.match(contentSource, /四类因子均可设为“必需”/);
});

test("the selected factor editor includes a direct remove action", () => {
  assert.match(contentSource, /data-remove-factor="\$\{escapeHtml\(key\)\}"/);
  assert.match(contentSource, /container\.addEventListener\("click"/);
  assert.match(contentSource, /state\.selected\.delete\(removeFactor\)/);
  assert.match(contentSource, /aria-label="删除\$\{escapeHtml\(item\.name\)\}"/);
});

test("self star selectors include zero as no self-factor requirement", () => {
  assert.match(contentSource, /MAX_SELF_STARS \+ 1/);
  assert.match(contentSource, /stars === 0 \? 'aria-label="0★ · 本体无要求"'/);
  assert.match(contentSource, /title="0★ 表示本体无要求"/);
  assert.match(contentSource, /本体 0★ 表示本体可以没有该因子/);
});

test("color order explains its equal-score tie breaker", () => {
  assert.match(contentSource, /同分时按此顺序比较/);
});

test("new factors default to zero self stars", () => {
  assert.match(contentSource, /默认家系 1★、本体 0★/);
  assert.match(contentSource, /minSelfStars: previous\?\.minSelfStars \?\? ranking\.DEFAULT_SELF_STARS/);
});

test("gold skills show their mapped lower white factor in catalog and selection UI", () => {
  assert.match(contentSource, /gold-skill/);
  assert.match(contentSource, /金技能 → \$\{factor\.lowerSkillName\}/);
  assert.match(contentSource, /对应因子：\$\{escapeHtml\(factor\.lowerSkillName\)\}/);
  assert.match(contentSource, /goldSkillMap\.extendFactorCatalog\(liveFactors\)/);
});

test("long gold skill names wrap instead of appearing partially loaded", () => {
  assert.match(contentSource, /\.gold-skill \.factor-option-name\s*\{[^}]*white-space:normal/);
  assert.match(contentSource, /\.factor-option-mapping\s*\{[^}]*overflow-wrap:anywhere/);
});

test("all factor names wrap instead of being truncated with an ellipsis", () => {
  assert.match(contentSource, /\.factor-option-name\s*\{[^}]*white-space:normal/);
  assert.match(contentSource, /\.factor-option-name\s*\{[^}]*overflow-wrap:anywhere/);
  assert.equal(/\.factor-option-name\s*\{[^}]*text-overflow:ellipsis/.test(contentSource), false);
});

test("panel header uses the packaged extension icon and a safe BWIKI source link", () => {
  assert.match(contentSource, /chrome\.runtime\.getURL\("icons\/icon-48\.png"\)/);
  assert.match(contentSource, /class="brand-mark"><img/);
  assert.match(contentSource, /class="launcher-icon" src="\$\{extensionIconUrl\}"/);
  assert.match(contentSource, /\.launcher-icon\s*\{[^}]*width:30px[^}]*height:30px/);
  assert.match(contentSource, /class="source-link" href="https:\/\/wiki\.biligame\.com\/umamusume\/"/);
  assert.match(contentSource, /target="_blank" rel="noopener noreferrer"/);
  assert.match(contentSource, />数据来源：BWIKI<\/a>/);
  assert.match(contentSource, /种马搜索器<span class="brand-credit">by Songe<\/span>/);
  assert.match(contentSource, /\.brand-credit\s*\{[^}]*opacity:\.68[^}]*font-size:10px/);
});

test("product-facing text consistently uses the searcher name", () => {
  assert.match(contentSource, /aria-label="打开种马搜索器"/);
  assert.match(contentSource, /<span>种马搜索器<\/span>/);
  assert.match(contentSource, /id="optimizer-title">种马搜索器<span class="brand-credit">by Songe<\/span><\/h1>/);
  assert.equal(contentSource.includes("种马优选器"), false);
});

test("bulk recognition accumulates batches and applies sequential skill priority tiers once", () => {
  assert.match(contentSource, /recognitionBatches: \[\]/);
  assert.match(contentSource, /function mergeRecognitionItems\(extraItems = \[\]\)/);
  assert.match(contentSource, /id="stage-factor-recognition"/);
  assert.match(contentSource, /id="apply-pending-recognition"/);
  assert.match(contentSource, /id="clear-pending-recognition"/);
  assert.match(contentSource, /id="use-guide-order" type="checkbox"/);
  assert.match(contentSource, /前 10 项高，第 11–20 项中，其余低/);
  assert.match(contentSource, /新增技能都设为高/);
  assert.match(contentSource, /按攻略标注分档/);
  assert.match(contentSource, /tierByKey\.get\(key\) \?\? 1/);
  assert.match(contentSource, /state\.recognitionBatches = \[\]/);
});

test("paste temporarily replaces the manual catalog while sharing the selected list", () => {
  assert.match(contentSource, /guideOpen: false/);
  assert.match(contentSource, /id="toggle-guide".*返回手选.*粘贴攻略/);
  assert.match(contentSource, /state\.guideOpen \? renderQuickRecognizer\(\) : renderConfigurator\(\)/);
  assert.match(contentSource, /id="selected-factors">\$\{renderSelectedFactors\(\)\}/);
  assert.doesNotMatch(contentSource, /smart-recognition-toggle|识别并预览|加入待导入|应用全部/);
});

test("role catalog uses three-row pagination instead of progressive loading", () => {
  assert.match(contentSource, /const ROLE_PAGE_SIZE = 6/);
  assert.match(contentSource, /data-role-page="previous"/);
  assert.match(contentSource, /data-role-page="next"/);
  assert.match(contentSource, /class="catalog-page-status" aria-live="polite"/);
  assert.equal(contentSource.includes("role-catalog-more"), false);
  assert.equal(contentSource.includes("roleCatalogLimit"), false);
});

test("selected factors remain visible across colors and white subtype tabs", () => {
  const selected = contentSource.slice(contentSource.indexOf("function renderSelectedFactors("), contentSource.indexOf("function normalizeCatalogSearch("));
  assert.match(selected, /state\.selected\.entries\(\)/);
  assert.doesNotMatch(selected, /activeSubtype|activeColor/);
  assert.match(contentSource, /function filteredCatalogFactors[\s\S]*?factor\.subtype === state\.activeSubtype/);
});

test("automatic candidate caching and rescoring remain without a force refresh switch", () => {
  assert.doesNotMatch(contentSource, /force-refresh|forceRefresh|本次强制刷新/);
  assert.match(contentSource, /searchGuard\.clearCache\(\)/);
  assert.match(contentSource, /复用 \$\{cacheHits\} 页缓存后重新评分/);
});

test("recognition labels distinguish proportional long-name OCR correction", () => {
  assert.match(contentSource, /traditional-fuzzy-multi[^\n]+繁中长名称多字容错/);
  assert.match(contentSource, /fuzzy-multi[^\n]+长名称多字容错/);
});

test("previews use tier groups and reserve the message panel for blocking errors", () => {
  assert.match(contentSource, /\.recognition-preview-list\s*\{[^}]*max-height:clamp[^}]*overflow-y:auto/);
  assert.match(contentSource, /\.picked-list \.tier-items\s*\{[^}]*max-height:clamp[^}]*overflow-y:auto/);
  assert.match(contentSource, /\.picked-factor\s*\{[^}]*overflow-wrap:anywhere/);
  assert.match(contentSource, /aria-label="待导入因子"/);
  assert.match(contentSource, /function renderRecognitionProblems\(ambiguous, unknown, errors\)/);
  assert.doesNotMatch(contentSource, /renderRecognitionAutoSummary|自动纠错 · |跳过不推荐项 · |查看未导入的攻略文字|showHigh/);
  assert.match(contentSource, /\.tier-block\.vacant\s*\{[^}]*border-style:dashed/);
  assert.match(contentSource, /\.tier-block\.factor-drop-active/);
  assert.match(contentSource, /\.tier-block\[data-factor-tier="4"\]/);
  assert.doesNotMatch(contentSource, /class="factor-tier|tier-targets/);
  assert.match(contentSource, /需要修改 \$\{total\} 处，修正后才能导入/);
  assert.match(contentSource, /id="recognition-problems" role="alert" tabindex="-1"/);
  assert.equal(contentSource.includes("<b>识别提示</b>"), false);
});

test("panel continuously follows browser window resizing", () => {
  assert.match(contentSource, /--panel-layout-width:480px/);
  assert.match(contentSource, /width:min\(100dvw,var\(--panel-layout-width\)\)/);
  assert.match(contentSource, /scale:var\(--panel-scale\)/);
  assert.match(contentSource, /function updateResponsivePanelLayout\(\)/);
  assert.match(contentSource, /380 \+ 580 \* progress \*\* 1\.35/);
  assert.match(contentSource, /0\.92 \+ 0\.16 \* progress \*\* 1\.5/);
  assert.match(contentSource, /requestAnimationFrame\(\(\) =>/);
  assert.match(contentSource, /window\.addEventListener\("resize", scheduleResponsivePanelLayout, \{ passive: true \}\)/);
  assert.match(contentSource, /window\.visualViewport\?\.addEventListener\("resize", scheduleResponsivePanelLayout/);
  assert.equal(contentSource.includes("data-window-maximized"), false);
  assert.match(contentSource, /container:optimizer-panel \/ inline-size/);
  assert.match(contentSource, /@container optimizer-panel \(max-width:530px\)/);
  assert.match(contentSource, /@container optimizer-panel \(max-width:459px\)/);
  assert.match(contentSource, /--fs-title:clamp\(18px,calc\(16px \+ \.25vw\),22px\)/);
  assert.match(contentSource, /\.factor-catalog\s*\{[^}]*max-height:clamp\(220px,34dvh,400px\)/);
  assert.match(contentSource, /\.role-catalog\s*\{[^}]*grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(contentSource, /\.catalog-pagination\s*\{[^}]*grid-template-columns:minmax\(88px,1fr\) auto minmax\(88px,1fr\)/);
  assert.match(contentSource, /@media \(max-height:700px\)/);
});

test("normal searches skip cooldown while fifteen-factor searches use two seconds", () => {
  assert.match(contentSource, /MANY_FACTOR_COOLDOWN_THRESHOLD\s*=\s*15/);
  assert.match(contentSource, /preferences\.desiredFactors\.length\s*>=\s*MANY_FACTOR_COOLDOWN_THRESHOLD/);
  assert.equal(contentSource.includes("访问保护：候选请求始终串行"), false);
  assert.equal(contentSource.includes("隐私提示：点击搜索后"), false);
});

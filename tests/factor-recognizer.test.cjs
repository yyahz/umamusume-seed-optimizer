const test = require("node:test");
const assert = require("node:assert/strict");
const recognizer = require("../factor-recognizer.js");
const traditionalNameMap = require("../traditional-name-map.js");

function factor(type, num, name) {
  return { type, num, name };
}

const catalog = [
  factor(1, 4, "毅力"),
  factor(1, 1, "速度"),
  factor(1, 3, "力量"),
  factor(2, 22, "英里"),
  factor(3, 301, "夏日光晕"),
  factor(4, 401, "心头一击♪啾"),
  factor(4, 402, "位置感"),
  factor(4, 403, "打基础"),
  factor(4, 404, "点燃青春·智"),
  factor(4, 405, "点燃青春·速"),
  factor(4, 406, "危险回避"),
  factor(4, 407, "顺时针○"),
  factor(6, 601, "URA剧本"),
  factor(4, 777, "777"),
  factor(4, 900, "神速闪耀王"),
  factor(4, 902, "逃脱术"),
  factor(4, 903, "抢先"),
  factor(4, 904, "沙浴○"),
  factor(4, 905, "领跑弯道○"),
  factor(4, 906, "太阳的睿智"),
  factor(4, 907, "无法阻挡的热情冲刺"),
  factor(4, 908, "马力全开"),
  factor(4, 909, "马力全开！"),
  factor(3, 910, "向着，更远的地方……"),
  factor(2, 911, "领跑"),
  factor(3, 912, "愿者上钩"),
  factor(3, 913, "行动·Cacao"),
  factor(3, 914, "群星闪耀之演剧"),
  factor(4, 915, "磐石之势"),
  factor(4, 916, "吞噬速度"),
  factor(4, 917, "斗志高昂"),
  factor(4, 918, "领跑者"),
  factor(4, 919, "英里统治者"),
  factor(4, 920, "神速"),
  factor(4, 921, "建立优势"),
  factor(4, 922, "弧线大师"),
  factor(4, 923, "游戏到此为止！"),
  factor(4, 924, "翘尾巴"),
  factor(4, 925, "英里弯道○"),
  factor(4, 926, "英里直线○"),
  factor(4, 927, "领跑直线○"),
  factor(4, 928, "直线能手"),
  factor(4, 929, "拼尽全力"),
  factor(4, 930, "要强"),
  factor(4, 931, "尾流"),
  factor(4, 932, "光明的征兆"),
  factor(4, 933, "人气股"),
  factor(4, 934, "瞄准前排"),
  factor(4, 935, "干劲十足"),
  factor(4, 936, "变速"),
  factor(4, 937, "专心一意"),
  factor(4, 938, "比赛的真谛·耐"),
  factor(4, 939, "坚韧不拔"),
  factor(4, 940, "全神贯注"),
  factor(4, 941, "猛冲"),
  factor(3, 942, "胜利的鼓动"),
  factor(4, 943, "短兵相接"),
  factor(4, 944, "优俊少女爱好者"),
  factor(4, 945, "势不可挡"),
  factor(4, 946, "回避失速优俊少女"),
  factor(4, 947, "跟前弯道○"),
  factor(4, 948, "跟前直线○"),
  factor(4, 949, "紧追不放"),
  factor(4, 950, "轻巧舞步")
];

const index = recognizer.buildCatalogIndex(catalog, {
  aliases: traditionalNameMap.buildAliases(catalog)
});

function byName(result, name) {
  return result.resolved.find((item) => item.factor.name === name);
}

test("exports the predictable browser and CommonJS core API", () => {
  assert.equal(typeof recognizer.buildCatalogIndex, "function");
  assert.equal(typeof recognizer.recognizeFactorText, "function");
  assert.equal(typeof recognizer.normalizeWithMap, "function");
  assert.equal(recognizer.DEFAULT_ALIASES["心头一击"], "心头一击♪啾");
  assert.equal(recognizer.DEFAULT_ALIASES.URA, "URA剧本");
});

test("recognizes the user's complete concatenated example", () => {
  const result = recognizer.recognizeFactorText(
    "毅力9本体3，英里9本体3，夏日光晕，心头一击，位置感打基础点燃青春智，危险回避,URA剧本",
    index
  );

  assert.deepEqual(result.resolved.map((item) => item.factor.name), [
    "毅力",
    "英里",
    "夏日光晕",
    "心头一击♪啾",
    "位置感",
    "打基础",
    "点燃青春·智",
    "危险回避",
    "URA剧本"
  ]);
  assert.equal(byName(result, "毅力").minStars, 9);
  assert.equal(byName(result, "毅力").minSelfStars, 3);
  assert.equal(byName(result, "英里").minStars, 9);
  assert.equal(byName(result, "英里").minSelfStars, 3);
  assert.equal(byName(result, "夏日光晕").minStars, null);
  assert.equal(result.coverage, 1);
  assert.equal(result.canApply, true);
});

test("normalizes fullwidth text and ignores punctuation placed inside names and thresholds", () => {
  const result = recognizer.recognizeFactorText(
    "毅・力：９★；本、体３！！！ｕｒａ・剧本３星",
    index
  );
  assert.equal(byName(result, "毅力").minStars, 9);
  assert.equal(byName(result, "毅力").minSelfStars, 3);
  assert.equal(byName(result, "URA剧本").minStars, 3);
  assert.equal(result.unknown.length, 0);
  assert.equal(result.canApply, true);
});

test("uses dynamic programming to segment a concatenated factor list", () => {
  const result = recognizer.recognizeFactorText("位置感打基础点燃青春智", index);
  assert.deepEqual(result.resolved.map((item) => item.factor.name), [
    "位置感",
    "打基础",
    "点燃青春·智"
  ]);
  assert.equal(result.coverage, 1);
});

test("resolves an explicit alias by its target name", () => {
  const result = recognizer.recognizeFactorText("心头一击9", index);
  const match = byName(result, "心头一击♪啾");
  assert.equal(match.matchKind, "alias");
  assert.equal(match.minStars, 9);
});

test("normalization removes the middle dot but preserves meaningful circles", () => {
  const youth = recognizer.recognizeFactorText("点燃青春智", index);
  const circle = recognizer.recognizeFactorText("顺时针○", index);
  const wrongCircle = recognizer.recognizeFactorText("顺时针◎", index);
  assert.equal(byName(youth, "点燃青春·智").matchKind, "exact");
  assert.equal(byName(circle, "顺时针○").matchKind, "exact");
  assert.equal(wrongCircle.resolved.length, 0);
});

test("preserves plus signs so base and enhanced factor names stay distinct", () => {
  const plusIndex = recognizer.buildCatalogIndex([
    factor(4, 1, "点燃青春·智"),
    factor(4, 2, "点燃青春·智+")
  ]);
  const base = recognizer.recognizeFactorText("点燃青春智", plusIndex);
  const enhanced = recognizer.recognizeFactorText("点燃青春智+", plusIndex);
  const fullwidth = recognizer.recognizeFactorText("点燃青春智＋", plusIndex);

  assert.deepEqual(base.resolved.map((item) => item.factor.name), ["点燃青春·智"]);
  assert.equal(base.ambiguous.length, 0);
  assert.deepEqual(enhanced.resolved.map((item) => item.factor.name), ["点燃青春·智+"]);
  assert.deepEqual(fullwidth.resolved.map((item) => item.factor.name), ["点燃青春·智+"]);
  assert.equal(recognizer.normalizeWithMap("点燃青春·智+").text, "点燃青春智+");
});

test("prefix completion cannot silently add + or ◎ when only the enhanced name exists", () => {
  const enhancedOnly = recognizer.buildCatalogIndex([
    factor(4, 1, "点燃青春·智+"), factor(4, 2, "领跑直线◎"), factor(4, 3, "领跑弯道○")
  ]);
  for (const name of ["点燃青春智", "领跑直线"]) {
    const r = recognizer.recognizeFactorText("必备：" + name, enhancedOnly);
    assert.equal(r.canApply, false);
    assert.deepEqual(r.resolved, []);
  }
  const explicit = recognizer.recognizeFactorText("点燃青春智＋、领跑直线◎、领跑弯道", enhancedOnly);
  assert.equal(explicit.canApply, true);
  assert.deepEqual(explicit.resolved.map(i=>i.factor.name), ["点燃青春·智+", "领跑直线◎", "领跑弯道○"]);
});

test("matches Latin factor text without case sensitivity", () => {
  for (const text of ["ura剧本", "URA剧本", "ＵｒＡ剧本"]) {
    const result = recognizer.recognizeFactorText(text, index);
    assert.equal(result.resolved[0].factor.name, "URA剧本");
  }
});

test("resolves the common URA shorthand without guessing a three-character prefix", () => {
  for (const text of ["ura", "URA", "ＵｒＡ"]) {
    const result = recognizer.recognizeFactorText(text, index);
    assert.equal(result.resolved[0].factor.name, "URA剧本");
    assert.equal(result.resolved[0].matchKind, "alias");
    assert.equal(result.canApply, true);
  }
});

test("reports an incomplete prefix when multiple catalog factors share it", () => {
  const result = recognizer.recognizeFactorText("点燃青春", index);
  assert.equal(result.resolved.length, 0);
  assert.equal(result.ambiguous.length, 1);
  assert.deepEqual(result.ambiguous[0].candidates.map((item) => item.name), [
    "点燃青春·智",
    "点燃青春·速"
  ]);
  assert.equal(result.canApply, false);
});

test("accepts only globally unique prefixes satisfying length and ratio bounds", () => {
  const result = recognizer.recognizeFactorText("神速闪耀", index);
  assert.equal(result.resolved[0].factor.name, "神速闪耀王");
  assert.equal(result.resolved[0].matchKind, "prefix");
});

test("keeps unknown residue visible and prevents one-click apply", () => {
  const result = recognizer.recognizeFactorText("毅力9火箭URA剧本", index);
  assert.deepEqual(result.resolved.map((item) => item.factor.name), ["毅力", "URA剧本"]);
  assert.deepEqual(result.unknown.map((item) => item.normalized), ["火箭"]);
  assert.ok(result.coverage < 1);
  assert.equal(result.canApply, false);
});

test("does not propagate thresholds to the next factor", () => {
  const result = recognizer.recognizeFactorText("毅力9本体3英里", index);
  assert.equal(byName(result, "毅力").minStars, 9);
  assert.equal(byName(result, "毅力").minSelfStars, 3);
  assert.equal(byName(result, "英里").minStars, null);
  assert.equal(byName(result, "英里").minSelfStars, null);
  assert.equal(byName(result, "英里").explicitTotal, false);
  assert.equal(byName(result, "英里").explicitSelf, false);
});

test("accepts zero self stars as no self-factor requirement", () => {
  const result = recognizer.recognizeFactorText("毅力9本体0", index);
  const match = byName(result, "毅力");

  assert.equal(result.canApply, true);
  assert.equal(match.minStars, 9);
  assert.equal(match.minSelfStars, 0);
  assert.equal(match.explicitSelf, true);
});

test("consolidates duplicates with maximum explicit thresholds and a warning", () => {
  const result = recognizer.recognizeFactorText("毅力3，毅力9本体2，毅力本体3", index);
  const match = byName(result, "毅力");
  assert.equal(result.resolved.length, 1);
  assert.equal(match.minStars, 9);
  assert.equal(match.minSelfStars, 3);
  assert.equal(match.occurrences.length, 3);
  assert.equal(result.warnings.filter((item) => item.code === "duplicate-factor").length, 1);
});

test("reports out-of-range thresholds without clamping", () => {
  const result = recognizer.recognizeFactorText("毅力10本体4", index);
  const match = byName(result, "毅力");
  assert.equal(match.minStars, 10);
  assert.equal(match.minSelfStars, 4);
  assert.deepEqual(result.errors.map((item) => item.code), [
    "total-stars-out-of-range",
    "self-stars-out-of-range"
  ]);
  assert.equal(result.canApply, false);
});

test("supports factor names made of digits before parsing a numeric suffix", () => {
  const exact = recognizer.recognizeFactorText("777", index);
  const threshold = recognizer.recognizeFactorText("7779本体3", index);
  assert.equal(exact.resolved[0].factor.name, "777");
  assert.equal(exact.resolved[0].minStars, null);
  assert.equal(threshold.resolved[0].factor.name, "777");
  assert.equal(threshold.resolved[0].minStars, 9);
  assert.equal(threshold.resolved[0].minSelfStars, 3);
});

test("uses exact literal spelling to resolve normalized catalog collisions", () => {
  const collisionIndex = recognizer.buildCatalogIndex([
    factor(4, 1, "同名·因子"),
    factor(5, 2, "同名因子")
  ]);
  const plain = recognizer.recognizeFactorText("同名因子9", collisionIndex);
  const punctuated = recognizer.recognizeFactorText("同名·因子9", collisionIndex);
  assert.deepEqual(plain.resolved.map((item) => item.factor.name), ["同名因子"]);
  assert.equal(plain.resolved[0].minStars, 9);
  assert.deepEqual(punctuated.resolved.map((item) => item.factor.name), ["同名·因子"]);
  assert.equal(punctuated.resolved[0].minStars, 9);
});

test("keeps truly identical literal names ambiguous", () => {
  const collisionIndex = recognizer.buildCatalogIndex([
    factor(4, 1, "完全同名"),
    factor(5, 2, "完全同名")
  ]);
  const result = recognizer.recognizeFactorText("完全同名9", collisionIndex);
  assert.equal(result.resolved.length, 0);
  assert.equal(result.ambiguous.length, 1);
  assert.equal(result.ambiguous[0].candidates.length, 2);
  assert.equal(result.ambiguous[0].minStars, 9);
});

test("punctuation-only input is empty and cannot be applied", () => {
  const result = recognizer.recognizeFactorText("，。！？♪ · ★", index);
  assert.deepEqual(result.resolved, []);
  assert.deepEqual(result.unknown, []);
  assert.equal(result.coverage, 0);
  assert.equal(result.canApply, false);
});

test("avoids short-name prose false positives but accepts compact short lists", () => {
  const prose = recognizer.recognizeFactorText("我希望速度比较快", index);
  const list = recognizer.recognizeFactorText("速度力量毅力", index);
  assert.equal(prose.resolved.length, 0);
  assert.deepEqual(list.resolved.map((item) => item.factor.name), ["速度", "力量", "毅力"]);
  assert.equal(list.canApply, true);
});

test("multiline OCR lists correct one wrong or extra character and ignore noise lines", () => {
  const result = recognizer.recognizeFactorText(
    "愿者上钩\n领跑选学\n夏日天空下的光暈\n太陽的睿智\n位置感\n医逃脱术\n圆抢先\n园沙浴。\n领跑弯道。\n大\nb:",
    index
  );

  assert.deepEqual(result.resolved.map((item) => item.factor.name), [
    "愿者上钩",
    "夏日光晕",
    "太阳的睿智",
    "位置感",
    "逃脱术",
    "抢先",
    "沙浴○",
    "领跑弯道○"
  ]);
  assert.equal(byName(result, "夏日光晕").matchKind, "traditional");
  assert.equal(byName(result, "太阳的睿智").matchKind, "traditional");
  assert.equal(byName(result, "逃脱术").matchKind, "fuzzy");
  assert.equal(byName(result, "抢先").matchKind, "fuzzy");
  assert.equal(byName(result, "沙浴○").matchKind, "fuzzy");
  assert.equal(byName(result, "领跑弯道○").matchKind, "prefix");
  assert.equal(result.unknown.length, 0);
  assert.ok(result.warnings.some((item) => item.text === "领跑选学"));
  assert.ok(result.warnings.some((item) => item.text === "大"));
  assert.equal(result.canApply, true);
});

test("corrects one OCR character in a Traditional alias before mapping to Simplified Chinese", () => {
  const summer = recognizer.recognizeFactorText("夏日天空下的光量", index);
  const wisdom = recognizer.recognizeFactorText("太陽的睿慧", index);
  assert.equal(summer.resolved[0].factor.name, "夏日光晕");
  assert.equal(summer.resolved[0].matchKind, "traditional-fuzzy");
  assert.equal(summer.canApply, true);
  assert.equal(wisdom.resolved[0].factor.name, "太阳的睿智");
  assert.equal(wisdom.resolved[0].matchKind, "traditional-fuzzy");
  assert.equal(wisdom.canApply, true);
});

test("long names allow proportional multi-character OCR correction without relaxing short names", () => {
  const simplified = recognizer.recognizeFactorText("无法阻档的热清冲刺", index);
  const traditional = recognizer.recognizeFactorText("夏日天空上的光量", index);
  const tooManyErrors = recognizer.recognizeFactorText("无发阻档的热清冲刺", index);
  const shortNoise = recognizer.recognizeFactorText("领跑推荐", index);

  assert.equal(simplified.resolved[0].factor.name, "无法阻挡的热情冲刺");
  assert.equal(simplified.resolved[0].matchKind, "fuzzy-multi");
  assert.equal(traditional.resolved[0].factor.name, "夏日光晕");
  assert.equal(traditional.resolved[0].matchKind, "traditional-fuzzy-multi");
  assert.equal(tooManyErrors.resolved.length, 0);
  assert.equal(shortNoise.resolved.length, 0);
});

test("restores a missing circle for an exact two-character skill base only", () => {
  const restored = recognizer.recognizeFactorText("沙浴。", index);
  const unrelated = recognizer.recognizeFactorText("猛中", index);

  assert.equal(byName(restored, "沙浴○").matchKind, "fuzzy");
  assert.equal(restored.canApply, true);
  assert.equal(unrelated.resolved.length, 0);
});

test("uses literal punctuation to distinguish otherwise normalized canonical collisions", () => {
  const white = recognizer.recognizeFactorText("马力全开", index);
  const gold = recognizer.recognizeFactorText("马力全开！", index);
  const list = recognizer.recognizeFactorText("马力全开！猛冲", index);
  const whiteInList = recognizer.recognizeFactorText("马力全开。猛冲", index);

  assert.deepEqual(white.resolved.map((item) => item.factor.name), ["马力全开"]);
  assert.deepEqual(gold.resolved.map((item) => item.factor.name), ["马力全开！"]);
  assert.deepEqual(list.resolved.map((item) => item.factor.name), ["马力全开！", "猛冲"]);
  assert.deepEqual(whiteInList.resolved.map((item) => item.factor.name), ["马力全开", "猛冲"]);
  assert.equal(white.ambiguous.length, 0);
  assert.equal(gold.ambiguous.length, 0);
  assert.equal(list.ambiguous.length, 0);
  assert.equal(whiteInList.ambiguous.length, 0);
});

test("traditional aliases resolve the full target including distinguishing punctuation", () => {
  const result = recognizer.recognizeFactorText("必备：氣閥全開3星\nT2：油門全開！", index);
  assert.equal(result.canApply, true);
  assert.deepEqual(result.resolved.map(i => [i.factor.name,i.minStars,i.explicitTier,i.matchKind]), [
    ["马力全开",3,4,"traditional"], ["马力全开！",null,2,"traditional"]
  ]);
  const collision = recognizer.buildCatalogIndex([factor(1,1,"毅力"),factor(4,2,"意志力")], {
    aliases:[{alias:"意志力",target:"毅力",matchKind:"traditional"}]
  });
  const exact = recognizer.recognizeFactorText("T2：意志力", collision);
  assert.deepEqual(exact.resolved.map(i => i.factor.name), ["意志力"]);
});

test("joins two adjacent independently unknown OCR lines into one long factor", () => {
  const result = recognizer.recognizeFactorText("向着，更\n更远的地方.", index);

  assert.deepEqual(result.resolved.map((item) => item.factor.name), ["向着，更远的地方……"]);
  assert.equal(result.ambiguous.length, 0);
  assert.equal(result.canApply, true);
});

test("does not join recommendation headers or relax the rejected short OCR sample", () => {
  const result = recognizer.recognizeFactorText("领跑推荐\n领跑选学\n医猛中", index);

  assert.equal(result.resolved.length, 0);
  assert.equal(result.warnings.filter((warning) => warning.code === "ignored-line").length, 3);
});

test("single-line unknown residue remains strict", () => {
  const result = recognizer.recognizeFactorText("毅力9火箭URA剧本", index);
  assert.deepEqual(result.unknown.map((item) => item.normalized), ["火箭"]);
  assert.equal(result.canApply, false);
});

const longOcrSample = "领跑推荐愿者上钩领跑选学夏日天空下的光量行动·Cacao 群星闪耀之演剧磐石之势圆抢先危险回盗位置感点燃青春智吞噬速度 斗志高昂领跑者英里统治者中神速医逃脱术建立优势弧线大师夫 游戏到此为止！电翘尾巴大英里弯道。大领跑弯道。英里直线。大领跑直线。春太陽的睿智直线能手拼尽全力卖要强夫尾流园光明的征兆圆沙浴。人气股瞄准前排干劲十足园变速b:专心一意果比赛的真语·耐坚韧不拔上全神贯注园猛冲n";
const longOcrExpected = [
    "愿者上钩", "夏日光晕", "行动·Cacao", "群星闪耀之演剧", "磐石之势",
    "抢先", "危险回避", "位置感", "点燃青春·智", "吞噬速度", "斗志高昂",
    "领跑者", "英里统治者", "神速", "逃脱术", "建立优势", "弧线大师",
    "游戏到此为止！", "翘尾巴", "英里弯道○", "领跑弯道○", "英里直线○",
    "领跑直线○", "太阳的睿智", "直线能手", "拼尽全力", "要强", "尾流",
    "光明的征兆", "沙浴○", "人气股", "瞄准前排", "干劲十足", "变速",
    "专心一意", "比赛的真谛·耐", "坚韧不拔", "全神贯注", "猛冲"
];

test("long single-line OCR攻略 recovers embedded errors and ignores headers and residue", () => {
  const result = recognizer.recognizeFactorText(longOcrSample, index);

  assert.deepEqual(result.resolved.map((item) => item.factor.name), longOcrExpected);
  assert.equal(result.longOcr, true);
  assert.equal(result.canApply, true);
  assert.equal(result.unknown.length, 0);
  assert.equal(byName(result, "夏日光晕").matchKind, "traditional-fuzzy");
  assert.equal(byName(result, "危险回避").matchKind, "fuzzy");
  assert.ok(result.warnings.some((warning) => warning.text === "领跑推荐"));
  assert.ok(result.warnings.some((warning) => warning.text === "领跑选学"));
  assert.equal(result.resolved.some((item) => item.factor.name === "领跑"), false);
});

test("long OCR攻略 still uses paragraph recovery when stray newlines remain", () => {
  const wrapped = longOcrSample
    .replace("领跑推荐", "领跑推荐\n")
    .replace("领跑选学", "领跑选学\n")
    .replace("建立优势", "\n建立优势")
    .replace("太陽的睿智", "\n太陽的睿智")
    .replace("专心一意", "\n专心一意");
  const result = recognizer.recognizeFactorText(wrapped, index);

  assert.deepEqual(result.resolved.map((item) => item.factor.name), longOcrExpected);
  assert.equal(result.longOcr, true);
  assert.equal(result.canApply, true);
  assert.equal(byName(result, "夏日光晕").matchKind, "traditional-fuzzy");
  assert.equal(byName(result, "比赛的真谛·耐").matchKind, "fuzzy");
});

const noisyFrontOcrSample = "跟前推荐跟前选学向着，真更远的地方.夏日天空下的光量 胜利的鼓动群星闪耀之演剧短兵相接大优俊少女爱好者志高昂吞陈速度 英里统治者势不可挡建立优势弧线大师上回盗失速优俊少女天游戏到此为止！2翘尾巴卖英里弯道。卖跟前弯道。英里直线。跟前直线。直线能手为太陽的睿智要强紧追不放轻巧舞步医尾流女光明的征兆3沙浴。人气股瞄准前排干劲十足变速福比赛的真谛·耐全神贯注福医猛冲";
const noisyFrontOcrExpected = [
  "向着，更远的地方……", "夏日光晕", "胜利的鼓动", "群星闪耀之演剧",
  "短兵相接", "优俊少女爱好者", "斗志高昂", "吞噬速度", "英里统治者",
  "势不可挡", "建立优势", "弧线大师", "回避失速优俊少女",
  "游戏到此为止！", "翘尾巴", "英里弯道○", "跟前弯道○", "英里直线○",
  "跟前直线○", "直线能手", "太阳的睿智", "要强", "紧追不放", "轻巧舞步",
  "尾流", "光明的征兆", "沙浴○", "人气股", "瞄准前排", "干劲十足",
  "变速", "比赛的真谛·耐", "全神贯注", "猛冲"
];

test("long OCR攻略 separates adjacent skills when names lose or gain OCR characters", () => {
  const result = recognizer.recognizeFactorText(noisyFrontOcrSample, index);

  assert.deepEqual(result.resolved.map((item) => item.factor.name), noisyFrontOcrExpected);
  assert.equal(result.longOcr, true);
  assert.equal(result.canApply, true);
  assert.equal(result.unknown.length, 0);
  assert.equal(byName(result, "神速"), undefined);
  assert.deepEqual(result.warnings.map((warning) => warning.text), [
    "跟前推荐", "跟前选学", "卖", "卖", "医"
  ]);
});

function guideItems(result) {
  return result.resolved.map(item => [item.factor.name, item.explicitTier ?? null]);
}

test("explicit priority sections work on one line or under separate headings", () => {
  const expected = [["位置感", 4], ["打基础", 4], ["危险回避", 1], ["抢先", 3]];
  for (const guide of [
    "必备：位置感、打基础；推荐：危险回避；可选：抢先",
    "【必备】\n位置感\n打基础\n【推荐】危险回避\n可选：抢先",
    "## 必須\r\n1. 位置感\r\n2、打基础\r\n**推薦**：危险回避\r\n- 可選：抢先",
    "必需 位置感打基础 推荐 危险回避 选学 抢先"
  ]) {
    const result = recognizer.recognizeFactorText(guide, index);
    assert.equal(result.canApply, true, guide);
    assert.deepEqual(guideItems(result), expected, guide);
    assert.equal(result.warnings.length, 0, guide);
    for (const item of result.resolved) {
      assert.equal(guide.slice(item.span.start, item.span.end), item.factor.name);
    }
  }
});

test("compact labels need a known name and never split an official spelling", () => {
  for (const text of [
    "必备位置感，推荐打基础，可选危险回避，不需要抢先",
    "⭐必备：位置感　🟢推荐：打基础　⚪可选：危险回避",
    "领跑必备：位置感\n领跑推荐：打基础\n领跑可选：危险回避\n领跑不推荐：抢先"
  ]) {
    const result = recognizer.recognizeFactorText(text, index);
    assert.equal(result.canApply, true, text);
    assert.deepEqual(guideItems(result), [["位置感",4],["打基础",1],["危险回避",3]], text);
    for (const item of result.resolved) assert.equal(text.slice(item.span.start, item.span.end), item.factor.name);
  }
  const tiers = recognizer.recognizeFactorText("T1位置感 T2打基础 T3危险回避", index);
  assert.equal(tiers.canApply, true);
  assert.deepEqual(guideItems(tiers), [["位置感",1],["打基础",2],["危险回避",3]]);
  const local = recognizer.buildCatalogIndex([...catalog,factor(4,967,"不要抢先")]);
  assert.deepEqual(guideItems(recognizer.recognizeFactorText("可选：不要抢先、位置感", local)), [["不要抢先",3],["位置感",3]]);
});

test("compact tier labels respect catalog names starting in digits or ending in punctuation", () => {
  const local = recognizer.buildCatalogIndex([
    ...catalog, factor(3, 981, "113跌114起"), factor(3, 982, "G00 1st.F∞；")
  ]);
  const r = recognizer.recognizeFactorText("T1777、T2113跌114起、G00 1st.F∞；（必备）", local);
  assert.equal(r.canApply, true);
  assert.deepEqual(guideItems(r), [["777",1],["113跌114起",2],["G00 1st.F∞；",4]]);
  const unknown = recognizer.recognizeFactorText("T1777：位置感", local);
  assert.deepEqual(guideItems(unknown), [["位置感",null]]);
  assert.equal(unknown.warnings[0].code, "unknown-tier");
});

test("a trailing tag binds to the final recognized factor, including punctuation in its name", () => {
  const result = recognizer.recognizeFactorText("T2：位置感 打基础（必备）、向着，更远的地方……（可选）", index);
  assert.equal(result.canApply, true);
  assert.deepEqual(guideItems(result), [["位置感",2],["打基础",4],["向着，更远的地方……",3]]);
});

test("a list correction works before a written-out star count", () => {
  const result = recognizer.recognizeFactorText("可选：位置感、危险回盗六星（本體兩星）", index);
  assert.equal(result.canApply, true);
  assert.deepEqual(result.resolved.map(i=>[i.factor.name,i.minStars,i.minSelfStars]), [["位置感",null,null],["危险回避",6,2]]);
});

test("tier headings, inline labels and trailing labels have bounded scope", () => {
  for (const guide of [
    "T1 位置感 T2 打基础 T3 危险回避",
    "【Ｔ１】位置感，T 2：打基础，tier 3：危险回避",
    "位置感（推荐）、打基础（T2）、危险回避（可选）",
    "位置感 (推荐)、打基础 （T2）、危险回避 （可选）"
  ]) {
    const r = recognizer.recognizeFactorText(guide, index);
    assert.equal(r.canApply, true, guide);
    assert.deepEqual(guideItems(r), [["位置感", 1], ["打基础", 2], ["危险回避", 3]]);
  }
  const mixed = recognizer.recognizeFactorText("必备：速度9\n\n英里\nT2：位置感、打基础（必备）\n红因子：领跑", index);
  assert.deepEqual(guideItems(mixed), [["速度", 4], ["英里", null], ["位置感", 2], ["打基础", 4], ["领跑", null]]);
  assert.equal(mixed.resolved[0].minStars, 9);
});

test("a category qualifier immediately after a label preserves that label", () => {
  const r = recognizer.recognizeFactorText("必备：蓝因子：速度\n红因子：英里\n不推荐：白因子：位置感\n可选：抢先", index);
  assert.equal(r.canApply, true);
  assert.deepEqual(guideItems(r), [["速度",4],["英里",null],["抢先",3]]);
  assert.ok(r.warnings.some(w => w.code === "excluded-section" && w.text === "位置感"));
});

test("unsupported tier headings end the previous section without guessing a priority", () => {
  const result = recognizer.recognizeFactorText("技能优先级：必备：位置感；T1.5：英里；T4：打基础；T3：抢先", index);
  assert.equal(result.canApply, true);
  assert.deepEqual(guideItems(result), [["位置感",4],["英里",null],["打基础",null],["抢先",3]]);
  assert.deepEqual(result.warnings.map(w=>w.text), ["T1.5","T4"]);
});

test("negative lists are never imported and the next positive heading resumes the list", () => {
  for (const guide of [
    "不推荐：抢先（可选）\nT1：危险回避",
    "不推荐：位置感、打基础\n推荐：危险回避",
    "【不建議】\n位置感\n打基础\nT1：危险回避",
    "T1：危险回避，不推荐抢先",
    "推荐：危险回避、抢先（不要）"
  ]) {
    const r = recognizer.recognizeFactorText(guide, index);
    assert.deepEqual(guideItems(r), [["危险回避", 1]], guide);
    assert.ok(r.warnings.some(w => w.code === "excluded-section"), guide);
    assert.equal(r.canApply, true);
  }
  assert.equal(recognizer.recognizeFactorText("不推荐：位置感、打基础", index).canApply, false);
  assert.equal(recognizer.recognizeFactorText("必备：位置感、未知词", index).canApply, false);
  assert.deepEqual(recognizer.recognizeFactorText("并非必须学会速度", index).resolved, []);
});

test("strongest explicit tier and largest explicit stars survive duplicate labels, even across lines", () => {
  const guide = "可选：速度6星\n推荐：速度3本体2\n必备：速度\nT3：速度";
  const r = recognizer.recognizeFactorText(guide, index);
  assert.equal(r.canApply, true);
  assert.deepEqual(guideItems(r), [["速度", 4]]);
  const item = r.resolved[0];
  assert.equal(item.minStars, 6);
  assert.equal(item.minSelfStars, 2);
  assert.equal(item.occurrences.length, 4);
  assert.deepEqual(item.occurrences.map(o => o.explicitTier), [3, 1, 4, 3]);
  assert.equal(r.warnings.filter(w => w.code === "duplicate-factor").length, 1);
});

test("explicit Chinese star counts, traditional self labels and next-line self counts stay attached", () => {
  for (const guide of [
    "速度家系6★(本体2★)，英里至少3星",
    "速度六星 本體兩星，英里三星",
    "速度六★（本体二★），英里3星以上",
    "速度六星\n（本體：兩星）\n英里三星",
    "速度6星\n本体：2星以上\n英里3",
    "速度６★本體２星＋英里３★",
    "蓝因子：速度 ６★\r\n本体 ２★\r\n红因子：英里 3★"
  ]) {
    const r = recognizer.recognizeFactorText(guide, index);
    assert.equal(r.canApply, true, guide);
    assert.deepEqual(r.resolved.map(i => [i.factor.name,i.minStars,i.minSelfStars]), [["速度",6,2],["英里",3,null]], guide);
  }
  const invalid = recognizer.recognizeFactorText("必备：速度十星 本體四星", index);
  assert.equal(invalid.canApply, false);
  assert.deepEqual(invalid.errors.map(e => e.value), [10, 4]);
  assert.equal(recognizer.recognizeFactorText("毅力本體零星", index).resolved[0].minSelfStars, 0);
  assert.equal(recognizer.recognizeFactorText("速度，心头一击，777", index).resolved.length, 3);
});

test("decimal punctuation is never discarded to manufacture a valid star count", () => {
  const result = recognizer.recognizeFactorText("速度０．５星\n本体0.2星", index);
  assert.equal(result.canApply, false);
  assert.deepEqual(result.errors.map(e => e.value), [0.5, 0.2]);
});

test("invalid signed star counts cannot become valid positive requirements", () => {
  for (const text of ["速度 -1星", "必备：速度６星本體－１", "速度家系−二星", "T2：位置感\n速度6星\n本体-1"]) {
    const r = recognizer.recognizeFactorText(text, index);
    assert.equal(r.canApply, false, text);
    assert.ok(r.errors.some(e => e.value < 0), text);
  }
});

test("unavailable skill markers remain visible errors even in multiline guides", () => {
  for (const text of ["点燃青春·智◎\n位置感", "顺时针◎\n位置感", "推荐：点燃青春智＋\n打基础"]) {
    const r = recognizer.recognizeFactorText(text, index);
    assert.equal(r.canApply, false, text);
    assert.ok(r.unknown.some(u => /[◎+]/.test(u.normalized)), text);
    assert.ok(!r.resolved.some(item => item.factor.name === "点燃青春·智"), text);
  }
  const extended = recognizer.buildCatalogIndex([...catalog, factor(4, 953, "点燃青春·智+")]);
  const compact = recognizer.recognizeFactorText("速度6+英里9+点燃青春智+位置感", extended);
  assert.equal(compact.canApply, true);
  assert.deepEqual(compact.resolved.map(i => [i.factor.name, i.minStars]), [
    ["速度",6],["英里",9],["点燃青春·智+",null],["位置感",null]
  ]);
  const result = recognizer.recognizeFactorText("速度6星 + 英里9星 + 点燃青春智+", extended);
  assert.equal(result.canApply, true);
  assert.deepEqual(result.resolved.map(i => [i.factor.name, i.minStars]), [["速度",6], ["英里",9], ["点燃青春·智+",null]]);
});

test("list OCR repairs only distinct bounded names and preserves catalog punctuation", () => {
  const text = "危险回盗、位置感、打基础、沙浴。";
  const r = recognizer.recognizeFactorText(text, index);
  assert.equal(r.canApply, true);
  assert.deepEqual(r.resolved.map(i => i.factor.name), ["危险回避", "位置感", "打基础", "沙浴○"]);
  assert.equal(r.resolved[0].matchKind, "fuzzy");
  assert.equal(r.resolved[0].sourceText, "危险回盗");
  assert.equal(recognizer.recognizeFactorText("速度、猛中、领跑", index).canApply, false);
  assert.equal(recognizer.recognizeFactorText("速度、顺时针◎、领跑", index).canApply, false);
  const intact = recognizer.recognizeFactorText("必备：向着，更远的地方……、马力全开！、心头一击", index);
  assert.deepEqual(intact.resolved.map(i => i.factor.name), ["向着，更远的地方……", "马力全开！", "心头一击♪啾"]);
});

test("list numbers are never inferred as stars, including multiple items on the same line", () => {
  for (const text of [
    "1. 位置感 2. 打基础 3. 危险回避",
    "①位置感②打基础③危险回避",
    "T1：1、位置感 2、打基础 3、危险回避",
    "（1）位置感 （2）打基础 （3）危险回避"
  ]) {
    const result = recognizer.recognizeFactorText(text, index);
    assert.equal(result.canApply, true, text);
    assert.deepEqual(result.resolved.map(item => [item.factor.name, item.minStars]), [
      ["位置感",null], ["打基础",null], ["危险回避",null]
    ], text);
  }
  const stars = recognizer.recognizeFactorText("必备：速度 3、英里 6、777", index);
  assert.deepEqual(stars.resolved.map(i => [i.factor.name, i.minStars]), [["速度",3],["英里",6],["777",null]]);
});

test("style headers and explanatory text cannot add factors to a labelled section", () => {
  const result = recognizer.recognizeFactorText(
    "领跑推荐：位置感、打基础、危险回避\n领跑选学：抢先、顺时针○", index);
  assert.deepEqual(guideItems(result), [["位置感",1],["打基础",1],["危险回避",1],["抢先",3],["顺时针○",3]]);
  const comment = recognizer.recognizeFactorText("必备：英里\n说明：要提高速度9，位置感不错\n抢先", index);
  assert.deepEqual(guideItems(comment), [["英里",4], ["抢先",null]]);
  const negative = recognizer.recognizeFactorText("不需要：打基础\n不要带：位置感\n建议：危险回避", index);
  assert.deepEqual(guideItems(negative), [["危险回避",1]]);
});

test("catalog spellings starting like a heading are ordinary names", () => {
  const names = ["不要丢下我", "必須貫徹高貴的使命", "不要对我指手画脚！！", "不要命令我！！"];
  const local = recognizer.buildCatalogIndex(names.map((name, i) => factor(3, 80+i, name)));
  for (const name of names) {
    const result = recognizer.recognizeFactorText(name, local);
    assert.deepEqual(guideItems(result), [[name,null]]);
    assert.equal(result.canApply, true);
  }
  const result = recognizer.recognizeFactorText("可选：" + names.join("、"), local);
  assert.deepEqual(guideItems(result), names.map(name => [name,3]));
});

test("unrecognised required factors and invalid self stars block even across multiple lines", () => {
  const missing = recognizer.recognizeFactorText("必备：位置感、未知词\n可选：抢先", index);
  assert.equal(missing.canApply, false);
  assert.deepEqual(missing.unknown.map(x => x.text), ["未知词"]);
  const invalid = recognizer.recognizeFactorText("T1：英里\n速度6★\n本體4星", index);
  assert.equal(invalid.canApply, false);
  assert.deepEqual(invalid.errors.map(e => e.code), ["self-stars-out-of-range"]);
});

test("OCR can correct a separate list item before a star constraint but never break ties", () => {
  const corrected = recognizer.recognizeFactorText("推荐：危险回盗3本体2、位置感", index);
  assert.equal(corrected.canApply, true);
  assert.deepEqual(corrected.resolved.map(i => [i.factor.name,i.minStars,i.minSelfStars]), [
    ["危险回避",3,2],["位置感",null,null]
  ]);
  const tied = recognizer.buildCatalogIndex([...catalog,factor(4,952,"危险回旋")]);
  assert.equal(recognizer.recognizeFactorText("危险回盗、打基础", tied).canApply, false);
  assert.equal(recognizer.recognizeFactorText("顺时针◎、位置感", index).canApply, false);
});

test("spaced section titles and soft spaces do not create red requirements or split catalog names", () => {
  const text = "通 用 绿 技 能：沙浴　顺时针\n领 跑 技 能：打基础 领跑弯道 领跑直线 危险回盗";
  const result = recognizer.recognizeFactorText(text, index);
  assert.equal(result.canApply, true);
  assert.equal(result.styles, undefined);
  assert.deepEqual(result.resolved.map(x => x.factor.name), [
    "沙浴○","顺时针○","打基础","领跑弯道○","领跑直线○","危险回避"
  ]);
  for (const item of result.resolved) assert.equal(text.slice(item.span.start, item.span.end), item.sourceText);
  const named = recognizer.buildCatalogIndex([...catalog, factor(4, 990, "Dream on!")]);
  const full = recognizer.recognizeFactorText("Dream on! 打基础 顺时针", named);
  assert.deepEqual(guideItems(full), [["Dream on!",null],["打基础",null],["顺时针○",null]]);
  assert.equal(recognizer.recognizeFactorText("红因子：领跑\n领跑者", index).resolved[0].factor.name, "领跑");
});

test("separate style recommendations keep tiers and never merge incompatible sections by default", () => {
  const text = "领跑必备：位置感\n跟前推荐：打基础\n居中可选：危险回避\n后追不推荐：抢先";
  const pending = recognizer.recognizeFactorText(text, index);
  assert.equal(pending.canApply, false);
  assert.deepEqual(pending.styles, ["领跑","跟前","居中"]);
  assert.equal(pending.hasCommon, false);
  assert.deepEqual(pending.resolved, []);
  for (const [style,name,tier] of [["领跑","位置感",4],["跟前","打基础",1],["居中","危险回避",3]]) {
    const selected = recognizer.recognizeFactorText(text, index, {style});
    assert.deepEqual(guideItems(selected), [[name,tier]]);
    assert.equal(selected.canApply, true);
    const [item] = selected.resolved;
    assert.equal(text.slice(item.span.start, item.span.end), name);
  }
  assert.deepEqual(recognizer.recognizeFactorText(text, index, {style:"后追"}).resolved, []);
});

test("one style choice expands only that style's headings and shared skill suffixes", () => {
  const text = "通用技能：英里直线○\r\n领跑/跟前弯道○\r\n【领跑技能】\r\n优先：打基础\r\n前列技能：位置感";
  const plain = recognizer.recognizeFactorText(text, index);
  assert.equal(plain.hasCommon, true);
  assert.equal(plain.canApply, true);
  assert.deepEqual(plain.styles, ["领跑","跟前"]);
  assert.deepEqual(guideItems(plain), [["英里直线○",null]]);
  for (const [style,extra] of [["领跑",["打基础",1]],["跟前",["位置感",null]]]) {
    const choice = recognizer.recognizeFactorText(text, index, {style});
    assert.equal(choice.canApply, true);
    assert.deepEqual(guideItems(choice), [["英里直线○",null],[style+"弯道○",null],extra]);
    const item = choice.resolved[1];
    assert.equal(item.sourceText, "领跑/跟前弯道○");
    for (const record of choice.resolved) assert.equal(text.slice(record.span.start, record.span.end), record.sourceText);
  }
  const reds = recognizer.recognizeFactorText("红因子：领跑/英里", index);
  assert.deepEqual(guideItems(reds), [["领跑",null],["英里",null]]);
});

test("role and translation notes leave the real star and priority annotations intact", () => {
  const text = "打基础（领跑)（日服叫地固），以及危险回避（前列）（必备）、速度6（本体2）";
  const r = recognizer.recognizeFactorText(text, index);
  assert.equal(r.canApply, true);
  assert.deepEqual(guideItems(r), [["打基础",null],["危险回避",4],["速度",null]]);
  assert.equal(r.resolved.at(-1).minSelfStars, 2);
  assert.equal(r.resolved[1].sourceText, "危险回避");
});

test("compact plus and contextual translations never override the literal catalog", () => {
  const result = recognizer.recognizeFactorText("打好基礎+先峰+位置感", index);
  assert.equal(result.canApply, true);
  assert.deepEqual(guideItems(result), [["打基础",null],["抢先",null],["位置感",null]]);
  assert.equal(result.resolved[1].matchKind, "traditional-fuzzy");
  assert.equal(result.resolved[1].sourceText, "先峰");
  assert.equal(recognizer.recognizeFactorText("先峰", index).canApply, false);
  const local = recognizer.buildCatalogIndex([
    ...catalog, factor(4,1001,"迫影"), factor(4,1002,"迫近的暗影"), factor(4,1003,"一鼓作气")
  ]);
  assert.deepEqual(guideItems(recognizer.recognizeFactorText("直線一氣／迫影",local)),
    [["一鼓作气",null],["迫影",null]]);
  assert.equal(recognizer.recognizeFactorText("迫影",index).canApply, false);
  assert.equal(recognizer.recognizeFactorText("打基础+",index).canApply, false);
  assert.equal(recognizer.recognizeFactorText("打基础+未知词",index).canApply, false);
});

test("explicit leading stars retain original spans, never override suffixes or accept a bare multiplier", () => {
  for (const text of ["蓝因子：3★速度、六星力量", "三星速度 ６星力量", "3星速度+6星力量", "速度 3★ 力量 6★"]) {
    const result = recognizer.recognizeFactorText(text, index);
    assert.equal(result.canApply, true, text);
    assert.deepEqual(result.resolved.map(x => [x.factor.name,x.minStars]), [["速度",3],["力量",6]]);
    for (const x of result.resolved) assert.equal(text.slice(x.span.start,x.span.end), x.sourceText);
  }
  const first = recognizer.recognizeFactorText("必备：３★速度、三星力量（本體兩星）", index);
  assert.equal(first.resolved[0].sourceText, "３★速度");
  assert.equal(first.resolved[1].minSelfStars, 2);
  assert.equal(first.resolved[1].explicitTier, 4);
  for (const text of ["蓝因子：3.5星速度", "－三星速度", "0星速度", "10星力量", "2速3智", "3★速度6星"]) {
    assert.equal(recognizer.recognizeFactorText(text,index).canApply,false,text);
  }
});

test("alternatives are not simultaneous requirements or a partial multi-line import", () => {
  for (const text of ["必需：速度或力量", "6速3耐*2或者9速+9耐", "英里\n蓝因子：三星力量或速度", "速度、力量（二选一）"]) {
    const r = recognizer.recognizeFactorText(text, index);
    assert.equal(r.canApply, false, text);
    assert.ok(r.errors.some(e => e.code === "factor-choice"));
    assert.ok(!r.resolved.some(i => i.factor.type === 1));
  }
  const local = recognizer.buildCatalogIndex([...catalog, factor(4,980,"是或否")]);
  assert.deepEqual(guideItems(recognizer.recognizeFactorText("必备：是或否、打基础",local)), [["是或否",4],["打基础",4]]);
});

test("rank lists, training stats, and contextual notes do not nominate red factors or mandatory skills", () => {
  const guide = "T1：甲(跟前)乙(后追)\n领跑/前列：1200持久力+3%回复\n顺时针（智卡不产出）\n迴避危險（走位套刚需）\n标红的是必带的";
  const r = recognizer.recognizeFactorText(guide,index);
  assert.equal(r.canApply, true);
  assert.deepEqual(guideItems(r),[["顺时针○",null],["危险回避",null]]);
  assert.ok(r.warnings.some(w => w.message.includes("纯文本")));
  const role = recognizer.recognizeFactorText("T1：打基础(领跑)位置感(跟前)",index);
  assert.deepEqual(guideItems(role), [["打基础",1],["位置感",1]]);
  const alone = recognizer.recognizeFactorText("T1：甲(跟前)乙(后追)",index);
  assert.equal(alone.canApply, false);
  assert.deepEqual(alone.resolved,[]);
});

test("local mandatory cues do not raise the rest of a paragraph, including across input modes", () => {
  const prose = "白因子里，必须带危险回避，推荐玩家将URA剧本因子留给种马。";
  for (const prefix of ["", "顺时针○\n"]) {
    const r = recognizer.recognizeFactorText(prefix+prose,index);
    assert.equal(r.canApply, true);
    assert.deepEqual(guideItems(r).slice(-2), [["危险回避",4],["URA剧本",null]]);
    assert.equal(byName(r,"危险回避").occurrences[0].explicitTier,4);
  }
  const conditional = recognizer.recognizeFactorText("育成领跑的种马要注意，必须带危险回避。\n打基础",index);
  assert.deepEqual(guideItems(conditional), [["打基础",null]]);
  const negative = recognizer.recognizeFactorText("种马因子里，我不推荐选择危险回避。\n尾流",index);
  assert.deepEqual(guideItems(negative), [["尾流",null]]);
  assert.equal(recognizer.recognizeFactorText("种马因子必须带某个未知名，推荐URA剧本因子。",index).canApply,false);
});

test("one shared prefix expands both skills, several shared suffixes select a single style", () => {
  const both = recognizer.recognizeFactorText("备选：領頭直線／彎道、位置感",index);
  assert.equal(both.canApply,true);
  assert.deepEqual(guideItems(both),[["领跑直线○",3],["领跑弯道○",3],["位置感",3]]);
  assert.deepEqual(both.resolved.map(i=>i.sourceText),["領頭直線","彎道","位置感"]);
  const mixed = "领跑/跟前弯道○、英里直线/弯道、领跑/跟前直线○";
  const r = recognizer.recognizeFactorText(mixed,index,{style:"跟前"});
  assert.equal(r.canApply,true);
  assert.deepEqual(r.resolved.map(i=>i.factor.name),["跟前弯道○","英里直线○","英里弯道○","跟前直线○"]);
  const wrong = recognizer.recognizeFactorText("领跑/跟前弯道◎\n位置感",index,{style:"领跑"});
  assert.equal(wrong.canApply,false);
  assert.deepEqual(guideItems(wrong),[["位置感",null]]);
  assert.deepEqual(wrong.unknown.map(x => x.text), ["领跑弯道◎"]);
  const local = recognizer.buildCatalogIndex([...catalog, factor(4,1008,"后追诀窍○")]);
  const generic = "通用有效绿：顺时针、跑法訣竅\n备选绿：沙浴";
  assert.deepEqual(guideItems(recognizer.recognizeFactorText(generic,local)), [["顺时针○",null],["沙浴○",3]]);
  const chase = recognizer.recognizeFactorText(generic,local,{style:"后追"});
  assert.deepEqual(guideItems(chase), [["顺时针○",null],["后追诀窍○",null],["沙浴○",3]]);
});

test("written circle ranks use live skills and never change an explicit missing symbol", () => {
  const text = "顺时针单圈，英里弯道双圈";
  const base = recognizer.recognizeFactorText(text,index);
  assert.equal(base.canApply,true);
  assert.deepEqual(guideItems(base), [["顺时针○",null],["英里弯道○",null]]);
  const enhanced = recognizer.buildCatalogIndex([...catalog, factor(4,1011,"英里弯道◎")]);
  assert.equal(recognizer.recognizeFactorText(text,enhanced).resolved[1].factor.name,"英里弯道◎");
  assert.equal(recognizer.recognizeFactorText("英里弯道◎",index).canApply,false);
  assert.equal(recognizer.recognizeFactorText("顺时针+",index).canApply,false);
});

test("a missing enhanced skill does not turn its modifier into a list separator", () => {
  for (const text of ["点燃青春速+位置感","点燃速＋位置感","比赛的真谛耐+打基础","青春點火．速度＋位置感"]) {
    const r = recognizer.recognizeFactorText(text,index);
    assert.equal(r.canApply,false,text);
    assert.ok(r.unknown.some(u=>u.normalized.includes("+")),text);
  }
  const enhanced = recognizer.buildCatalogIndex([...catalog,factor(4,1012,"点燃青春·智+")]);
  assert.deepEqual(guideItems(recognizer.recognizeFactorText("点燃智+位置感",enhanced)),[["点燃青春·智+",null],["位置感",null]]);
  assert.equal(recognizer.recognizeFactorText("点燃速 + 位置感",index).canApply,true);
});

test("a white factor subheading does not turn a style section into a common list", () => {
  const text = "领跑技能：\n白因子：打基础\n跟前技能：\n白因子：位置感";
  assert.equal(recognizer.recognizeFactorText(text,index).canApply, false);
  const picked = recognizer.recognizeFactorText(text,index,{style:"跟前"});
  assert.deepEqual(guideItems(picked),[["位置感",null]]);
});

test("inline style headings behave like line breaks without treating comments as sections", () => {
  for (const text of [
    "通用技能：尾流；领跑技能：打基础；跟前技能：位置感",
    "【通用】尾流【领跑】打基础【跟前】位置感",
    "尾流 ［领跑技能］打基础 ［前列技能］位置感",
    "通用技能：尾流，领 跑 技 能：打基础，跟 前 技 能：位置感"
  ]) {
    const plain = recognizer.recognizeFactorText(text,index);
    assert.equal(plain.canApply,true,text);
    assert.deepEqual(plain.styles,["领跑","跟前"]);
    assert.deepEqual(guideItems(plain),[["尾流",null]]);
    const picked = recognizer.recognizeFactorText(text,index,{style:"跟前"});
    assert.deepEqual(guideItems(picked),[["尾流",null],["位置感",null]]);
    assert.equal(picked.resolved[1].span.start,text.indexOf("位置感"));
  }
  const comment = recognizer.recognizeFactorText("位置感\n说明：举例【领跑】打基础【跟前】危险回避",index);
  assert.deepEqual(guideItems(comment),[["位置感",null]]);
});

test("auto priority tiers only activate for at least twenty recognized skills", () => {
  const skills = Array.from({ length: 30 }, (_, index) => ({
    factor: factor(4, 1000 + index, `技能${index + 1}`)
  }));
  const shortList = recognizer.planSequentialSkillTiers(skills.slice(0, 19));
  const longList = recognizer.planSequentialSkillTiers([
    { factor: factor(1, 1, "速度") },
    ...skills,
    { factor: factor(6, 1, "URA剧本") }
  ]);

  assert.deepEqual(shortList, Array(19).fill(null));
  assert.equal(longList[0], null);
  assert.deepEqual(longList.slice(1, 11), Array(10).fill(1));
  assert.deepEqual(longList.slice(11, 21), Array(10).fill(2));
  assert.deepEqual(longList.slice(21, 31), Array(10).fill(3));
  assert.equal(longList[31], null);
});

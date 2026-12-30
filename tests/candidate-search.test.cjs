const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const ranking = require("../ranking.js");
const { buildSearchPayload } = require("../page-bridge.js");
const { createSearchRequestGuard } = require("../request-guard.js");

const speed = { type: 1, num: 1, tier: 4, minStars: 6, minSelfStars: 2 };
const mud = { type: 2, num: 34, tier: 4, minStars: 1 };
const mile = { type: 2, num: 31, tier: 1, minStars: 3 };
const skill = { type: 4, num: 201, tier: 2, minStars: 1 };
const goals = [speed, mud, mile, skill];
function card(id, ...factors) {
  return { role_id: id, hero_card: { factors: factors.map(f => ({
    type: f.type, num: f.num, total_rarity: f.minStars, rarity: f.minSelfStars ?? 0
  })) } };
}

test("a sparse required pair gets one slot from the most redundant ordinary query, without skipping pages", async () => {
  for (const depth of [2, 3, 4, 5]) {
    const prefs = { desiredFactors: goals, depth };
    const pool = new Map();
    const log = [];
    const pages = new Map();
    await ranking.discoverCandidates(prefs, pool, async (plan, page, step, budget) => {
      assert.equal(step, log.length + 1);
      assert.equal(budget, 6 * depth);
      log.push([plan.id, page]);
      assert.equal(page, (pages.get(plan.id) ?? 0) + 1);
      pages.set(plan.id, page);
      if (plan.id === "focus") {
        assert.deepEqual(plan.filters, ranking.buildFactorFilters([speed, mud], "discovery"));
        return { records: [card("winner", speed, mud)], hasNext: true };
      }
      const id = plan.factor?.num === mile.num ? "baseline" : plan.id;
      return { records: [card(id, mud)], hasNext: true };
    });
    assert.ok(log.slice(0, 6).every(([, page]) => page === 1));
    assert.equal(log.length, depth * 6);
    assert.equal(pages.get("factor-2:31"), depth - 1);
    assert.equal(pages.get("factor-4:201"), depth);
    assert.equal(pages.get("focus"), 1);
    assert.equal(ranking.rankCandidates([...pool.values()], prefs)[0].candidate.role_id, "winner");
  }
});

test("count distinct IDs passing both thresholds before deciding to supplement", async () => {
  for (const n of [19, 20]) {
    const cards = Array.from({ length: n }, (_, id) => card(id, speed, mud));
    const plans = [];
    await ranking.discoverCandidates({ desiredFactors: goals, depth: 2 }, new Map(), async (plan, page) => {
      plans.push(plan.id);
      // The page filter accepts self 2, but the family still needs 6.
      const incomplete = card(100, { ...speed, minStars: 5 }, mud);
      return { records: page === 1 ? cards : [incomplete], hasNext: true };
    });
    assert.equal(plans.includes("focus"), n < 20);
  }
});

// All ordinary first pages have equal exclusivity, so the last skill lends
// its continuation. Simulate an exhausted default pool to free one slot.
async function probeScenario({ depth = 2, baselineEnd = 1, keyEnd = Infinity,
  skillEnd = Infinity, probe = [], probeTime = 2 } = {}) {
  const pool = new Map(), log = [];
  const outcome = await ranking.discoverCandidates({ desiredFactors: goals, depth }, pool,
    async (plan, page, step, budget) => {
      assert.ok(step <= budget);
      assert.equal(step, log.length + 1);
      assert.equal(page, 1 + log.filter(id => id === plan.id).length);
      log.push(plan.id);
      if (plan.id === "focus") return { records: probe, hasNext: false, fetchedAt: probeTime };
      const end = plan.id === "baseline" ? baselineEnd : plan.factor?.num === speed.num ? keyEnd
        : plan.factor?.num === skill.num ? skillEnd : Infinity;
      assert.ok(page <= end);
      const records = plan.id === "baseline" ? [card(1, speed, mud), card(2, mud)]
        : [card(plan.id + "/" + page, plan.factor || mud)];
      return { records, hasNext: page < end, fetchedAt: 1 };
    });
  return { ...outcome, pool, log, skillPages: log.filter(x => x === "factor-4:201").length };
}

test("an exhausted constituent skips the intersection and keeps the original continuation", async () => {
  for (const keyEnd of [1, 2]) {
    const result = await probeScenario({ keyEnd });
    assert.equal(result.focusAdded, null);
    assert.ok(!result.log.includes("focus"));
    assert.equal(result.skillPages, 2);
  }
});

test("empty, duplicate and below-threshold probes use one idle slot to recover the displaced page", async () => {
  const same = card("1", speed, mud);
  const short = card(3, { ...speed, minStars: 5 }, mud);
  for (const probe of [[], [same, same], [same, short]]) {
    const result = await probeScenario({ probe });
    assert.equal(result.focusAdded, 0);
    assert.equal(result.restored, true);
    assert.deepEqual(result.log.slice(-2), ["focus", "factor-4:201"]);
    assert.equal(result.log.length, 12);
    assert.ok(result.pool.has("factor-4:201/2"));
    if (probe.includes(short)) assert.ok(result.pool.has("3"));
  }
});

test("count distinct newly qualified IDs after merging, ignoring stale upgrades", async () => {
  const upgrade = card(2, speed, mud);
  const stale = await probeScenario({ probe: [upgrade], probeTime: 0 });
  assert.equal(stale.focusAdded, 0);
  assert.equal(stale.restored, true);
  const fresh = await probeScenario({ probe: [upgrade, upgrade, card(1, speed, mud)] });
  assert.equal(fresh.focusAdded, 1);
  assert.equal(fresh.restored, false);
  assert.equal(fresh.skillPages, 1);
  assert.equal(fresh.log.length, 11);
});

test("no borrowing future slots, no page gaps, at most one restoration even in deep searches", async () => {
  for (const depth of [2, 3, 4, 5]) {
    const full = await probeScenario({ depth, baselineEnd: Infinity });
    assert.equal(full.log.length, depth * 6);
    assert.equal(full.restored, false);
    assert.equal(full.skillPages, depth - 1);
    const later = await probeScenario({ depth, baselineEnd: 2 });
    assert.deepEqual(later.log.slice(0, 12), full.log.slice(0, 12));
    assert.equal(later.restored, depth >= 3);
    assert.equal(later.skillPages, depth >= 3 ? depth : 1);
    assert.equal(later.log.filter(id => id === "focus").length, 1);
    const ended = await probeScenario({ depth, baselineEnd: 2, skillEnd: 2 });
    assert.equal(ended.restored, false);
    assert.ok(ended.skillPages <= 2);
  }
});

test("preserve the original continuation when a full combination page mostly misses the core filters", async () => {
  const pages = [];
  await ranking.discoverCandidates({ desiredFactors: goals, depth: 2 }, new Map(), async (plan, page) => {
    pages.push([plan.id, page]);
    return { records: Array.from({ length: 20 }, (_, i) => card(i, mud)), hasNext: true };
  });
  assert.equal(pages.length, 12);
  assert.equal(pages.filter(([, page]) => page === 2).length, 6);
  assert.ok(!pages.some(([id]) => id === "focus"));
});

test("no repeat combination, no truncated required set, no request after the last page", async () => {
  const greens = Array.from({ length: 4 }, (_, num) => ({ type: 3, num, tier: 4 }));
  for (const desiredFactors of [[speed], [speed, mud], [...greens, skill], goals]) {
    const seen = new Set();
    await ranking.discoverCandidates({ desiredFactors, depth: 5 }, new Map(), async (plan, page) => {
      const key = JSON.stringify([plan.filters, page]);
      assert.ok(!seen.has(key));
      seen.add(key);
      assert.notEqual(plan.id, "focus");
      const green = plan.filters.find(g => g.type === 3);
      if (green) assert.ok(green.values.length <= 3);
      return { records: [], hasNext: desiredFactors !== goals && page < 2 };
    });
    assert.equal(seen.size, ranking.planQueries({ desiredFactors }).length * (desiredFactors === goals ? 1 : 2));
  }
});

test("ordinary searches use the first two priorities, preserving selection order on exact ties", async () => {
  const desiredFactors = Array.from({ length: 16 }, (_, i) => ({ type: 4, num: 100 - i, name: String(100 - i), tier: 1 }));
  const singles = ranking.planQueries({ desiredFactors }).filter(p => p.factor);
  assert.deepEqual(singles.map(p => p.factor.num), desiredFactors.slice(0, 12).map(f => f.num));
  const focus = [];
  await ranking.discoverCandidates({ desiredFactors, depth: 2 }, new Map(), async plan => {
    if (plan.id === "focus") focus.push(...plan.filters[0].values.map(v => v.num));
    return { records: [], hasNext: true };
  });
  assert.deepEqual(focus, [100, 99]);
});

test("fresh records take precedence over cached copies of the same role in either order", async () => {
  for (const cachedFirst of [true, false]) {
    const pool = new Map();
    await ranking.discoverCandidates({ desiredFactors: [speed], depth: 2 }, pool, async plan => {
      const cached = (plan.id === "baseline") === cachedFirst;
      return { records: [card(cached ? "15" : 15, cached ? mud : speed)], cached, hasNext: false };
    });
    assert.deepEqual([...pool.values()], [card(15, speed)]);
  }
});

test("cache-only reruns keep the most recently fetched entry, not the last page visited", async () => {
  const pool = new Map();
  await ranking.discoverCandidates({ desiredFactors: [speed], depth: 2 }, pool, async plan => {
    const newest = plan.id === "baseline";
    return { records: [card(15, newest ? speed : mud)], cached: true, fetchedAt: newest ? 25 : 10, hasNext: false };
  });
  assert.deepEqual([...pool.values()], [card(15, speed)]);
});

const longGuide = [speed, mud, ...Array.from({ length: 32 }, (_, i) =>
  ({ type: 4, num: 100 + i, tier: 1, minStars: 1 }))];

async function qualityRun(desiredFactors, depth, reply, highQuality = true) {
  const log = [];
  const pool = new Map();
  const pages = new Map();
  const prefs = { desiredFactors, depth, highQuality };
  const outcome = await ranking.discoverCandidates(prefs, pool, async (plan, page, step, budget) => {
    const key = JSON.stringify(plan.filters);
    assert.equal(page, (pages.get(key) || 0) + 1);
    assert.ok(page <= depth && step <= budget);
    assert.equal(step, log.length + 1);
    pages.set(key, page);
    log.push([plan.id, page]);
    return { records: [], hasNext: true, ...reply(plan, page) };
  });
  return { ...outcome, log, pool };
}

function ordinaryFixture(plan, page) {
  const rows = (...factors) => Array.from({ length: 20 }, (_, i) => card(plan.id + "/" + page + "/" + i, ...factors));
  if (plan.id === "baseline") return { records: rows(speed, mud).slice(0, 12), hasNext: false };
  if (plan.id === "combined") return { records: [], hasNext: false };
  if (plan.factor) return { records: rows(plan.factor) };
  return { records: rows(...plan.factors) };
}

test("ordinary search trades two weak continuations for priority combinations at unchanged cost", async () => {
  const guide = longGuide.slice(0, 8);
  const combinations = [];
  const result = await qualityRun(guide, 2, (plan, page) => {
    if (plan.id.startsWith("intermediate")) combinations.push(plan.factors.map(f => f.num));
    return ordinaryFixture(plan, page);
  }, false);
  assert.deepEqual(combinations, [[1, 34, 100], [1, 34, 101]]);
  assert.equal(result.combinedPages, 2);
  assert.equal(result.log.length, 18);
  assert.ok(result.log.slice(0, 10).every(([, page]) => page === 1));
  assert.deepEqual(result.log.filter(([, page]) => page === 2).map(([id]) => id),
    ["factor-1:1", "factor-2:34", "factor-4:100", "factor-4:101", "factor-4:102"]);
  assert.equal(result.focusAdded, 20);
});

function abundantFixture(plan, page) {
  const result = ordinaryFixture(plan, page);
  if (plan.id === "baseline") {
    result.records = Array.from({ length: 20 }, (_, i) => card("base" + i, speed, mud));
  }
  if (plan.id === "intermediate-1") {
    result.records[0] = card("overlap/" + page, ...longGuide.slice(0, 4));
  }
  return result;
}

test("a full open branch with overlap can narrow, without increasing ordinary requests", async () => {
  for (const variant of ["open", "ended", "duplicate", "no overlap", "below self", "sparse", "loose same type"]) {
    const combinations = [];
    const result = await qualityRun(longGuide.slice(0, 8), 2, (plan, page) => {
      const data = abundantFixture(plan, page);
      if (plan.id === "baseline" && variant === "sparse") data.records.pop();
      if (plan.id === "combined" && variant === "loose same type") {
        data.records = Array.from({ length: 20 }, (_, i) => card("base" + i, speed, mud, longGuide[2]));
      }
      if (plan.id === "intermediate-1") {
        if (variant === "ended") data.hasNext = false;
        if (variant === "duplicate") data.records[1] = data.records[2];
        if (variant === "no overlap") data.records[0] = card("solo", ...plan.factors);
        if (variant === "below self") data.records[0] = card("weak", { ...speed, minSelfStars: 1 }, ...longGuide.slice(1, 4));
      }
      if (plan.id.startsWith("intermediate")) combinations.push(plan.factors.map(f => f.num));
      return data;
    }, false);
    assert.equal(result.log.length, 18, variant);
    assert.deepEqual(combinations, [[1, 34, 100], variant === "open" ? [1, 34, 100, 101] : [1, 34, 101]], variant);
  }
});

test("when another red factor dilutes a required one, try a skill and keep a single continuation", async () => {
  const guide = [speed, mud, mile, ...longGuide.slice(2, 7)];
  for (const matches of [9, 10]) {
    const combos = [];
    const run = await qualityRun(guide, 2, (plan, page) => {
      const data = abundantFixture(plan, page);
      if (plan.id === "combined") data.records = Array.from({ length: 20 }, (_, i) =>
        card("base" + i, speed, mud, ...(i < matches ? [mile] : [])));
      if (plan.id.startsWith("intermediate")) combos.push(plan.factors.map(f => f.num));
      return data;
    }, false);
    assert.equal(run.log.length, 18);
    assert.deepEqual(combos, matches < 10 ? [[1, 34, 100]] : [[1, 34, 31], [1, 34, 100]]);
    assert.equal(run.log.filter(([id, n]) => id.startsWith("factor-") && n === 2).length, matches < 10 ? 7 : 6);
  }
});

test("quality can complete the sibling after a narrow intersection ends, retaining shallower pages", async () => {
  let prior = new Set();
  for (const depth of [2, 3, 5, 10]) {
    const seen = new Set();
    const reply = (plan, page) => {
      const data = abundantFixture(plan, page);
      if (plan.id === "intermediate-2") data.hasNext = false;
      const key = JSON.stringify([plan.filters, page]);
      assert.ok(!seen.has(key));
      seen.add(key);
      return data;
    };
    const guide = longGuide.slice(0, 8);
    const ordinary = await qualityRun(guide, depth, abundantFixture, false);
    const full = await qualityRun(guide, depth, reply);
    assert.deepEqual(full.log.slice(0, ordinary.log.length), ordinary.log);
    assert.ok(full.extraPages <= ranking.qualityPageLimit(depth));
    assert.ok(seen.has(JSON.stringify([ranking.buildFactorFilters([speed, mud, longGuide[3]], "discovery"), 1])));
    for (const key of prior) assert.ok(seen.has(key));
    prior = seen;
  }
});

test("a unique leader and a productive single keep their continuation", async () => {
  const result = await qualityRun(longGuide.slice(0, 10), 2, (plan, page) => {
    const data = ordinaryFixture(plan, page);
    if (plan.factor?.num === 107) data.records[0] = card("winner", ...longGuide);
    if (plan.factor?.num === 106) {
      for (let i = 0; i < 5; i++) data.records[i] = card("hit" + i, speed, mud);
    }
    return data;
  }, false);
  for (const id of ["factor-4:107", "factor-4:106"]) assert.ok(result.log.some(([p, n]) => p === id && n === 2));
  assert.equal(result.combinedPages, 2);
});

test("ordinary trades revert to single pages when the probe is exhausted, redundant or too broad", async () => {
  for (const mode of ["ended", "repeat", "loose"]) {
    const result = await qualityRun(longGuide.slice(0, 8), 2, (plan, page) => {
      const data = ordinaryFixture(plan, page);
      if (plan.id === "focus" && mode === "ended") data.hasNext = false;
      if (plan.id === "focus" && mode === "repeat") data.records = [card("baseline/1/0", speed, mud)];
      if (plan.id === "intermediate-1" && mode === "loose") data.records = data.records.map(c => card(c.role_id, mud));
      return data;
    }, false);
    assert.equal(result.combinedPages, mode === "loose" ? 1 : 0);
    assert.ok(result.log.some(([p, n]) => p === "factor-4:103" && n === 2));
    assert.ok(result.log.length <= 20);
  }
});

test("promoted queries are reused by quality mode and remain consecutive at deeper levels", async () => {
  const guide = longGuide.slice(0, 16);
  let prior = new Set();
  for (const depth of [2, 3, 5, 10]) {
    const normal = await qualityRun(guide, depth, ordinaryFixture, false);
    const quality = await qualityRun(guide, depth, ordinaryFixture);
    assert.equal(normal.combinedPages, 2);
    assert.deepEqual(quality.log.slice(0, normal.log.length), normal.log);
    assert.ok(quality.extraPages <= ranking.qualityPageLimit(depth));
    for (const [id] of prior) assert.ok(quality.pool.has(id));
    prior = quality.pool;
    assert.equal(quality.log.filter(([id, page]) => id === "intermediate-1" && page === 1).length, 1);
  }
});

test("later rounds recover a displaced sibling, reuse productive combinations and never reread them in quality", async () => {
  const guide = longGuide.slice(0, 16);
  const result = await qualityRun(guide, 3, abundantFixture, false);
  assert.ok(result.log.some(([id]) => id === "sibling"));
  assert.ok(result.log.some(([id, page]) => id === "intermediate-1" && page === 2));
  assert.equal(result.log.length, 38);
  const full = await qualityRun(guide, 3, abundantFixture);
  assert.deepEqual(full.log.slice(0, result.log.length), result.log);
  assert.ok(full.extraPages <= 9);
});

test("trade the most overlapping continuation before a distinct page and protect a unique qualified discovery", async () => {
  const guide = longGuide.slice(0, 12);
  const result = await qualityRun(guide, 3, (plan, page) => {
    const data = ordinaryFixture(plan, page);
    if (page === 2 && plan.factor?.num === 102) {
      data.records = ordinaryFixture({ id: "factor-4:101", factor: guide[3] }, 2).records;
    }
    if (page === 2 && plan.factor?.num === 106) data.records[0] = card("protect", speed, mud);
    return data;
  }, false);
  assert.ok(result.log.some(([id, n]) => id === "factor-4:102" && n === 2));
  assert.ok(!result.log.some(([id, n]) => id === "factor-4:102" && n === 3));
  assert.ok(result.log.some(([id, n]) => id === "factor-4:106" && n === 3));
});

test("a scarce productive key gets another chance, repeated-only pages do not", async () => {
  for (const useful of [true, false]) {
    const result = await qualityRun(longGuide.slice(0, 8), 3, (plan, page) => {
      const data = ordinaryFixture(plan, page);
      if (plan.id === "focus") data.records = Array.from({ length: 20 }, (_, i) =>
        i || !useful ? card("miss" + i, mud) : card("rare", speed, mud));
      if (plan.id.startsWith("intermediate")) data.records = [];
      return data;
    }, false);
    assert.equal(result.log.some(([id, n]) => id === "focus" && n === 2), useful);
  }
});

test("twenty equal priorities receive fresh coverage at increasing depths without more pages", async () => {
  const skills = longGuide.slice(2, 22);
  let prior = new Set();
  for (const depth of [2, 3, 5, 10]) {
    const covered = new Set();
    const result = await qualityRun(skills, depth, (plan, page) => {
      for (const v of plan.filters.flatMap(g => g.values)) covered.add(v.num);
      return { records: Array.from({ length: 20 }, (_, i) =>
        card(plan.id + "/" + page + "/" + i, ...(plan.factors || (plan.factor ? [plan.factor] : [])))) };
    });
    assert.ok(covered.size >= (depth === 2 ? 14 : depth === 3 ? 16 : depth === 5 ? 18 : 20));
    for (const id of prior) assert.ok(result.pool.has(id));
    prior = new Set(result.pool.keys());
    assert.ok(result.log.length <= 14 * depth + ranking.qualityPageLimit(depth));
  }
});

test("independent co-occurrences break coverage ties without promoting the queried factor itself", async () => {
  for (const count of [2, 3]) {
    const guide = longGuide.slice(0, 7);
    let second;
    await qualityRun(guide, 2, plan => {
      if (plan.id === "factor-4:100") return { records: Array.from({ length: 20 }, (_, i) =>
        i < count ? card(i, speed, mud, guide[4]) : card(i, guide[2])) };
      if (plan.id === "baseline") return { records: Array.from({ length: 30 }, (_, i) => card(100 + i, ...guide)) };
      if (plan.id === "intermediate-2") second = plan.factors.at(-1).num;
      return {};
    });
    assert.equal(second, count === 3 ? 102 : 101);
  }
});

test("six or more required items use complementary high-quality windows, keeping all local checks", async () => {
  for (const k of [6, 7, 8]) {
    const guide = longGuide.slice(0, k).map(f => ({ ...f, tier: 4 }));
    const covered = new Set();
    const full = await qualityRun(guide, 2, plan => {
      if (!plan.factors) return {};
      assert.ok(plan.factors.length <= 6);
      for (const f of plan.factors) covered.add(f.num);
      return { records: [card(plan.id, ...plan.factors), card("complete", ...guide)], hasNext: true };
    });
    assert.ok(full.extraPages > 0 && full.extraPages <= 6);
    assert.equal(covered.size, k);
    const ranked = ranking.rankCandidates([...full.pool.values()], { desiredFactors: guide });
    assert.equal(ranked.filter(x => x.requiredSatisfiedCount === k).length, 1);
    const ended = await qualityRun(guide, 2, plan => ({ hasNext: plan.id !== "combined" }));
    assert.equal(ended.extraPages, 0);
  }
});

test("an exhausted preferred pair still permits alternate companions for one scarce requirement", async () => {
  const guide = [speed, ...longGuide.slice(2, 6)];
  const alt = [];
  await qualityRun(guide, 2, (plan, page) => {
    if (plan.id === "focus") return { hasNext: false };
    if (plan.keys) alt.push(plan.factors.map(f => f.num));
    if (plan.factor) return { records: Array.from({ length: 20 }, (_, i) => card(plan.id + "/" + page + "/" + i, plan.factor)) };
    return {};
  });
  assert.ok(alt.length);
  assert.ok(alt.every(nums => nums.includes(1) && !nums.includes(100)));
});

test("a duplicate-only pair can change partners even when the single required factor is common", async () => {
  const guide = [speed, ...longGuide.slice(2, 7)];
  const alt = [];
  await qualityRun(guide, 2, (plan, page) => {
    if (plan.id === "focus") return {
      records: Array.from({ length: 4 }, (_, i) => card("factor-1:11/" + i, speed, guide[1])),
      hasNext: false
    };
    if (plan.keys) alt.push(plan.factors);
    if (plan.factor) return { records: Array.from({ length: 20 }, (_, i) => card(plan.id + page + "/" + i, speed)) };
    return {};
  });
  assert.ok(alt.length);
  assert.ok(alt.every(items => items[0].num === 1 && items[1].num !== 100));
});

test("the first tail search keeps the key pair before trying independent co-occurrences", async () => {
  const guide = longGuide.slice(2, 22);
  const tails = [];
  await qualityRun(guide, 3, (plan, page) => {
    if (plan.factors?.some(f => f.num >= 112)) tails.push(plan.factors.map(f => f.num));
    if (plan.factor) return { records: Array.from({ length: 20 }, (_, i) =>
      card(plan.id + page + "/" + i, plan.factor, ...guide.slice(12))) };
    return {};
  });
  assert.deepEqual(tails[0], [100, 101, 112]);
  assert.ok(tails.some(nums => nums.length === 2 && nums.every(n => n >= 112)));
});

test("preserve independent coverage when the combined page already covers the narrower target", async () => {
  const guide = longGuide.slice(0, 8);
  const combos = [];
  await qualityRun(guide, 2, (plan, page) => {
    const data = abundantFixture(plan, page);
    if (plan.id === "combined") data.records = Array.from({ length: 20 }, (_, i) => card("all" + i, ...guide));
    if (plan.factors) combos.push(plan.factors.map(f => f.num));
    return data;
  }, false);
  assert.deepEqual(combos, [[1, 34, 100], [1, 34, 101]]);
});

test("quality preserves the standard prefix at every depth and uses spare effort even on a plateau", async () => {
  const repeated = () => ({ records: [card("same", ...longGuide)] });
  for (let depth = 2; depth <= 10; depth++) {
    const ordinary = await qualityRun(longGuide, depth, repeated, false);
    const full = await qualityRun(longGuide, depth, repeated);
    assert.deepEqual(full.log.slice(0, ordinary.log.length), ordinary.log);
    assert.equal(full.extraPages, 3 * depth);
    assert.equal(full.log.length, 17 * depth);
    assert.equal(full.qualityAdded, 0);
    assert.deepEqual(full.pool, ordinary.pool);
    assert.deepEqual(full.log.slice(ordinary.log.length, ordinary.log.length + 5), [
      ["focus", 2], ["intermediate-1", 1], ["intermediate-2", 1], ["intermediate-3", 1], ["intermediate-4", 1]
    ]);
  }
});

test("switch continuations by the latest new qualified IDs, keeping opportunities for unseen skills", async () => {
  const run = await qualityRun(longGuide, 3, (plan, page) => {
    const nums = plan.filters.flatMap(g => g.values.map(f => f.num));
    if (plan.id === "intermediate-1" && page === 1) {
      assert.deepEqual(nums, [1, 34, 100]);
      return { records: [card(1, ...goals), card(1, ...goals), card(2, { ...speed, minSelfStars: 1 }, mud)] };
    }
    if (plan.id === "intermediate-2" && page === 1) {
      assert.deepEqual(nums, [1, 34, 101]);
      return { records: [card(3, speed, mud), card(4, speed, mud)] };
    }
    return {};
  });
  assert.deepEqual(run.log.slice(42, 49), [
    ["focus", 2], ["intermediate-1", 1], ["intermediate-2", 1], ["intermediate-3", 1],
    ["intermediate-2", 2], ["intermediate-4", 1], ["intermediate-1", 2]
  ]);
  assert.equal(run.qualityAdded, 4);
});

test("protect the key set for tail skills and reserve the two-skill intersection even on long guides", async () => {
  const extras = [];
  await qualityRun(longGuide, 2, plan => {
    if (plan.id.startsWith("intermediate")) extras.push(plan.filters.flatMap(g => g.values.map(f => f.num)));
    return {};
  });
  assert.deepEqual(extras, [[1, 34, 100], [1, 34, 101], [1, 34, 110], [1, 34, 100, 101], [1, 34, 100, 102]]);
});

test("look for gaps among qualified leaders without promoting a lower tier or counting near misses", async () => {
  const chosen = [];
  const guide = longGuide.map((f, i) => i === 2 || i === 5 ? { ...f, minSelfStars: 1 } : i > 5 ? { ...f, tier: 2 } : f);
  await qualityRun(guide, 2, plan => {
    if (plan.id === "baseline") return { records: [
      card("eligible", speed, mud, guide[3], { ...guide[5], minSelfStars: 0 }, guide[12]),
      card("unqualified", mud, guide[5], guide[13])
    ] };
    if (plan.id === "intermediate-1") return { records: [card("new", speed, mud, guide[4])] };
    if (["intermediate-2", "intermediate-3"].includes(plan.id)) {
      chosen.push(plan.filters.flatMap(g => g.values.map(f => f.num)));
    }
    return {};
  });
  assert.deepEqual(chosen, [[1, 34, 103], [1, 34, 111]]);
});

test("prefer one top-ten discovery over a page of lower-ranked qualified IDs", async () => {
  const run = await qualityRun(longGuide, 2, (plan, page) => {
    if (plan.id === "baseline") return { records: Array.from({ length: 12 }, (_, i) => card("base" + i, ...longGuide.slice(0, 5))) };
    if (plan.id === "intermediate-1" && page === 1) return { records: Array.from({ length: 20 }, (_, i) => card("low" + i, speed, mud)) };
    if (plan.id === "intermediate-2" && page === 1) return { records: [card("winner", ...longGuide)] };
    return {};
  });
  assert.deepEqual(run.log[32], ["intermediate-2", 2]);
});

test("tied hit counts use existing preference scores and do not displace a fresh record with cached data", async () => {
  const run = await qualityRun(longGuide, 2, plan => {
    if (plan.id === "intermediate-1") return { records: [card(1, speed, mud)], fetchedAt: 50 };
    if (plan.id === "intermediate-2") return { records: [card(1, mud), card(2, ...longGuide)], fetchedAt: 10 };
    return {};
  });
  assert.deepEqual(run.log[32], ["intermediate-2", 2]);
  assert.deepEqual(run.pool.get("1"), card(1, speed, mud));
  assert.equal(run.qualityAdded, 2);
});

test("quality can open a skipped key query even with twenty existing hits, then respects the last page", async () => {
  const run = await qualityRun(goals, 3, plan => ({
    records: Array.from({ length: 20 }, (_, i) => card(i, ...goals)), hasNext: plan.id !== "focus"
  }));
  assert.equal(run.focusAdded, null);
  assert.deepEqual(run.log.slice(18), [["focus", 1]]);
  assert.equal(run.extraPages, 1);
});

test("skip redundant, unsupported or exhausted combinations while still exploring long guides", async () => {
  const greens = Array.from({ length: 4 }, (_, num) => ({ type: 3, num, tier: 4 }));
  for (const factors of [[speed], [speed, mud], [...greens, skill], goals]) {
    const run = await qualityRun(factors, 2, plan => ({ hasNext: plan.id !== "factor-1:1" }));
    assert.equal(run.extraPages, 0);
  }
  const loose = await qualityRun(longGuide, 2, () => ({ records: Array.from({ length: 20 }, (_, i) => card(i, mud)) }));
  assert.deepEqual(loose.log.slice(28), Array.from({ length: 6 }, (_, i) => ["factor-4:" + (110 + i), 1]));
  const middle = await qualityRun(longGuide.slice(0, 6), 2, () => ({}));
  assert.ok(middle.log.some(([id]) => id === "intermediate-3"));
});

test("when the key combination ends later, only uncovered singles remain eligible", async () => {
  const run = await qualityRun(longGuide, 4, (plan, page) => {
    if (plan.id === "focus") return { records: [card("key" + page, speed, mud)], hasNext: page < 3 };
    return {};
  });
  const end = run.log.findIndex(([id, page]) => id === "focus" && page === 3);
  assert.ok(end > 0);
  assert.equal(run.extraPages, 12);
  assert.ok(run.log.slice(end + 1).every(([id]) => id.startsWith("factor-4:")));
});

test("deeper searches retain all shallower pages even if late ordinary results change priorities or exhaust a key", async () => {
  let prior = new Set();
  for (let depth = 2; depth <= 10; depth++) {
    const result = await qualityRun(longGuide, depth, (plan, page) => {
      const id = JSON.stringify([plan.filters, page]);
      return {
        records: [card(id, speed, mud, longGuide[page + 1])],
        hasNext: plan.id !== "factor-1:1" || page < 4
      };
    });
    for (const id of prior) assert.ok(result.pool.has(id), "lost " + id + " at " + depth);
    assert.ok(result.extraPages <= ranking.qualityPageLimit(depth));
    prior = new Set(result.pool.keys());
  }
});

test("productive branches can reach five and six filters without duplicate permutations or dropped requirements", async () => {
  const sets = new Set();
  const sizes = new Set();
  await qualityRun(longGuide.slice(0, 12), 8, (plan, page) => {
    const nums = plan.filters.flatMap(g => g.values.map(f => f.num)).sort((a,b) => a-b);
    const key = JSON.stringify([nums, page]);
    assert.ok(!sets.has(key));
    sets.add(key);
    if (!plan.id.startsWith("intermediate")) return {};
    assert.deepEqual(nums.slice(0, 2), [1, 34]);
    assert.ok(nums.length <= 6);
    sizes.add(nums.length);
    return { records: [card(key, ...longGuide.filter(f => nums.includes(f.num)))] };
  });
  assert.ok(sizes.has(5) && sizes.has(6));
});

test("equally ranked preferences without requirements explore independent pairs", async () => {
  const skills = longGuide.slice(2, 10);
  const pairs = [];
  await qualityRun(skills, 2, plan => {
    if (plan.keys?.length === 2) pairs.push(plan.keys.map(f => f.num));
    return {};
  });
  assert.deepEqual(pairs, [[102, 103], [104, 105], [106, 107]]);
});

test("scarcity breaks a coverage tie only within the same color and priority", async () => {
  let second;
  await qualityRun(longGuide.slice(0, 7), 2, plan => {
    if (plan.id === "factor-4:100") return { records: Array.from({ length: 20 }, (_, i) => card(i, longGuide[3])) };
    if (plan.id === "intermediate-2") second = plan.factors.at(-1).num;
    return {};
  });
  assert.equal(second, 102);
});

test("alternate star queries keep both local thresholds and need evidence of missed hits", async () => {
  for (const total of [6, 7]) {
    const factor = { ...speed, minStars: total };
    for (const miss of [false, true]) {
      const first = !miss ? factor : total === 6 ? { ...factor, minStars: 5 } : { ...factor, minSelfStars: 1 };
      const result = await qualityRun([factor], 2, plan => {
        if (plan.id === "baseline") return {};
        if (plan.factor) return { records: [card("standard", first)] };
        assert.deepEqual(plan.filters, ranking.buildFactorFilters([factor], total === 6 ? "total" : "self"));
        return { records: [card("extra", factor)], hasNext: false };
      });
      assert.equal(result.extraPages, Number(miss));
      const ranked = ranking.rankCandidates([...result.pool.values()], { desiredFactors: [factor] });
      assert.equal(ranked.filter(x => x.requiredSatisfiedCount === 1).length, 1);
      assert.equal(ranked[0].candidate.role_id, miss ? "extra" : "standard");
    }
  }
});

// Exercise the real content-script search and request guard with an in-memory page bridge.
const source = fs.readFileSync(path.join(__dirname, "..", "content.js"), "utf8");
function harness(reply) {
  const state = {
    selected: new Map([["1:1", { ...speed }]]), selectedRoleIds: new Set(["101"]),
    colorOrder: ranking.DEFAULT_COLOR_ORDER, depth: 2, minWinRaceCount: 0, filterFull: true, results: []
  };
  const guard = createSearchRequestGuard({ minimumIntervalMs: 0, intervalJitterMs: 0, maximumRetries: 0 });
  const elements = { status: {}, searchButton: {}, searchLabel: {}, stopButton: {}, body: {} };
  const notice = {};
  const calls = [];
  const functions = ["searchCandidates", "responseRecords", "preferenceDocument", "apiError", "effectiveDepth", "updateActionBar", "bindMinWins"];
  const events = {}, saved = [];
  const winsInput = {
    value: "", validationMessage: "", validity: { valid: true, badInput: false },
    addEventListener(type, handler) { events[type] = handler; },
    setCustomValidity(message) { this.validationMessage = message; this.validity.valid = !message; }
  };
  const definitions = functions.map(name => {
    const at = source.search(new RegExp("  (?:async )?function " + name + "\\("));
    assert.notEqual(at, -1);
    return source.slice(at, source.indexOf("\n  }", at) + 4);
  });
  const run = vm.runInNewContext(definitions.join("\n") + "\nbindMinWins(winsInput); searchCandidates", {
    AbortController, state, ranking, elements, searchGuard: guard, RESULT_LIMIT: 80, CARD_BATCH_SIZE: 10, MANY_FACTOR_COOLDOWN_THRESHOLD: 15,
    shadow: { getElementById: id => id === "results-stale" ? notice : id === "min-wins" ? winsInput : null },
    winsInput, savePersistentPreferences() { saved.push(state.minWinRaceCount); },
    cooldownSeconds: () => 0, scheduleCooldownRender() {}, refreshSeedTab() {},
    bridgeRequest: async (action, payload) => {
      assert.equal(action, "SEARCH_PAGE");
      calls.push(payload);
      return reply(calls.length, state, payload);
    }
  });
  function enterWins(value, badInput = false) {
    winsInput.value = value;
    winsInput.validity.badInput = badInput;
    events.input();
  }
  return { run, state, calls, elements, notice, guard, enterWins, winsInput, saved, blur: events.blur };
}

function winningCard(id, wins, ...factors) {
  const result = card(id, ...factors);
  result.hero_card.win_race_count = wins;
  return result;
}

test("typing wins validates before search and never turns an invalid edit into an unlimited query", async () => {
  const h = harness(() => ({ code: 0, data: { records: [winningCard("ok", 23, speed)], has_next_page: false } }));
  h.enterWins("023");
  assert.deepEqual(h.saved, [23]);
  assert.equal(h.calls.length, 0);
  await h.run();
  assert.equal(h.state.resultTotal, 1);
  h.enterWins("24");
  assert.equal(h.notice.hidden, false);
  for (const input of ["-1", "2.5", "1e2", "9007199254740992", ""]) {
    h.enterWins(input, input === ""); // A lone minus sign gives an empty value and badInput.
    assert.equal(h.elements.searchButton.disabled, true);
    assert.match(h.elements.status.textContent, /最低胜场/);
    await h.run();
    assert.equal(h.calls.length, 2);
    assert.equal(h.state.minWinRaceCount, 24);
  }
  assert.deepEqual(h.saved, [23, 24]);
  h.enterWins("23");
  assert.equal(h.notice.hidden, true);
  assert.equal(h.elements.searchButton.disabled, false);
  h.enterWins("0");
  h.blur();
  assert.equal(h.winsInput.value, "");
  assert.equal(h.state.minWinRaceCount, 0);
  h.enterWins("37");
  h.enterWins("");
  assert.deepEqual(h.saved, [23, 24, 23, 0, 37, 0]);
});

test("minimum wins keeps legacy unlimited cache keys and separates filtered pages on the same search", async () => {
  const records = [card("missing", speed), winningCard("low", 22, speed), winningCard("pass", "23", speed)];
  const h = harness(() => ({ code: 0, data: { records, has_next_page: false } }));
  for (const [wins, hits, count] of [[0, 3, 2], [23, 1, 4], [24, 0, 6], [23, 1, 6], [0, 3, 6]]) {
    h.enterWins(wins ? String(wins) : "");
    await h.run();
    assert.equal(h.calls.length, count);
    assert.equal(h.state.resultTotal, hits);
    assert.equal(h.state.resultContext.minWinRaceCount, wins);
    assert.equal(h.notice.hidden, true);
    if (wins) assert.ok(h.state.status.includes("至少 " + wins + " 胜"));
    if (wins === 23) assert.equal(h.state.results[0].candidate.role_id, "pass");
    if (wins === 24) assert.match(h.state.status, /降低最低胜场/);
  }
  assert.equal(records.length, 3);
  for (const [i, request] of h.calls.entries()) {
    const wins = [0, 23, 24][Math.floor(i / 2)];
    assert.equal(Object.hasOwn(request, "minWinRaceCount"), wins > 0);
    assert.equal(buildSearchPayload(request).min_win_race_count, wins || undefined);
  }
  assert.match(h.state.status, /复用 2 页缓存/);
});

test("filtered-out first pages remain pageable and never reach preview or the candidate pool", async () => {
  const pool = new Map(), preview = [], pages = [];
  const rows = [winningCard("low", 19, speed), card("unknown", speed)];
  await ranking.discoverCandidates({ desiredFactors: [speed], minWinRaceCount: 20, depth: 2 }, pool, async (plan, page) => {
    pages.push(page);
    return { records: page === 1 ? rows : [winningCard("ok", 20, speed)], hasNext: page === 1 };
  }, batch => preview.push(...batch.records.map(record => record.role_id)));
  assert.deepEqual(pages, [1, 1, 2, 2]);
  assert.deepEqual(preview, ["ok", "ok"]);
  assert.deepEqual([...pool.keys()], ["ok"]);
  assert.equal(rows.length, 2);
});

test("changing wins mid-search keeps a single threshold through quality probes and marks the snapshot stale", async () => {
  const h = harness(i => {
    if (i === 1) h.enterWins("38");
    const records = [winningCard(i, 37, ...goals), winningCard("low-" + i, 36, ...goals)];
    return { code: 0, data: { records, has_next_page: true } };
  });
  h.state.selected = new Map(goals.map(f => [ranking.factorKey(f.type, f.num), f]));
  h.enterWins("37");
  h.state.highQuality = true;
  await h.run();
  assert.ok(h.calls.every(p => p.minWinRaceCount === 37));
  assert.match(h.state.status, /高质量搜索加查 \d+ 页/);
  assert.equal(h.state.resultTotal, h.calls.length);
  assert.equal(h.state.resultContext.minWinRaceCount, 37);
  assert.equal(h.notice.hidden, false);
  assert.match(h.elements.status.textContent, /条件已变更/);
});

test("a risk response on a reallocated ordinary page stops before the next combination", async () => {
  const guide = longGuide.slice(0, 8);
  const plans = ranking.planQueries({ desiredFactors: guide });
  const h = harness((_, state, payload) => {
    const count = payload.filters.reduce((sum, group) => sum + group.values.length, 0);
    if (count === 3) return { status: 429 };
    const plan = plans.find(p => JSON.stringify(p.filters) === JSON.stringify(payload.filters)) ||
      { id: "focus", factors: [speed, mud] };
    const response = ordinaryFixture(plan, payload.pageNum);
    return { code: 0, data: { records: response.records, has_next_page: response.hasNext !== false } };
  });
  h.state.selected = new Map(guide.map(f => [ranking.factorKey(f.type, f.num), f]));
  await h.run();
  assert.equal(h.calls.length, 17);
  assert.equal(h.state.resultContext.partial, true);
  assert.ok(h.state.resultTotal > 0);
  assert.ok(h.guard.remainingCooldownMs() > 0);
  assert.match(h.state.status, /已暂停/);
});

test("quality toggle reuses the ordinary cache, respects the snapshot and stops on a risk response", async () => {
  for (const blocked of [true, false]) {
    const h = harness((i, state, payload) => {
      if (i === 13 && blocked) return { status: 429 };
      if (i === 13) state.highQuality = false;
      const records = [card(i, ...goals)];
      return { code: 0, data: { records, has_next_page: true } };
    });
    h.state.selected = new Map(goals.map(f => [ranking.factorKey(f.type, f.num), f]));
    await h.run();
    assert.equal(h.calls.length, 12);
    h.state.highQuality = true;
    await h.run();
    assert.equal(h.state.resultContext.depth, 15);
    assert.equal(h.state.depth, 2);
    const calls = h.calls.length;
    assert.equal(h.state.resultContext.partial, blocked);
    if (blocked) {
      assert.equal(calls, 13);
      assert.match(h.state.status, /已暂停/);
      assert.equal(h.state.resultTotal, 12);
      continue;
    }
    assert.equal(h.notice.hidden, false);
    assert.equal(Math.max(...h.calls.map(p => p.pageNum)), 15);
    assert.match(h.state.status, /高质量 · 每组 15 页/);
    assert.match(h.state.status, /高质量搜索加查 \d+ 页，新增 \d+ 位候选/);
    assert.match(h.state.status, /复用 12 页缓存/);
    h.state.highQuality = true;
    await h.run();
    assert.equal(h.calls.length, calls);
    assert.ok(h.state.status.includes(`复用 ${calls} 页缓存`));
  }
});

test("in-flight changes leave the entire search on its original snapshot and mark the results stale", async () => {
  const h = harness((i, state) => {
    if (i === 1) {
      state.depth = 4;
      state.selectedRoleIds.clear();
      state.filterFull = false;
      state.selected.get("1:1").minStars = 9;
    }
    return { code: 0, data: { records: [card(i, speed)], has_next_page: true } };
  });
  await h.run();
  assert.equal(h.calls.length, 4);
  assert.ok(h.calls.every(p => p.filterFollowReachLimit && p.cardIds[0] === "101" && p.pageNum <= 2));
  assert.equal(h.state.results[0].requiredSatisfiedCount, 1);
  assert.equal(h.notice.hidden, false);
  assert.match(h.elements.status.textContent, /条件已变更/);
});

test("white base scores never introduce unrelated cards into ordinary or cached recommendations", async () => {
  const extra = { type: 6, num: 300, minStars: 6 };
  const h = harness(() => ({ code: 0, data: { records: [
    card("only-white", extra), card("zero", { ...speed, minStars: 0, minSelfStars: 0 }, extra),
    card("thin", speed), card("rich", speed, extra)
  ] } }));
  h.state.selected.get("1:1").tier = 1;
  for (let i = 0; i < 2; i++) {
    await h.run();
    assert.equal(h.state.resultTotal, 2);
    assert.deepEqual(Array.from(h.state.results, r => r.candidate.role_id), ["rich", "thin"]);
    assert.ok(h.state.results[0].score > h.state.results[1].score);
  }
  assert.equal(h.calls.length, 2);
});

test("a stronger white base discovered on quality pages reaches the final ranking and cached replay", async () => {
  const extra = { type: 6, num: 300, minStars: 6 };
  const ordinaryBudget = ranking.planQueries({ desiredFactors: goals }).length * ranking.MAX_SEARCH_DEPTH;
  const h = harness(i => {
    const record = i <= ordinaryBudget ? card(i, ...goals) : card(i, ...goals, extra);
    return { code: 0, data: { records: [record, card("unrelated", extra)], has_next_page: true } };
  });
  h.state.selected = new Map(goals.map(f => [ranking.factorKey(f.type, f.num), f]));
  h.state.highQuality = true;
  await h.run();
  const requests = h.calls.length;
  assert.ok(requests > ordinaryBudget);
  assert.equal(h.state.resultTotal, requests);
  const first = h.state.results[0];
  assert.ok(first.candidate.role_id > ordinaryBudget);
  assert.ok(first.score > ranking.scoreCandidate(card(0, ...goals), { desiredFactors: goals }).score);
  await h.run();
  assert.equal(h.calls.length, requests);
  assert.equal(h.state.results[0].candidate.role_id, first.candidate.role_id);
  assert.equal(h.state.results[0].score, first.score);
});

test("keep near misses but discard unrelated recommendations, including on a cache-only rerun", async () => {
  const h = harness(() => ({ code: 0, data: { records: [card(1, mud), card(2, { ...speed, minStars: 5 })] } }));
  await h.run();
  await h.run();
  assert.equal(h.calls.length, 2);
  assert.equal(h.state.resultTotal, 1);
  assert.equal(h.state.results[0].score, 0);
  assert.equal(h.state.results[0].candidate.role_id, 2);
  assert.match(h.state.status, /复用 2 页缓存/);
});

test("the recovered page is scored, cached and never retried after a risk response", async () => {
  for (const blocked of [false, true]) {
    const h = harness((_, state, payload) => {
      const nums = payload.filters.flatMap(g => g.values.map(f => f.num));
      const restored = nums.length === 1 && nums[0] === skill.num && payload.pageNum === 2;
      if (blocked && restored) return { status: 429 };
      const records = restored ? [card("backup", skill)] : [card("seen", speed, mud)];
      return { code: 0, data: { records, has_next_page: nums.length > 0 } };
    });
    h.state.selected = new Map(goals.map(f => [ranking.factorKey(f.type, f.num), f]));
    await h.run();
    assert.equal(h.calls.length, 12);
    if (blocked) {
      assert.equal(h.state.resultContext.partial, true);
      assert.equal(h.state.resultTotal, 1);
      assert.match(h.state.status, /已暂停/);
      assert.ok(h.guard.remainingCooldownMs() > 0);
    } else {
      assert.match(h.state.status, /补查未新增达标候选，已继续单因子翻页/);
      assert.equal(h.state.resultTotal, 2);
      await h.run();
      assert.equal(h.calls.length, 12);
      assert.match(h.state.status, /复用 12 页缓存/);
      assert.equal(h.state.results[1].candidate.role_id, "backup");
    }
  }
});

test("stop on failure, retain partial results on network or risk errors, clear data on login expiry", async () => {
  for (const mode of ["network", "risk", "login"]) {
    const h = harness(i => {
      if (i === 1) return { code: 0, data: { records: [card(1, speed)], has_next_page: true } };
      if (mode === "network") throw new Error("网络异常");
      return mode === "risk" ? { status: 429 } : { code: -101 };
    });
    await h.run();
    assert.equal(h.calls.length, 2);
    assert.equal(h.state.statusKind, "error");
    assert.equal(h.state.busy, false);
    assert.equal(h.state.resultTotal, mode === "login" ? 0 : 1);
    if (mode === "login") assert.equal(h.guard.cacheSize(), 0);
    else assert.equal(h.state.resultContext.partial, true);
    if (mode === "risk") assert.ok(h.guard.remainingCooldownMs() > 0);
  }
});

test("depth 15 earns additional pages from sustained hits and targets a leader's gap", async () => {
  const factors = Array.from({ length: 12 }, (_, i) => ({
    type: i < 2 ? i + 1 : 4, num: i + 1, minStars: 1, tier: i < 2 ? 4 : 1
  }));
  const strengths = factors.filter(f => [1, 2, 3, 6, 7].includes(f.num));
  const gaps = [];
  let id = 0;
  const result = await qualityRun(factors, 15, plan => {
    if (plan.gap) gaps.push(plan.factors.map(f => f.num));
    return { records: Array.from({ length: 20 }, () => card(++id, ...strengths)) };
  });
  assert.equal(result.extraPages, 57);
  assert.equal(result.log.length, 267);
  assert.deepEqual(gaps[0], [1, 2, 4, 3, 6]);
  const empty = await qualityRun(factors, 15, () => ({}));
  assert.ok(empty.extraPages <= 45);
});

test("preview and final cards keep the starting color order when preferences change mid-search", async () => {
  const first = ["red", "blue", "white", "green"];
  const next = ["white", "green", "red", "blue"];
  const h = harness((i, state) => {
    if (i === 1) state.colorOrder.splice(0, 4, ...next);
    if (i === 2) {
      assert.equal(state.resultContext.live, true);
      assert.deepEqual([...state.resultContext.colorOrder], first);
    }
    return { code: 0, data: { records: [card(i, speed)], has_next_page: false } };
  });
  h.state.open = true;
  h.state.colorOrder = [...first];
  await h.run();
  assert.ok(h.calls.length >= 2);
  assert.equal(h.state.resultContext.partial, false, h.state.status);
  assert.deepEqual([...h.state.resultContext.colorOrder], first);
  assert.equal(h.notice.hidden, false);
  await h.run();
  assert.deepEqual([...h.state.resultContext.colorOrder], next);
  assert.equal(h.notice.hidden, true);
});

test("stopping returns to a single fresh search at the configured depth, reusing valid pages", async () => {
  const h = harness((i, state) => {
    if (i === 2) {
      assert.equal(state.resultContext.live, true);
      assert.equal(state.resultTotal, 1);
      assert.equal(state.results[0].candidate.role_id, 1);
      assert.equal(h.elements.stopButton.hidden, false);
      state.searchController.abort();
      throw state.searchController.signal.reason;
    }
    return { code: 0, data: { records: [card(i, speed)], has_next_page: true } };
  });
  h.state.open = true;
  await h.run();
  assert.equal(h.state.resultContext.stopped, true);
  assert.equal(h.state.resultContext.partial, false);
  assert.equal(h.state.resultTotal, 1);
  assert.equal(h.elements.stopButton.hidden, true);
  assert.equal(h.elements.searchButton.hidden, false);
  assert.equal(h.elements.searchLabel.textContent, "开始寻找合适种马");
  await h.run();
  assert.equal(h.calls.length, 5);
  assert.equal(h.state.resultTotal, 4);
  assert.equal(h.state.resultContext.depth, 2);
  assert.match(h.state.status, /复用 1 页缓存/);
  assert.equal(h.elements.searchLabel.textContent, "开始寻找合适种马");
  h.state.depth = 3;
  await h.run();
  assert.equal(h.calls.length, 7);
  assert.equal(h.state.resultTotal, 6);
  assert.equal(h.state.resultContext.depth, 3);
  assert.equal(h.elements.stopButton.hidden, true);
  assert.equal(h.elements.searchButton.hidden, false);
});

test("page bridge aborts just the requested fetch and ignores cancellation after completion", async () => {
  let listen;
  const signals = [];
  const messages = [];
  const world = {
    AbortController, TextEncoder, URLSearchParams,
    addEventListener(_, listener) { listen = listener; },
    postMessage(message) { messages.push(message); },
    fetch(_, { signal }) {
      signals.push(signal);
      return new Promise((resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
    }
  };
  vm.createContext(world);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "page-bridge.js"), "utf8"), world);
  const source = vm.runInContext("globalThis", world);
  const send = (requestId, action) => listen({ source, data: { channel: "UMA_SEED_OPTIMIZER_REQUEST_V1", requestId, action } });
  const pending = send("active", "SEARCH_PAGE");
  await send("old", "CANCEL_SEARCH_PAGE");
  assert.equal(signals[0]?.aborted, false, messages[0]?.error?.message);
  await send("active", "CANCEL_SEARCH_PAGE");
  await pending;
  assert.equal(signals[0].aborted, true);
  await send("active", "CANCEL_SEARCH_PAGE");
  assert.equal(messages.length, 1);
  assert.equal(messages[0].ok, false);
});

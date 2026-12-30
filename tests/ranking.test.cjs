const test = require("node:test");
const assert = require("node:assert/strict");

const ranking = require("../ranking.js");
const bridge = require("../page-bridge.js");

function candidate(roleId, factors, wins = 0) {
  return {
    role_id: roleId,
    hero_card: {
      win_race_count: wins,
      factors: factors.map((factor, index) => ({
        factor_id: index + 1,
        rarity: factor.rarity || 0,
        total_rarity: factor.stars,
        ...factor
      }))
    }
  };
}

const preferences = {
  colorOrder: ["blue", "red", "green", "white"],
  desiredFactors: [
    { type: 1, num: 1, name: "速度", tier: 1, minStars: 7, minSelfStars: 2, colorId: "blue" },
    { type: 2, num: 31, name: "短距离", tier: 1, minStars: 5, minSelfStars: 1, colorId: "red" },
    { type: 4, num: 20001, name: "顺时针○", tier: 2, minStars: 3, minSelfStars: 1, colorId: "white" }
  ]
};

test("MD5 implementation matches standard vectors", () => {
  assert.equal(bridge.md5(""), "d41d8cd98f00b204e9800998ecf8427e");
  assert.equal(bridge.md5("abc"), "900150983cd24fb0d6963f7d28e17f72");
});

test("request signing stays compatible with the existing Python vector", () => {
  const payload = bridge.signPayload({
    card_ids: "",
    filter_follow_reach_limit: 1,
    min_win_race_count: null,
    factor_filters: '[{"type":2,"values":[{"num":3101,"rarity":7}]}]',
    page_size: 20,
    page_num: 1
  }, { timestamp: 1_700_000_000_000, nonce: "fixed-nonce" });
  assert.equal(payload.sign, "0c3e6077c7df0d7477c6bf4017fd7601");
});

test("search payload preserves the observed self_rarity request field", () => {
  const payload = bridge.buildSearchPayload({
    filters: [{ type: 1, values: [{ num: 1, self_rarity: 3 }] }],
    pageNum: 1,
    pageSize: 20
  });
  assert.equal(payload.factor_filters, '[{"type":1,"values":[{"num":1,"self_rarity":3}]}]');
});

test("search payload sends every selected role card id", () => {
  const payload = bridge.buildSearchPayload({
    cardIds: [100101, 100202, 100303],
    filters: [],
    pageNum: 1,
    pageSize: 20
  });
  assert.equal(payload.card_ids, "100101,100202,100303");
});

test("color drag ordering supports full-range before and after drops", () => {
  const order = ["blue", "red", "green", "white"];
  assert.deepEqual(
    ranking.reorderColor(order, "blue", "white", "after"),
    ["red", "green", "white", "blue"]
  );
  assert.deepEqual(
    ranking.reorderColor(order, "white", "blue", "before"),
    ["white", "blue", "red", "green"]
  );
  assert.deepEqual(
    ranking.reorderColor(order, "blue", "green", "before"),
    ["red", "blue", "green", "white"]
  );
  assert.equal(ranking.clampTier(0), 1);
  assert.equal(ranking.clampTier(2), 2);
  assert.equal(ranking.clampTier(9), 3);
  assert.equal(ranking.clampTier(4), 3);
  assert.equal(ranking.clampTier(4, 2, true), ranking.REQUIRED_TIER);
});

test("ranking prioritizes the stronger high-priority color match", () => {
  const blueStrong = candidate("blue-strong", [
    { type: 1, num: 1, name: "速度", stars: 9, rarity: 3 },
    { type: 4, num: 20001, name: "顺时针○", stars: 9, rarity: 1 }
  ]);
  const lowerColors = candidate("lower-colors", [
    { type: 2, num: 31, name: "短距离", stars: 9, rarity: 2 },
    { type: 4, num: 20001, name: "顺时针○", stars: 9, rarity: 1 }
  ]);
  const result = ranking.rankCandidates([lowerColors, blueStrong], preferences);
  assert.equal(result[0].candidate.role_id, "blue-strong");
  assert.ok(result[0].score > result[1].score);
});

test("ordinary blue and red shortfalls earn progress but never satisfy either missing threshold", () => {
  const targets = {
    colorOrder: ["blue", "red", "green", "white"],
    desiredFactors: [
      { type: 1, num: 1, name: "速度", tier: 1, minStars: 7, minSelfStars: 2, colorId: "blue" },
      { type: 2, num: 31, name: "短距离", tier: 1, minStars: 5, minSelfStars: 2, colorId: "red" }
    ]
  };
  const below = candidate("below", [
    { type: 1, num: 1, stars: 6, rarity: 3 },
    { type: 2, num: 31, stars: 6, rarity: 1 }
  ]);
  const meets = candidate("meets", [
    { type: 1, num: 1, stars: 7, rarity: 2 },
    { type: 2, num: 31, stars: 5, rarity: 2 }
  ]);
  const belowScore = ranking.scoreCandidate(below, targets);
  const meetsScore = ranking.scoreCandidate(meets, targets);
  assert.equal(belowScore.satisfiedCount, 0);
  assert.equal(belowScore.shortfalls.length, 2);
  assert.equal(belowScore.breakdown.blue.score, 55.5);
  assert.equal(belowScore.breakdown.red.score, 50.9);
  assert.equal(meetsScore.satisfiedCount, 2);
  assert.equal(meetsScore.breakdown.blue.score, 98.9);
  assert.equal(meetsScore.breakdown.red.score, 97.8);
});

test("a tie between ordinary scores uses the first color before wins and ids", () => {
  const prefs = {
    colorOrder: ["blue", "green", "red", "white"],
    desiredFactors: [{ type: 1, num: 1 }, { type: 2, num: 31 }]
  };
  // Two extra blue stars at weight 5 balance five red stars at weight 2.
  const strongerBlue = candidate("b", [{ type: 1, num: 1, stars: 4 }, { type: 2, num: 31, stars: 1 }], 5);
  const strongerRed = candidate("a", [{ type: 1, num: 1, stars: 2 }, { type: 2, num: 31, stars: 6 }], 30);
  const ranked = ranking.rankCandidates([strongerRed, strongerBlue], prefs);
  assert.deepEqual(ranked.map(r => r.score), [95.3, 95.3]);
  assert.equal(ranked[0].candidate, strongerBlue);
});

test("equal required-only scores use the user-selected color order before wins and ids", () => {
  const tiePreferences = {
    colorOrder: ["blue", "red", "green", "white"],
    desiredFactors: [
      { type: 1, num: 1, name: "速度", tier: ranking.REQUIRED_TIER, minStars: 7, minSelfStars: 2 },
      { type: 2, num: 31, name: "短距离", tier: ranking.REQUIRED_TIER, minStars: 5, minSelfStars: 2 }
    ]
  };
  const blueBetter = candidate("999", [
    { type: 1, num: 1, stars: 9, rarity: 3 },
    { type: 2, num: 31, stars: 5, rarity: 2 }
  ], 1);
  const redBetter = candidate("111", [
    { type: 1, num: 1, stars: 7, rarity: 2 },
    { type: 2, num: 31, stars: 9, rarity: 3 }
  ], 99);

  const blueFirst = ranking.rankCandidates([redBetter, blueBetter], tiePreferences);
  const redFirst = ranking.rankCandidates([blueBetter, redBetter], {
    ...tiePreferences,
    colorOrder: ["red", "blue", "green", "white"]
  });

  assert.equal(blueFirst[0].score, 100);
  assert.equal(blueFirst[1].score, 100);
  assert.equal(blueFirst[0].candidate.role_id, "999");
  assert.equal(redFirst[0].candidate.role_id, "111");
});

test("required factors are hard thresholds and outweigh higher-color P1 factors", () => {
  const requiredPreferences = {
    colorOrder: ["blue", "red", "green", "white"],
    desiredFactors: [
      { type: 2, num: 34, name: "泥地", tier: ranking.REQUIRED_TIER, minStars: 1, minSelfStars: 0, colorId: "red" },
      { type: 1, num: 1, name: "速度", tier: 1, minStars: 9, minSelfStars: 3, colorId: "blue" }
    ]
  };
  const requiredOnly = candidate("required", [{ type: 2, num: 34, stars: 1, rarity: 0 }]);
  const p1Only = candidate("p1", [{ type: 1, num: 1, stars: 9, rarity: 3 }]);
  const requiredBelow = candidate("required-below", [{ type: 2, num: 34, stars: 0, rarity: 0 }]);
  const ranked = ranking.rankCandidates([p1Only, requiredOnly], requiredPreferences);
  const belowScore = ranking.scoreCandidate(requiredBelow, requiredPreferences);

  assert.equal(ranked[0].candidate.role_id, "required");
  assert.equal(ranked[0].requiredSatisfiedCount, 1);
  assert.equal(ranked[0].requiredRequestedCount, 1);
  assert.equal(belowScore.requiredSatisfiedCount, 0);
  assert.equal(belowScore.matchedCount, 0);
  assert.equal(belowScore.misses.length, 2);
});

test("blue, red, green, and white factors all preserve the required tier", () => {
  const desiredFactors = [
    { type: 1, num: 1, name: "速度", tier: ranking.REQUIRED_TIER, minStars: 1, minSelfStars: 0, colorId: "blue" },
    { type: 2, num: 34, name: "泥地", tier: ranking.REQUIRED_TIER, minStars: 1, minSelfStars: 0, colorId: "red" },
    { type: 3, num: 101, name: "固有", tier: ranking.REQUIRED_TIER, minStars: 1, minSelfStars: 0, colorId: "green" },
    { type: 4, num: 201, name: "技能", tier: ranking.REQUIRED_TIER, minStars: 1, minSelfStars: 0, colorId: "white" }
  ];
  const scored = ranking.scoreCandidate(candidate("all", desiredFactors.map((factor) => ({
    type: factor.type,
    num: factor.num,
    stars: 1,
    rarity: 0
  }))), { colorOrder: ["blue", "red", "green", "white"], desiredFactors });

  assert.equal(scored.requiredRequestedCount, 4);
  assert.equal(scored.requiredSatisfiedCount, 4);
  assert.ok(scored.matches.every((match) => match.tier === ranking.REQUIRED_TIER));
});

test("a shared required red factor cannot dilute the ordinary red preference", () => {
  const mile = { type: 2, num: 31, name: "英里", tier: 1, minStars: 6 };
  const mud = { type: 2, num: 34, name: "泥地", tier: ranking.REQUIRED_TIER, minStars: 1 };
  const slipstream = { type: 4, num: 201, name: "尾流", tier: 3, minStars: 1 };
  const pool = [
    candidate("B", [{ ...mud, stars: 1 }, { ...slipstream, stars: 1 }]),
    candidate("A", [{ ...mud, stars: 1 }, { ...mile, stars: 6, rarity: 3 }])
  ];
  for (const desiredFactors of [[mile, slipstream], [mile, slipstream, mud]]) {
    const ranked = ranking.rankCandidates(pool, { desiredFactors });
    assert.deepEqual(ranked.map(row => [row.candidate.role_id, row.score]), [["A", 75.3], ["B", 21.2]]);
    assert.equal(ranked[1].breakdown.red.score, 0);
  }
});

test("required-only colors do not consume ordinary score or decide ordinary ties", () => {
  const mud = { type: 2, num: 34, tier: ranking.REQUIRED_TIER, minStars: 1 };
  const speed = { type: 1, num: 1, tier: 1, minStars: 6 };
  const prefs = { colorOrder: ["red", "blue", "white", "green"], desiredFactors: [mud, speed] };
  const ranked = ranking.rankCandidates([
    candidate("extra-mud", [{ ...mud, stars: 6 }, { ...speed, stars: 6 }]),
    candidate("extra-speed", [{ ...mud, stars: 1 }, { ...speed, stars: 9, rarity: 3 }]),
    candidate("no-mud", [{ ...speed, stars: 9, rarity: 3 }]),
    candidate("only-mud", [{ ...mud, stars: 1 }])
  ], prefs);
  assert.deepEqual(ranked.map(row => [row.candidate.role_id, row.score]), [
    ["extra-speed", 98.5], ["extra-mud", 96.9], ["only-mud", 0], ["no-mud", 98.5]
  ]);
  assert.equal(ranked[0].breakdown.red.weight, 0);
});

test("required-only searches use the share of satisfied requirements across all colors", () => {
  const desiredFactors = [1, 2, 2].map((type, num) => ({
    type, num, tier: ranking.REQUIRED_TIER, minStars: 1
  }));
  const pool = [0, 1, 2, 3].map(n => candidate(String(n),
    desiredFactors.slice(0, n).map(factor => ({ ...factor, stars: 1 }))));
  assert.deepEqual(ranking.rankCandidates(pool, { desiredFactors }).map(row => row.score), [100, 66.7, 33.3, 0]);
  assert.equal(ranking.scoreCandidate(candidate("empty", []), {}).score, 0);
});

test("closer blue and red shortfalls get partial points only for ordinary preferences", () => {
  for (const type of [1, 2]) {
    for (const tier of [1, ranking.REQUIRED_TIER]) {
      const target = { type, num: 1, minStars: 7, minSelfStars: 3, tier };
      const ranked = ranking.rankCandidates([
        candidate("missing", [], 200),
        candidate("short-self", [{ ...target, stars: 7, rarity: 1 }], 100),
        candidate("short-family", [{ ...target, stars: 6, rarity: 3 }]),
        candidate("met", [{ ...target, stars: 7, rarity: 3 }])
      ], { desiredFactors: [target] });
      assert.deepEqual(ranked.map(row => row.candidate.role_id), ["met", "short-family", "short-self", "missing"]);
      assert.deepEqual(ranked.map(row => row.satisfiedCount), [1, 0, 0, 0]);
      assert.deepEqual(ranked.map(row => row.score), tier === ranking.REQUIRED_TIER
        ? [100, 0, 0, 0] : [97.4, 54.7, 45.8, 0]);
    }
  }
});

test("green and white keep partial progress on requested thresholds and differ after passing", () => {
  for (const type of [3, 4]) {
    const factor = { type, num: 1, tier: 1 };
    const score = (minStars, minSelfStars, stars, rarity) => ranking.scoreCandidate(
      candidate("x", [{ ...factor, stars, rarity }]),
      { desiredFactors: [{ ...factor, minStars, minSelfStars }] }
    ).baseScore;
    assert.equal(score(9, 0, 1, 0), 7.8);
    assert.equal(score(9, 0, 1, 1), 7.8);
    assert.equal(score(9, 0, 6, 1), 46.7);
    assert.equal(score(6, 2, 3, 2), 52.5);
    assert.equal(score(1, 0, 1, 0), type === 3 ? 74.8 : 96.4);
    assert.equal(score(1, 0, 9, 3), 100);
  }
});

test("category normalization prevents a long white wishlist from multiplying its color weight", () => {
  const desiredFactors = [
    { type: 1, num: 1, name: "速度", tier: 1, minSelfStars: 1, colorId: "blue" },
    ...Array.from({ length: 8 }, (_, index) => ({
      type: 4,
      num: 20_000 + index,
      name: `白因子${index}`,
      tier: 1,
      minSelfStars: 1,
      colorId: "white"
    }))
  ];
  const blue = candidate("blue", [{ type: 1, num: 1, stars: 9, rarity: 1 }]);
  const whites = candidate("whites", Array.from({ length: 8 }, (_, index) => ({
    type: 4,
    num: 20_000 + index,
    stars: 9,
    rarity: 1
  })));
  const result = ranking.rankCandidates([whites, blue], {
    colorOrder: ["blue", "red", "green", "white"],
    desiredFactors
  });
  assert.equal(result[0].candidate.role_id, "blue");
});

test("ordinary blue and red soft scores rise until the threshold, required scores stay binary", () => {
  for (const type of [1, 2]) {
    const desired = { type, num: 1, minStars: 9 };
    const scores = tier => Array.from({ length: 10 }, (_, stars) => {
      const item = candidate("one", [{ type, num: 1, stars, rarity: Math.min(3, stars) }]);
      return ranking.scoreCandidate(item, { desiredFactors: [{ ...desired, tier }] }).score;
    });
    const ordinary = scores(3);
    assert.equal(ordinary[0], 0);
    assert.ok(ordinary.slice(1).every((value, i) => value > ordinary[i]));
    assert.equal(ordinary[8], 53.7);
    assert.equal(ordinary[9], 98.5);
    assert.deepEqual(scores(4), [...Array(9).fill(0), 100]);
  }
});

test("green prefers a passing main factor to ancestors and preserves the next self level", () => {
  const green = { type: 3, num: 1 };
  const make = (stars, rarity) => candidate(stars + "/" + rarity, [{ ...green, stars, rarity }], stars);
  const ancestors = make(3, 0), main = make(1, 1);
  const ordinary = { desiredFactors: [green] };
  assert.deepEqual(ranking.rankCandidates([ancestors, main], ordinary).map(r => r.score), [89.7, 75.2]);
  for (const tier of [1, 4]) {
    const prefs = { desiredFactors: [{ ...green, tier }] };
    const cards = [ancestors, main, make(7, 1), make(2, 2), make(8, 2), make(3, 3)];
    assert.deepEqual(ranking.rankCandidates(cards, prefs).map(r => r.candidate), cards.reverse());
    const threshold = { desiredFactors: [{ ...green, tier, minStars: 3 }] };
    assert.equal(ranking.rankCandidates([main, ancestors], threshold)[0].candidate, ancestors);
  }
});

test("blue, red and all white subtypes only prefer self stars when requested", () => {
  for (const type of [1, 2, 4, 5, 6]) {
    for (const tier of [2, 4]) {
      const target = { type, num: 1, tier, minStars: 3 };
      const ancestors = candidate("a", [{ ...target, stars: 3 }], 25);
      const main = candidate("b", [{ ...target, stars: 3, rarity: 3 }], 5);
      const cards = [main, ancestors];
      const ranked = ranking.rankCandidates(cards, { desiredFactors: [target] });
      assert.equal(ranked[0].score, ranked[1].score);
      assert.equal(ranked[0].candidate, ancestors);
      const self = ranking.rankCandidates(cards, { desiredFactors: [{ ...target, minSelfStars: 1 }] });
      assert.equal(self[0].candidate, main);
      assert.equal(self[1].satisfiedCount, 0);
      if (tier === 4) assert.equal(self[1].score, 0);
    }
  }
});

test("same-tier white coverage beats losing one target for higher stars, even for long guides", () => {
  for (const count of [10, 24, 29, 40, 80, 300]) {
    for (const tier of [1, 2, 3]) {
      const desiredFactors = Array.from({ length: count }, (_, num) => ({ type: 4 + num % 3, num, tier }));
      const full = candidate("full", desiredFactors.map(f => ({ ...f, stars: 1 })));
      const stars = count === 10 ? 6 : 9;
      const fewer = candidate("fewer", desiredFactors.slice(1).map(f => ({ ...f, stars, rarity: 3 })), 40);
      const high = candidate("high", desiredFactors.map(f => ({ ...f, stars, rarity: 3 })));
      const ranked = ranking.rankCandidates([fewer, full, high], { desiredFactors });
      assert.deepEqual(ranked.map(r => r.candidate.role_id), ["high", "full", "fewer"]);
      if (count === 10) assert.deepEqual(ranked.slice(1).map(r => r.score), [95.6, 88.2]);
    }
  }
});

test("color weights follow the player's order, independently of tiers inside single-item colors", () => {
  const blue = { type: 1, num: 1, tier: 3 };
  const red = { type: 2, num: 1, tier: 1 };
  const desiredFactors = [blue, red, { type: 3, num: 1 }, { type: 4, num: 1 }];
  const cards = [blue, red].map(f => candidate(f.type, [{ ...f, stars: 9, rarity: 3 }]));
  for (const first of ["blue", "red"]) {
    const [top, next] = ranking.rankCandidates(cards, { desiredFactors, colorOrder: [first] });
    assert.equal(top.candidate, cards[first === "blue" ? 0 : 1]);
    assert.deepEqual(Object.values(top.breakdown).map(b => b.weight), [5, 3.5, 2, 1]);
    assert.equal(top.baseScore, 43.5);
    assert.equal(next.baseScore, 30.4);
    assert.ok(top.score > next.score);
  }
});

const generalSkills = [
  [20161, "翘尾巴", 2], [20051, "最后冲刺", 2], [21009, "比赛的真谛·耐", 2], [20166, "游戏到此为止！", 2],
  [20033, "弯道能手○", 1.5], [20036, "直线能手", 1.5], [20255, "快速", 1.5]
];

function extraWhites() {
  return [30, 10, 3].flatMap((count, i) => Array.from({ length: count }, (_, j) => ({
    type: i + 4, num: 10000 + j, stars: i === 2 ? 6 : 4, rarity: 2,
    name: i === 0 ? generalSkills[j]?.[1] : undefined
  })));
}

test("general skill weights apply to both distinct count and stars before saturation", () => {
  const speed = { type: 1, num: 1, stars: 9 };
  const score = (...skills) => ranking.scoreCandidate(candidate("one", [speed, ...skills]), { desiredFactors: [speed] });
  for (const [num, name, weight] of generalSkills) {
    const expected = 0.45 * (0.65 * weight / (10 + weight) + 0.35 * 3 * weight / (20 + 3 * weight));
    for (const identity of [{ name, num: 99999 }, { factor_name: name, num: 99999 }, { num }, { num: String(num) }]) {
      const skill = { type: 4, ...identity, stars: 3 };
      const row = score({ ...skill, stars: 1 }, skill, { ...skill, stars: 2 });
      assert.ok(Math.abs(row.whiteBaseQuality - expected) < 1e-12, name);
      assert.equal(row.baseScore, 100);
      assert.equal(row.whiteBaseWeight, 0.015);
      assert.equal(row.matchedCount, 1);
    }
  }
});

test("only exact skill names qualify, without changing other whites or the selected target score", () => {
  const quality = (name, type = 4) => {
    const skill = { type, num: 21009, name, stars: 3 };
    const item = ranking.scoreCandidate(candidate("one", [skill]), { desiredFactors: [skill] });
    assert.equal(item.baseScore, 97.3);
    return item.whiteBaseQuality;
  };
  const ordinary = quality("打基础");
  for (const name of ["比赛的真谛·耐+", "比赛的真谛·心", "加快速度", "弯道能手", "游戏到此为止",
    "阳之庇佑", "回避失速优俊少女", "优俊少女爱好者"]) {
    assert.equal(quality(name), ordinary);
  }
  for (const type of [5, 6]) assert.equal(quality("最后冲刺", type), quality("其他", type));
  assert.ok(quality("翘尾巴") > quality("快速"));
  assert.ok(quality("快速") > ordinary);
});

test("equal counts and stars favor general skills, but required coverage and pass rates stay intact", () => {
  const mud = { type: 2, num: 34, minStars: 4, tier: 4, stars: 4 };
  const power = { type: 1, num: 3, minStars: 9, tier: 1, stars: 9 };
  const make = (name, stars, wins) => candidate(name, [{ ...mud, stars }, power, { type: 4, num: 777, name, stars: 3 }], wins);
  const rows = [make("打基础", 4, 40), make("快速", 4, 30), make("翘尾巴", 4, 20), make("最后冲刺", 3, 50)];
  const ranked = ranking.rankCandidates(rows, { desiredFactors: [mud, power] });
  assert.deepEqual(ranked.map(r => r.candidate.role_id), ["翘尾巴", "快速", "打基础", "最后冲刺"]);
  // These small differences round to one display value. Quality still breaks
  // the tie before wins once all chosen targets compare equally.
  assert.equal(ranked[0].score, ranked[2].score);
  assert.ok(ranked[0].whiteBaseQuality > ranked[1].whiteBaseQuality);
  assert.ok(ranked[1].whiteBaseQuality > ranked[2].whiteBaseQuality);
  assert.equal(ranked[0].score, ranking.scoreCandidate(make("翘尾巴", 9, 20), { desiredFactors: [mud, power] }).score);
  const required = ranking.rankCandidates(rows, { desiredFactors: [mud] });
  assert.deepEqual(required.map(r => r.score), [100, 100, 100, 0]);
  assert.equal(required[0].candidate.role_id, "翘尾巴");
});

test("white quality counts each positive family factor once, including selected ones", () => {
  const speed = { type: 1, num: 1, stars: 9 };
  const skill = { type: 4, num: 1, stars: 5 };
  const row = candidate("mixed", [
    speed, { ...skill, stars: 2 }, skill, { ...skill, type: "4", stars: 3 },
    { type: 6, num: 1, stars: 4 }, { type: 5, num: 1, stars: 2 },
    { type: 4, num: 2, stars: 0 }, { type: 7, num: 3, stars: 9 }
  ]);
  const expected = 0.40 * (0.5 / 2.5 + 0.5 * 4 / 8)
    + 0.45 * (0.65 / 11 + 0.35 * 5 / 25) + 0.15 * (0.6 / 5 + 0.4 * 2 / 10);
  for (const desiredFactors of [[speed], [skill], [speed, skill], [speed, { ...skill, tier: 4 }]]) {
    const result = ranking.scoreCandidate(row, { desiredFactors });
    assert.ok(Math.abs(result.whiteBaseQuality - expected) < 1e-12);
    assert.equal(result.whiteBaseWeight, 0.015);
  }
});

test("overall white quality separates equal targets without displacing required coverage", () => {
  const speed = { type: 1, num: 1, stars: 9, rarity: 3 };
  const mud = { type: 2, num: 2, stars: 1, tier: 4 };
  const thin = candidate("a", [speed, mud], 50);
  const rich = candidate("b", [speed, mud, ...extraWhites()]);
  const miss = candidate("c", [speed, ...extraWhites()]);
  const [better, other] = ranking.rankCandidates([thin, rich], { desiredFactors: [speed] });
  assert.equal(better.candidate, rich);
  assert.equal(other.score, 98.5);
  assert.equal(better.score, Math.round((98.5 + 1.5 * better.whiteBaseQuality) * 10) / 10);
  assert.ok(better.score > other.score && better.score <= 100);
  assert.equal(ranking.rankCandidates([miss, thin], { desiredFactors: [speed, mud] })[0].candidate, thin);
  const required = ranking.rankCandidates([thin, rich, miss], { desiredFactors: [{ ...speed, tier: 4 }, mud] });
  assert.deepEqual(required.map(item => item.score), [100, 100, 50]);
  assert.ok(required.every(item => item.whiteBaseWeight === 0));
  assert.equal(required[0].candidate, rich);
  const onlyRequiredHit = ranking.scoreCandidate(candidate("hit", [mud, ...extraWhites()]), { desiredFactors: [speed, mud] });
  assert.equal(onlyRequiredHit.baseScore, 0);
  assert.ok(onlyRequiredHit.score > 0 && onlyRequiredHit.score <= 1.5);
});

test("a long guide reserves a high-priority white step even with no tier-one targets", () => {
  const colors = [1, 2, 3].map(type => ({ type, num: 1, tier: 1, stars: 3, rarity: 3 }));
  const must = { type: 4, num: 100, tier: 4, stars: 1 };
  for (const tier of [1, 2]) {
    const skills = Array.from({ length: 20 }, (_, i) => ({
      type: 4, num: i, tier: i < 10 ? tier : tier + 1, stars: 2
    }));
    const prefs = { desiredFactors: [...colors, must, ...skills] };
    const full = candidate("full", prefs.desiredFactors);
    const bloated = candidate("bloated", [...colors, must, ...skills.slice(1), ...extraWhites()], 50);
    const [first, second] = ranking.rankCandidates([bloated, full], prefs);
    assert.equal(first.candidate, full);
    assert.ok(first.score > second.score);
    assert.ok(Math.abs(first.whiteBaseWeight - 0.45 / 11.5 * 3 / 40) < 1e-12);
  }
});

test("a mass of extra whites cannot use up the last margin for long guides or a passing green main", () => {
  const extras = extraWhites();
  for (const count of [20, 25, 29, 80, 300]) {
    const wanted = Array.from({ length: count }, (_, num) => ({ type: 4, num, tier: 1, stars: 1 }));
    const full = candidate("full", wanted);
    const padded = candidate("other", [...wanted.slice(1).map(f => ({ ...f, stars: 9, rarity: 3 })), ...extras]);
    assert.equal(ranking.rankCandidates([padded, full], { desiredFactors: wanted })[0].candidate, full);
  }
  const shared = [{ type: 1, num: 1, stars: 9 }, { type: 2, num: 2, stars: 9 },
    { type: 3, num: 3, stars: 3, rarity: 3, tier: 1 }, { type: 4, num: 4, stars: 1 }];
  const green = { type: 3, num: 5, tier: 3 };
  const main = candidate("main", [...shared, { ...green, stars: 1, rarity: 1 }]);
  const grandparents = candidate("other", [...shared, { ...green, stars: 6 }, ...extras]);
  const prefs = { desiredFactors: [...shared, green], colorOrder: ["blue", "red", "white", "green"] };
  assert.equal(ranking.rankCandidates([grandparents, main], prefs)[0].candidate, main);
});

test("query planner includes baseline, combined top six, and bounded single-factor discovery", () => {
  const many = {
    colorOrder: ["blue", "red", "green", "white"],
    desiredFactors: Array.from({ length: 20 }, (_, index) => ({
      type: 4,
      num: 30_000 + index,
      name: `因子${index}`,
      tier: (index % 3) + 1,
      minStars: (index % 9) + 1,
      minSelfStars: (index % 3) + 1,
      colorId: "white"
    }))
  };
  const plans = ranking.planQueries(many, 12);
  assert.equal(plans[0].id, "baseline");
  assert.equal(plans[1].id, "combined");
  assert.equal(plans[1].filters[0].values.length, 6);
  assert.equal(plans.filter((plan) => plan.id.startsWith("factor-")).length, 12);
});

test("required factors are discovered before P1, P2, and P3 across colors", () => {
  const plans = ranking.planQueries({
    colorOrder: ["blue", "red", "green", "white"],
    desiredFactors: [
      { type: 1, num: 40_001, name: "P1蓝", tier: 1, minStars: 1, minSelfStars: 0, colorId: "blue" },
      { type: 2, num: 40_004, name: "必需红", tier: ranking.REQUIRED_TIER, minStars: 1, minSelfStars: 0, colorId: "red" },
      { type: 3, num: 40_002, name: "P2绿", tier: 2, minStars: 1, minSelfStars: 0, colorId: "green" },
      { type: 4, num: 40_003, name: "P3白", tier: 3, minStars: 1, minSelfStars: 0, colorId: "white" }
    ]
  }, 12);
  assert.deepEqual(
    plans.filter((plan) => plan.id.startsWith("factor-")).map((plan) => plan.label),
    ["必需红", "P1蓝", "P2绿", "P3白"]
  );
});

test("factor filters preserve each selected 1-9 star threshold", () => {
  const filters = ranking.buildFactorFilters([
    { type: 1, num: 1, minStars: 9 },
    { type: 2, num: 31, minStars: 6 },
    { type: 2, num: 34, minStars: 3 }
  ]);
  assert.deepEqual(filters, [
    { type: 1, values: [{ num: 1, rarity: 9 }] },
    { type: 2, values: [{ num: 31, rarity: 6 }, { num: 34, rarity: 3 }] }
  ]);
  assert.equal(ranking.clampFactorStars(0), 1);
  assert.equal(ranking.clampFactorStars(12), 9);
});

test("every API filter group contains at most three green factors", () => {
  const greenFactors = Array.from({ length: 6 }, (_, index) => ({
    type: 3,
    num: 100_000 + index,
    name: `固有${index + 1}`,
    tier: 1,
    minStars: 9 - index,
    minSelfStars: 0,
    colorId: "green"
  }));
  const direct = ranking.buildFactorFilters(greenFactors, "discovery");
  assert.equal(ranking.MAX_GREEN_FACTORS_PER_QUERY, 3);
  assert.deepEqual(direct[0].values.map((value) => value.num), [100_000, 100_001, 100_002]);

  const plans = ranking.planQueries({
    colorOrder: ["green", "blue", "red", "white"],
    desiredFactors: greenFactors
  }, 12);
  for (const plan of plans) {
    const greenFilter = plan.filters.find((filter) => filter.type === 3);
    assert.ok(!greenFilter || greenFilter.values.length <= 3, `${plan.id} exceeded the green-factor limit`);
  }
  assert.equal(plans.filter((plan) => plan.id.startsWith("factor-")).length, 6);
});

test("self and discovery filters use the observed self_rarity encoding", () => {
  const factors = [
    { type: 1, num: 1, minStars: 9, minSelfStars: 1 },
    { type: 2, num: 31, minStars: 3, minSelfStars: 3 },
    { type: 4, num: 20001, minStars: 5, minSelfStars: 0 }
  ];
  assert.deepEqual(ranking.buildFactorFilters(factors, "self"), [
    { type: 1, values: [{ num: 1, self_rarity: 1 }] },
    { type: 2, values: [{ num: 31, self_rarity: 3 }] },
    { type: 4, values: [{ num: 20001, rarity: 5 }] }
  ]);
  assert.deepEqual(ranking.buildFactorFilters(factors, "discovery"), [
    { type: 1, values: [{ num: 1, rarity: 9 }] },
    { type: 2, values: [{ num: 31, self_rarity: 3 }] },
    { type: 4, values: [{ num: 20001, rarity: 5 }] }
  ]);
  assert.equal(ranking.clampSelfStars(0), 0);
  assert.equal(ranking.DEFAULT_SELF_STARS, 0);
  assert.equal(ranking.clampSelfStars(undefined), 0);
  assert.equal(ranking.clampSelfStars(8), 3);
});

test("zero self stars only requires the factor to exist in the family", () => {
  const familyOnly = candidate("family-only", [
    { type: 1, num: 1, name: "速度", stars: 7, rarity: 0 }
  ]);
  const [result] = ranking.rankCandidates([familyOnly], {
    colorOrder: ["blue", "red", "green", "white"],
    desiredFactors: [
      { type: 1, num: 1, name: "速度", tier: 1, minStars: 7, minSelfStars: 0, colorId: "blue" }
    ]
  });

  assert.equal(result.matches[0].selfStars, 0);
  assert.equal(result.matches[0].meetsSelfThreshold, true);
  assert.equal(result.matches[0].meetsThreshold, true);
  assert.equal(result.breakdown.blue.score, 98.9);
});

test("ranking requires family and self thresholds at the same time", () => {
  const familyBelow = candidate("family-below", [{ type: 1, num: 1, name: "速度", stars: 6, rarity: 3 }]);
  const selfBelow = candidate("self-below", [{ type: 1, num: 1, name: "速度", stars: 9, rarity: 1 }]);
  const meetsBoth = candidate("meets-both", [{ type: 1, num: 1, name: "速度", stars: 7, rarity: 2 }]);
  const result = ranking.rankCandidates([familyBelow, selfBelow, meetsBoth], {
    colorOrder: ["blue", "red", "green", "white"],
    desiredFactors: [{ type: 1, num: 1, name: "速度", tier: 1, minStars: 7, minSelfStars: 2 }]
  });
  assert.equal(result[0].candidate.role_id, "meets-both");
  assert.equal(result[0].satisfiedCount, 1);
  assert.equal(result[0].matches[0].meetsTotalThreshold, true);
  assert.equal(result[0].matches[0].meetsSelfThreshold, true);
  assert.ok(result.slice(1).every((item) => item.satisfiedCount === 0));
  assert.equal(result.find((item) => item.candidate.role_id === "family-below").shortfalls[0].meetsTotalThreshold, false);
  assert.equal(result.find((item) => item.candidate.role_id === "self-below").shortfalls[0].meetsSelfThreshold, false);
});

test("family and self star selections are minimum thresholds, not exact matches", () => {
  const aboveMinimum = candidate("above-minimum", [
    { type: 1, num: 1, name: "速度", stars: 9, rarity: 3 }
  ]);
  const [result] = ranking.rankCandidates([aboveMinimum], {
    colorOrder: ["blue", "red", "green", "white"],
    desiredFactors: [
      { type: 1, num: 1, name: "速度", tier: 1, minStars: 1, minSelfStars: 1 }
    ]
  });
  assert.equal(result.matches[0].stars, 9);
  assert.equal(result.matches[0].selfStars, 3);
  assert.equal(result.matches[0].meetsTotalThreshold, true);
  assert.equal(result.matches[0].meetsSelfThreshold, true);
  assert.equal(result.satisfiedCount, 1);
});

test("candidate summaries expose every factor color by default", () => {
  const source = candidate("factor-summary", [
    { type: 1, num: 1, name: "速度", total_rarity: 7, rarity: 2 },
    { type: 1, num: 2, name: "耐力", total_rarity: 5, rarity: 1 },
    { type: 2, num: 31, name: "英里", total_rarity: 9, rarity: 3 },
    { type: 3, num: 30001, name: "胜利的鼓动", total_rarity: 3, rarity: 1 },
    { type: 4, num: 20001, name: "顺时针○", total_rarity: 6, rarity: 2 },
    { type: 5, num: 50001, name: "中山大奖赛", total_rarity: 4, rarity: 1 },
    { type: 6, num: 60001, name: "URA剧本", total_rarity: 7, rarity: 3 }
  ]);

  assert.deepEqual(ranking.summarizeCandidateFactors(source), [
    { type: 1, num: 1, name: "速度", stars: 7, selfStars: 2, colorId: "blue", subtype: "属性" },
    { type: 1, num: 2, name: "耐力", stars: 5, selfStars: 1, colorId: "blue", subtype: "属性" },
    { type: 2, num: 31, name: "英里", stars: 9, selfStars: 3, colorId: "red", subtype: "适性" },
    { type: 3, num: 30001, name: "胜利的鼓动", stars: 3, selfStars: 1, colorId: "green", subtype: "固有技能" },
    { type: 4, num: 20001, name: "顺时针○", stars: 6, selfStars: 2, colorId: "white", subtype: "技能" },
    { type: 5, num: 50001, name: "中山大奖赛", stars: 4, selfStars: 1, colorId: "white", subtype: "比赛" },
    { type: 6, num: 60001, name: "URA剧本", stars: 7, selfStars: 3, colorId: "white", subtype: "剧本" }
  ]);
  assert.deepEqual(ranking.summarizeCandidateFactors(source, [1, 2]).map((factor) => factor.name), [
    "速度", "耐力", "英里"
  ]);
});

test("factor response flattener preserves the three white subtypes", () => {
  const factors = ranking.flattenFactorResponse([{ factor_groups: [
    { type: 4, factors: [{ type: 4, num: 1, name: "技能白" }] },
    { type: 5, factors: [{ type: 5, num: 2, name: "比赛白" }] },
    { type: 6, factors: [{ type: 6, num: 3, name: "剧本白" }] }
  ] }]);
  assert.deepEqual(factors.map((factor) => factor.subtype), ["技能", "比赛", "剧本"]);
  assert.ok(factors.every((factor) => factor.colorId === "white"));
});

test("live factor catalog shape exposes concrete blue and red choices", () => {
  const factors = ranking.flattenFactorResponse([{ factor_groups: [
    { type: 1, factors: [
      { type: 1, num: 1, name: "速度" },
      { type: 1, num: 2, name: "耐力" },
      { type: 1, num: 3, name: "力量" },
      { type: 1, num: 4, name: "毅力" },
      { type: 1, num: 5, name: "智力" }
    ] },
    { type: 2, factors: [
      { type: 2, num: 11, name: "草地" },
      { type: 2, num: 12, name: "泥地" },
      { type: 2, num: 31, name: "短距离" }
    ] }
  ] }]);
  assert.deepEqual(factors.filter((factor) => factor.colorId === "blue").map((factor) => factor.name), ["速度", "耐力", "力量", "毅力", "智力"]);
  assert.deepEqual(factors.filter((factor) => factor.colorId === "red").map((factor) => factor.name), ["草地", "泥地", "短距离"]);
});

test("hero card response flattener preserves selector fields", () => {
  const cards = ranking.flattenHeroCardResponse([
    { card_id: 1001, name: "特别周", rarity: 3, icon_url: "https://example.test/1001.png" },
    { card_id: 1002, card_name: "无声铃鹿", rarity: 2, avatar_url: "https://example.test/1002.png" }
  ]);
  assert.deepEqual(cards.map((card) => [card.card_id, card.name, card.rarity, card.icon_url]), [
    [1001, "特别周", 3, "https://example.test/1001.png"],
    [1002, "无声铃鹿", 2, "https://example.test/1002.png"]
  ]);
});

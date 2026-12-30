(function initRanking(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  } else {
    root.UmaSeedRanking = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function rankingFactory() {
  "use strict";

  const COLOR_DEFINITIONS = Object.freeze([
    { id: "blue", name: "蓝因子", types: [1] },
    { id: "red", name: "红因子", types: [2] },
    { id: "green", name: "绿因子", types: [3] },
    { id: "white", name: "白因子", types: [4, 5, 6] }
  ]);
  const DEFAULT_COLOR_ORDER = Object.freeze(COLOR_DEFINITIONS.map((item) => item.id));
  const COLOR_WEIGHTS = Object.freeze([5, 3.5, 2, 1]);
  const REQUIRED_TIER = 4;
  const TIER_WEIGHTS = Object.freeze({ 1: 9, 2: 3, 3: 1 });
  const WHITE_BASE_LIMIT = 0.015;
  // Exact toolbox skill names. Use the catalog number only for nameless records.
  const SKILL_WHITE_WEIGHTS = new Map();
  for (const [num, name, weight] of [
    [20161, "翘尾巴", 2],
    [20051, "最后冲刺", 2],
    [21009, "比赛的真谛·耐", 2],
    [20166, "游戏到此为止！", 2],
    [20033, "弯道能手○", 1.5],
    [20036, "直线能手", 1.5],
    [20255, "快速", 1.5]
  ]) {
    SKILL_WHITE_WEIGHTS.set(name, weight);
    SKILL_WHITE_WEIGHTS.set(num, weight);
  }
  const MIN_FACTOR_STARS = 1;
  const MAX_FACTOR_STARS = 9;
  const MIN_SELF_STARS = 0;
  const MAX_SELF_STARS = 3;
  const DEFAULT_SELF_STARS = 0;
  const MAX_GREEN_FACTORS_PER_QUERY = 3;
  const SEARCH_PAGE_SIZE = 20;
  const STANDARD_FACTOR_LIMIT = 12;
  const EXTRA_PAGES_PER_DEPTH = 3;
  const MAX_SEARCH_DEPTH = 15;
  function qualityPageLimit(depth) {
    return depth * EXTRA_PAGES_PER_DEPTH + Math.max(0, depth - 3);
  }
  const TYPE_TO_COLOR = new Map(
    COLOR_DEFINITIONS.flatMap((definition) =>
      definition.types.map((type) => [type, definition.id])
    )
  );
  const TYPE_NAMES = Object.freeze({
    1: "属性",
    2: "适性",
    3: "固有技能",
    4: "技能",
    5: "比赛",
    6: "剧本"
  });

  function toFiniteNumber(value, fallback = 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }

  function factorKey(type, num) {
    return `${Number(type)}:${String(num)}`;
  }

  function clampFactorStars(value, fallback = MIN_FACTOR_STARS) {
    return Math.min(
      MAX_FACTOR_STARS,
      Math.max(MIN_FACTOR_STARS, Math.trunc(toFiniteNumber(value, fallback)))
    );
  }

  function clampSelfStars(value, fallback = DEFAULT_SELF_STARS) {
    return Math.min(
      MAX_SELF_STARS,
      Math.max(MIN_SELF_STARS, Math.trunc(toFiniteNumber(value, fallback)))
    );
  }

  function clampMinWinRaceCount(value, fallback = 0) {
    if (typeof value === "string") {
      const digits = value.trim();
      if (!/^\d*$/.test(digits)) return fallback;
      value = Number(digits);
    }
    return Number.isSafeInteger(value) && value >= 0 ? value : fallback;
  }

  function clampTier(value, fallback = 2, allowRequired = false) {
    const parsed = Math.trunc(toFiniteNumber(value, fallback));
    if (allowRequired && parsed === REQUIRED_TIER) return REQUIRED_TIER;
    return Math.min(3, Math.max(1, parsed));
  }

  function tierPriorityRank(tier) {
    return Number(tier) === REQUIRED_TIER ? 0 : clampTier(tier) ;
  }

  function candidateFactorNumber(factor) {
    return factor && (factor.num ?? factor.factor_num ?? factor.factor_id);
  }

  function candidateFactorStars(factor) {
    if (!factor) return 0;
    return Math.max(
      0,
      toFiniteNumber(factor.total_rarity, toFiniteNumber(factor.rarity, 0))
    );
  }

  function candidateFactorSelfStars(factor) {
    return factor ? Math.max(0, toFiniteNumber(factor.rarity, 0)) : 0;
  }

  function normalizeColorOrder(order) {
    const unique = [];
    for (const color of Array.isArray(order) ? order : []) {
      if (DEFAULT_COLOR_ORDER.includes(color) && !unique.includes(color)) {
        unique.push(color);
      }
    }
    for (const color of DEFAULT_COLOR_ORDER) {
      if (!unique.includes(color)) unique.push(color);
    }
    return unique;
  }

  function reorderColor(order, source, target, placement = "before") {
    const normalized = normalizeColorOrder(order);
    if (!normalized.includes(source) || !normalized.includes(target) || source === target) {
      return normalized;
    }
    const next = normalized.filter((colorId) => colorId !== source);
    const targetIndex = next.indexOf(target);
    const insertionIndex = targetIndex + (placement === "after" ? 1 : 0);
    next.splice(insertionIndex, 0, source);
    return normalizeColorOrder(next);
  }

  function normalizedPreference(raw) {
    const type = Number(raw.type);
    const colorId = TYPE_TO_COLOR.get(type);
    return {
      type,
      num: raw.num,
      name: String(raw.name || raw.num || "未命名因子"),
      tier: clampTier(raw.tier, 2, true),
      minStars: clampFactorStars(raw.minStars),
      minSelfStars: clampSelfStars(raw.minSelfStars),
      colorId,
      subtype: TYPE_NAMES[type] || "其他",
      virtualGold: raw.virtualGold === true,
      lowerSkillName: raw.lowerSkillName ? String(raw.lowerSkillName) : ""
    };
  }

  function indexCandidateFactors(candidate) {
    const factors = candidate?.hero_card?.factors;
    const indexed = new Map();
    for (const factor of Array.isArray(factors) ? factors : []) {
      const type = Number(factor.type);
      const num = candidateFactorNumber(factor);
      if (!Number.isFinite(type) || num === undefined || num === null) continue;
      const key = factorKey(type, num);
      const prior = indexed.get(key);
      if (!prior || candidateFactorStars(factor) > candidateFactorStars(prior)) {
        indexed.set(key, factor);
      }
    }
    return indexed;
  }

  function summarizeCandidateFactors(candidate, includedTypes = [...TYPE_TO_COLOR.keys()]) {
    const allowedTypes = new Set(
      (Array.isArray(includedTypes) ? includedTypes : [includedTypes])
        .map(Number)
        .filter(Number.isFinite)
    );
    return [...indexCandidateFactors(candidate).values()]
      .filter((factor) => allowedTypes.has(Number(factor.type)))
      .map((factor) => {
        const type = Number(factor.type);
        const num = candidateFactorNumber(factor);
        return {
          type,
          num,
          name: String(factor.name || factor.factor_name || num || "未命名因子"),
          stars: candidateFactorStars(factor),
          selfStars: candidateFactorSelfStars(factor),
          colorId: TYPE_TO_COLOR.get(type),
          subtype: TYPE_NAMES[type] || "其他"
        };
      });
  }

  function saturation(value, half) {
    return value / (value + half);
  }

  function whiteBaseQuality(indexed) {
    let skills = 0, skillStars = 0, races = 0, raceStars = 0, scenarios = 0, scenarioStars = 0;
    for (const factor of indexed.values()) {
      const type = Number(factor.type);
      if (type !== 4 && type !== 5 && type !== 6) continue;
      const stars = candidateFactorStars(factor);
      if (!stars) continue;
      if (type === 4) {
        const key = factor.name || factor.factor_name || Number(candidateFactorNumber(factor));
        const weight = SKILL_WHITE_WEIGHTS.get(key) ?? 1;
        skills += weight;
        skillStars += stars * weight;
      }
      if (type === 5) { races++; raceStars += stars; }
      if (type === 6) { scenarios++; scenarioStars += stars; }
    }
    return 0.40 * (0.50 * saturation(scenarios, 1.5) + 0.50 * saturation(scenarioStars, 4))
      + 0.45 * (0.65 * saturation(skills, 10) + 0.35 * saturation(skillStars, 20))
      + 0.15 * (0.60 * saturation(races, 4) + 0.40 * saturation(raceStars, 8));
  }

  function whiteStarBonus(count) {
    return Math.min(0.04, 1 / count);
  }

  function ordinaryFactorStrength(preference, stars, selfStars, meetsThreshold, whiteTierSize) {
    if (!stars) return 0;
    const { colorId, minStars, minSelfStars } = preference;
    if (meetsThreshold) {
      const family = Math.min(stars, MAX_FACTOR_STARS) / MAX_FACTOR_STARS;
      if (colorId === "green") {
        if (!selfStars) return 0.74 + 0.07 * family;
        const self = Math.min(selfStars, MAX_SELF_STARS);
        // The two grandparents can add at most six stars. Even inconsistent
        // totals must not let a lower self level overtake a higher one.
        const total = Math.min(stars, self + 2 * MAX_SELF_STARS);
        return 0.88 + 0.08 * self / MAX_SELF_STARS + 0.04 * total / MAX_FACTOR_STARS;
      }
      if (colorId === "white") {
        // All star bonuses in one tier together are worth less than one
        // missing target, even when a long guide puts 30+ skills in that tier.
        const bonus = whiteStarBonus(whiteTierSize[preference.tier]);
        return 1 - bonus * (1 - family);
      }
      return 0.95 + 0.05 * family;
    }
    const family = Math.min(stars / minStars, 1);
    const self = minSelfStars ? Math.min(selfStars / minSelfStars, 1) : family;
    if (colorId === "blue" || colorId === "red") {
      const progress = minSelfStars ? 0.7 * family + 0.3 * self : family;
      return 0.65 * progress ** 1.5;
    }
    return 0.7 * (family + self) / 2;
  }

  function emptyTierStats() {
    return { requested: 0, satisfied: 0, matched: 0, starGap: 0, weightedTotalStars: 0, weightedSelfStars: 0 };
  }

  function prepareScoring(preferences) {
    const colorOrder = normalizeColorOrder(preferences?.colorOrder);
    const desired = (preferences?.desiredFactors || [])
      .map(normalizedPreference)
      .filter((item) => item.colorId);
    const whiteTierSize = [0, 0, 0, 0];
    for (const item of desired) {
      if (item.colorId === "white" && item.tier !== REQUIRED_TIER) whiteTierSize[item.tier]++;
    }
    let activeColorWeight = 0;
    const groups = colorOrder.map((colorId, index) => {
      const group = desired.filter(item => item.colorId === colorId);
      const available = group.reduce((sum, item) => sum + (TIER_WEIGHTS[item.tier] || 0), 0);
      const weight = available ? COLOR_WEIGHTS[index] : 0;
      activeColorWeight += weight;
      return { colorId, group, keys: group.map(f => factorKey(f.type, f.num)), weight, available };
    }).filter(entry => entry.group.length);
    let whiteBaseWeight = activeColorWeight ? WHITE_BASE_LIMIT : 0;
    for (const { colorId, group, weight, available } of groups) {
      if (!weight) continue;
      const unit = weight / activeColorWeight / available;
      if (colorId === "white") {
        const tier = whiteTierSize.findIndex(count => count > 0);
        const count = whiteTierSize[tier];
        const step = unit * TIER_WEIGHTS[tier];
        // Leave room for the existing star bonus too. On long lists a missing
        // item can already recover most of a step through the other 9-star hits.
        const gap = 1 - count * whiteStarBonus(count) * (1 - 1 / MAX_FACTOR_STARS);
        whiteBaseWeight = Math.min(whiteBaseWeight, step * 0.45, step * gap * (1 - WHITE_BASE_LIMIT));
      }
      if (colorId === "green") {
        // Even a low-weight green target must favor a passing main 1★ over
        // two ancestors alone (a strength difference of at least 0.124).
        for (const item of group) {
          if (item.tier === REQUIRED_TIER || item.minSelfStars) continue;
          whiteBaseWeight = Math.min(whiteBaseWeight, unit * TIER_WEIGHTS[item.tier] * 0.12);
        }
      }
    }
    return { groups, requestedCount: desired.length, whiteTierSize, activeColorWeight, whiteBaseWeight };
  }

  function scoreCandidate(candidate, preferences) {
    return scorePrepared(candidate, prepareScoring(preferences), true);
  }

  // One search uses a fixed preference snapshot. An updated record for the
  // same role is a different object and must get its own score.
  function createSearchScorer(preferences) {
    const prepared = prepareScoring(preferences);
    const summaries = new WeakMap();
    return {
      summary(candidate) {
        let item = summaries.get(candidate);
        if (!item) {
          item = scorePrepared(candidate, prepared, false);
          summaries.set(candidate, item);
        }
        return item;
      },
      details(candidate) {
        return scorePrepared(candidate, prepared, true);
      }
    };
  }

  function scorePrepared(candidate, prepared, detailed) {
    const candidateFactors = indexCandidateFactors(candidate);
    const breakdown = {};
    const matches = detailed ? [] : null;
    const misses = detailed ? [] : null;
    const shortfalls = detailed ? [] : null;
    let matchedCount = 0;
    const satisfied = [];
    let weightedScore = 0;
    const { activeColorWeight, whiteBaseWeight } = prepared;
    let requiredRequestedCount = 0;
    let requiredSatisfiedCount = 0;

    for (const { colorId, group, keys, weight, available } of prepared.groups) {
      let earned = 0;
      const ordinary = emptyTierStats();
      const required = emptyTierStats();
      const trackStarGap = colorId === "blue" || colorId === "red";
      let totalSatisfied = 0;
      let selfSatisfied = 0;

      for (let i = 0; i < group.length; i++) {
        const preference = group[i];
        const isRequired = preference.tier === REQUIRED_TIER;
        const tierWeight = isRequired ? 1 : TIER_WEIGHTS[preference.tier];
        const stats = isRequired ? required : ordinary;
        const actual = candidateFactors.get(keys[i]);
        const stars = candidateFactorStars(actual);
        const selfStars = candidateFactorSelfStars(actual);
        const meetsTotalThreshold = Boolean(actual) && stars >= preference.minStars;
        const meetsSelfThreshold = Boolean(actual) && selfStars >= preference.minSelfStars;
        const meetsThreshold = meetsTotalThreshold && meetsSelfThreshold;
        stats.requested += 1;
        if (meetsThreshold) stats.satisfied += 1;
        if (meetsTotalThreshold) totalSatisfied += 1;
        if (selfStars >= preference.minSelfStars) selfSatisfied += 1;
        if (trackStarGap && !meetsThreshold) {
          // Self stars also count toward the family total. Don't charge the same gap twice.
          stats.starGap += tierWeight * Math.max(preference.minStars - stars, preference.minSelfStars - selfStars);
        }
        if (!isRequired) {
          earned += tierWeight * ordinaryFactorStrength(preference, stars, selfStars, meetsThreshold, prepared.whiteTierSize);
        }
        stats.weightedTotalStars += tierWeight * stars;
        if (colorId === "green" || preference.minSelfStars) stats.weightedSelfStars += tierWeight * selfStars;
        if (stars > 0) {
          stats.matched += 1;
          matchedCount++;
          if (!detailed) {
            if (meetsThreshold) satisfied.push(preference);
            continue;
          }
          const match = {
            ...preference,
            stars,
            selfStars,
            meetsTotalThreshold,
            meetsSelfThreshold,
            meetsThreshold
          };
          matches.push(match);
          if (meetsThreshold) satisfied.push(match);
          else shortfalls.push(match);
        } else if (detailed) {
          misses.push(preference);
        }
      }

      requiredRequestedCount += required.requested;
      requiredSatisfiedCount += required.satisfied;
      // A required-only color has a displayable pass rate but no preference weight.
      const groupFraction = available ? earned / available : required.satisfied / required.requested;
      weightedScore += groupFraction * weight;
      breakdown[colorId] = {
        score: Math.round(groupFraction * 1000) / 10,
        ordinary,
        required,
        matched: ordinary.matched + required.matched,
        satisfied: ordinary.satisfied + required.satisfied,
        totalSatisfied,
        selfSatisfied,
        requested: group.length,
        weight
      };
    }

    const quality = whiteBaseQuality(candidateFactors);
    const baseScore = activeColorWeight ? weightedScore / activeColorWeight * 100
      : requiredRequestedCount ? requiredSatisfiedCount / requiredRequestedCount * 100 : 0;
    const score = matchedCount ? baseScore * (1 - whiteBaseWeight) + 100 * quality * whiteBaseWeight : 0;
    return {
      candidate,
      baseScore: Math.round(baseScore * 10) / 10,
      whiteBaseWeight,
      whiteBaseQuality: quality,
      score: Math.round(score * 10) / 10,
      breakdown,
      matches,
      misses,
      shortfalls,
      satisfied,
      matchedCount,
      satisfiedCount: satisfied.length,
      requestedCount: prepared.requestedCount,
      requiredSatisfiedCount,
      requiredRequestedCount
    };
  }

  function rankCandidates(candidates, preferences) {
    const scorer = createSearchScorer(preferences);
    const scores = (Array.isArray(candidates) ? candidates : []).map(scorer.details);
    return sortScores(scores, preferences);
  }

  function compareScores(preferences) {
    const colorOrder = normalizeColorOrder(preferences?.colorOrder);
    return (left, right) => {
      // All candidates share the same set of requirements.
      if (right.requiredSatisfiedCount !== left.requiredSatisfiedCount) {
        return right.requiredSatisfiedCount - left.requiredSatisfiedCount;
      }
      if (right.score !== left.score) return right.score - left.score;
      // Extra stars on a shared requirement must not override ordinary preferences.
      for (const tierGroup of ["ordinary", "required"]) {
        for (const colorId of colorOrder) {
          const leftColor = left.breakdown[colorId];
          if (!leftColor?.[tierGroup].requested) continue;
          const rightColor = right.breakdown[colorId];
          const a = leftColor[tierGroup];
          const b = rightColor[tierGroup];
          const selfDelta = b.weightedSelfStars - a.weightedSelfStars;
          const familyDelta = b.weightedTotalStars - a.weightedTotalStars;
          const delta = (tierGroup === "ordinary" && rightColor.score - leftColor.score)
            || b.satisfied - a.satisfied
            || a.starGap - b.starGap
            || b.matched - a.matched
            || (colorId === "green" ? selfDelta || familyDelta : familyDelta || selfDelta);
          if (delta) return delta;
        }
      }
      if (right.satisfiedCount !== left.satisfiedCount) {
        return right.satisfiedCount - left.satisfiedCount;
      }
      if (right.matchedCount !== left.matchedCount) {
        return right.matchedCount - left.matchedCount;
      }
      if (left.matchedCount && right.whiteBaseQuality !== left.whiteBaseQuality) {
        return right.whiteBaseQuality - left.whiteBaseQuality;
      }
      const rightWins = toFiniteNumber(right.candidate?.hero_card?.win_race_count, 0);
      const leftWins = toFiniteNumber(left.candidate?.hero_card?.win_race_count, 0);
      if (rightWins !== leftWins) return rightWins - leftWins;
      return String(left.candidate?.role_id || "").localeCompare(
        String(right.candidate?.role_id || "")
      );
    };
  }

  function sortScores(scores, preferences) {
    return scores.sort(compareScores(preferences));
  }

  // Stable bounded selection for previews and feedback. Equal entries
  // follow earlier entries, just as in the full stable sort.
  function topScores(scores, preferences, limit) {
    const compare = compareScores(preferences);
    const top = [];
    for (const item of scores) {
      if (top.length === limit && compare(item, top[limit - 1]) >= 0) continue;
      let low = 0, high = top.length;
      while (low < high) {
        const mid = (low + high) >>> 1;
        if (compare(item, top[mid]) < 0) high = mid;
        else low = mid + 1;
      }
      top.splice(low, 0, item);
      if (top.length > limit) top.pop();
    }
    return top;
  }

  function factorFilterValue(factor, mode) {
    const totalStars = clampFactorStars(factor.minStars);
    const selfStars = clampSelfStars(factor.minSelfStars);
    if (mode === "self" && selfStars > 0) return { num: factor.num, self_rarity: selfStars };
    if (mode === "discovery" && selfStars / MAX_SELF_STARS >= totalStars / MAX_FACTOR_STARS) {
      return { num: factor.num, self_rarity: selfStars };
    }
    return { num: factor.num, rarity: totalStars };
  }

  function buildFactorFilters(factors, mode = "total") {
    const byType = new Map();
    for (const factor of factors) {
      const type = Number(factor.type);
      if (!byType.has(type)) byType.set(type, []);
      if (type === 3 && byType.get(type).length >= MAX_GREEN_FACTORS_PER_QUERY) continue;
      byType.get(type).push(factorFilterValue(factor, mode));
    }
    return [...byType.entries()].map(([type, values]) => ({ type, values }));
  }

  function planQueries(preferences, maxDiscoveryFactors = STANDARD_FACTOR_LIMIT) {
    const colorOrder = normalizeColorOrder(preferences?.colorOrder);
    const desired = (preferences?.desiredFactors || [])
      .map(normalizedPreference)
      .filter((item) => item.colorId)
      .sort((left, right) => {
        const requiredDelta = Number(left.tier !== REQUIRED_TIER) - Number(right.tier !== REQUIRED_TIER);
        if (requiredDelta) return requiredDelta;
        const colorDelta = colorOrder.indexOf(left.colorId) - colorOrder.indexOf(right.colorId);
        if (colorDelta) return colorDelta;
        const tierDelta = tierPriorityRank(left.tier) - tierPriorityRank(right.tier);
        if (tierDelta) return tierDelta;
        if (left.minStars !== right.minStars) return right.minStars - left.minStars;
        // Stable ties follow the user's selection/import order, independent of translations.
        return right.minSelfStars - left.minSelfStars;
      })
      .slice(0, Math.max(1, maxDiscoveryFactors));

    const plans = [{ id: "baseline", label: "默认推荐池", filters: [] }];
    if (!desired.length) return plans;

    const combined = desired.slice(0, 6);
    if (combined.length > 1) {
      plans.push({
        id: "combined",
        label: "高优先级组合",
        filters: buildFactorFilters(combined, "discovery")
      });
    }
    for (const factor of desired) {
      plans.push({
        id: `factor-${factorKey(factor.type, factor.num)}`,
        label: factor.name,
        factor,
        filters: buildFactorFilters([factor], "discovery")
      });
    }
    return plans;
  }

  function focusQuery(plans, preferences) {
    const singles = plans.filter(plan => plan.factor);
    const requiredCount = preferences.desiredFactors.filter(f => Number(f.tier) === REQUIRED_TIER).length;
    const size = Math.max(2, requiredCount);
    if (size > 6 || size >= singles.length) return null;
    const factors = singles.slice(0, size).map(plan => plan.factor);
    const filters = buildFactorFilters(factors, "discovery");
    // Never silently truncate a required set or reissue the original combined query.
    if (filters.reduce((n, group) => n + group.values.length, 0) !== size) return null;
    if (JSON.stringify(filters) === JSON.stringify(plans.find(p => p.id === "combined")?.filters)) return null;
    return { id: "focus", label: requiredCount >= 2 ? "必需因子组合" : "优先双因子组合", factors, filters };
  }

  function meetsFocus(candidate, factors) {
    const index = indexCandidateFactors(candidate);
    return factors.every(factor => {
      const actual = index.get(factorKey(factor.type, factor.num));
      return candidateFactorStars(actual) >= factor.minStars
        && candidateFactorSelfStars(actual) >= factor.minSelfStars;
    });
  }

  // A busy combination that mostly returns loose matches is poor evidence
  // for spending a page on a narrower set of criteria. Check only the fields
  // actually submitted, not the second threshold applied locally.
  function looseCombination(records, filters) {
    if (records.length < SEARCH_PAGE_SIZE) return false;
    const hits = records.filter(candidate => {
      const index = indexCandidateFactors(candidate);
      return filters.every(group => group.values.every(value => {
        const actual = index.get(factorKey(group.type, value.num));
        return value.self_rarity !== undefined
          ? candidateFactorSelfStars(actual) >= value.self_rarity
          : candidateFactorStars(actual) >= value.rarity;
      }));
    });
    return hits.length * 2 < records.length;
  }


  function queryGroup(plan) {
    return { plan, page: 0, hasNext: true, firstIds: new Set() };
  }

  // A full page can match one value of a type without matching all
  // submitted values. Don't assume that adding another value narrows it.
  function dilutedTypes(records, plan) {
    const types = new Set();
    for (const filter of plan.filters) {
      if (filter.values.length > 1 && looseCombination(records, [filter])) types.add(filter.type);
    }
    return types;
  }

  // Spend the second slot on a narrower intersection only when the key
  // pool was already plentiful and the first branch has room to narrow.
  function canNarrow(group, candidates, next, combined) {
    if (!group?.hasNext || group.firstIds.size < SEARCH_PAGE_SIZE || !next) return false;
    let hits = 0;
    let overlap = false;
    for (const id of group.firstIds) {
      const card = candidates.get(id);
      if (!meetsFocus(card, group.plan.factors)) continue;
      hits++;
      if (meetsFocus(card, [next])) overlap = true;
    }
    if (!overlap || hits * 2 < group.firstIds.size) return false;
    // If the original, more specific page already covers this intersection
    // in full, preserve the independent search for the second factor.
    const target = group.plan.factors.concat(next);
    return combined.firstIds.size < SEARCH_PAGE_SIZE ||
      [...combined.firstIds].some(id => !meetsFocus(candidates.get(id), target));
  }

  // Compare after every first page is in. A friend shared by several
  // queries is not an exclusive discovery of whichever query ran first.
  function planContinuations(groups, focus, candidates, preferences, scorer) {
    const singles = groups.filter(g => g.plan.factor);
    const companions = singles.filter(g => !focus.factors.includes(g.plan.factor));
    const counts = new Map();
    for (const g of groups) {
      for (const id of g.firstIds) counts.set(id, (counts.get(id) || 0) + 1);
    }
    const sources = companions.filter(g => g.hasNext).reverse().map(group => {
      const exclusive = [...group.firstIds].filter(id => counts.get(id) === 1);
      return { group, exclusive };
    });
    // Preserve the existing one-page key probe for short guides. Ties
    // prefer borrowing from the lowest priority single.
    sources.sort((a, b) => a.exclusive.length - b.exclusive.length);
    const fallback = { deferred: sources[0]?.group, loans: [] };
    if (companions.length < 4 || focus.factors.length >= 6 ||
        singles.some(g => !g.hasNext && focus.factors.includes(g.plan.factor))) return fallback;
    const eligible = sources.filter(({ group }) =>
      group.firstIds.size >= SEARCH_PAGE_SIZE && companions.indexOf(group) >= 2);
    if (eligible.length < 2) return fallback;

    const leaders = new Set(topScores(Array.from(candidates.values(), scorer.summary), preferences, 10)
      .map(r => String(r.candidate.role_id)));
    const weak = [];
    for (const { group, exclusive } of eligible) {
      if (exclusive.some(id => leaders.has(id))) continue;
      let hits = 0;
      for (const id of group.firstIds) {
        if (meetsFocus(candidates.get(id), focus.factors)) hits++;
      }
      // No more than four key matches per full page. The first two
      // companions keep their own continuations regardless of yield.
      if (hits * 5 <= group.firstIds.size) weak.push({ group, hits });
    }
    if (weak.length < 2) return fallback;
    weak.sort((a, b) => a.hits - b.hits);
    return { deferred: weak[0].group, loans: weak.slice(1, companions.length >= 6 ? 3 : 2).map(x => x.group) };
  }

  // Reuse the final comparator, but only rescore new or replaced records.
  // The front of the list guides exploration; it never changes the scoring rules.
  function qualityFeedback(preferences, scorer) {
    const scores = new Map();
    const times = new Map();
    function ingest({ records, fetchedAt }) {
      const added = new Set();
      for (const candidate of records) {
        const id = String(candidate?.role_id ?? "");
        if (!id || times.get(id) > fetchedAt) continue;
        if (!scores.has(id)) added.add(id);
        times.set(id, fetchedAt);
        scores.set(id, scorer.summary(candidate));
      }
      return added;
    }
    function front() {
      const eligible = [...scores.values()].filter(r => r.matchedCount && r.requiredSatisfiedCount === r.requiredRequestedCount);
      const top = topScores(eligible, preferences, 30);
      const positions = new Map();
      const coverage = new Map();
      top.forEach((r, index) => {
        positions.set(String(r.candidate.role_id), index);
        for (const f of r.satisfied) {
          const key = factorKey(f.type, f.num);
          coverage.set(key, (coverage.get(key) || 0) + 1);
        }
      });
      return { positions, coverage, leaders: top.slice(0, 3) };
    }
    return { scores, ingest, front };
  }

  // Plans already follow color and tier priority. Use coverage only to
  // distinguish equal priorities, preserving the original order for ties.
  function leastCovered(plans, coverage, rarity = new Map(), support = new Map()) {
    const first = plans[0]?.factor;
    let best = 0;
    let fewest = Infinity;
    for (const [i, { factor }] of plans.entries()) {
      if (factor.colorId !== first.colorId || factor.tier !== first.tier) break;
      const count = coverage.get(factorKey(factor.type, factor.num)) || 0;
      const prev = plans[best].factor;
      const evidence = (support.get(factor) || 0) - (support.get(prev) || 0);
      if (count < fewest || (count === fewest && (evidence > 0 ||
        (!evidence && rarity.get(factor) < rarity.get(prev))))) {
        best = i;
        fewest = count;
      }
    }
    return plans.splice(best, 1)[0];
  }

  function bestContinuation(active, positions) {
    for (const group of active) {
      group.top10 = group.top30 = 0;
      for (const id of group.lastHits) {
        const index = positions.get(id);
        if (index < 10) group.top10++;
        if (index < 30) group.top30++;
      }
    }
    active.sort((a, b) => b.top10 - a.top10 || b.top30 - a.top30
      || b.lastHits.size - a.lastHits.size || b.recentYield - a.recentYield || b.points - a.points
      || b.matches - a.matches || b.previousHits - a.previousHits);
    return active[0];
  }

  // Different branches may arrive at the same set in a different order.
  function signature(filters) {
    return JSON.stringify(filters.flatMap(g =>
      g.values.map(v => JSON.stringify([g.type, v]))).sort());
  }

  function combinationBuilder(groups, focus) {
    const seen = new Set(groups.map(g => signature(g.plan.filters)));
    if (focus) seen.add(signature(focus.filters));
    let serial = 0;
    return (items, base = focus.factors) => {
      const factors = base.concat(items);
      if (factors.length > 6) return null;
      const filters = buildFactorFilters(factors, "discovery");
      if (filters.reduce((n, g) => n + g.values.length, 0) !== factors.length) return null;
      const key = signature(filters);
      if (seen.has(key)) return null;
      seen.add(key);
      const label = (base.length ? "关键组合 + " : "同档组合 · ") + items.map(f => f.name).join("、");
      return { id: "intermediate-" + ++serial, label, filters, factors };
    };
  }

  // Attribute the last page only after all other groups in the round ran.
  // A repeated ID should not get extra credit just because it appeared first.
  function weakContinuations(groups, focus, candidates, round) {
    const frequency = new Map();
    for (const group of groups) {
      for (const id of group.lastIds) frequency.set(id, (frequency.get(id) || 0) + 1);
    }
    const weak = [];
    for (const group of groups.filter(g => g.plan.factor && !focus.factors.includes(g.plan.factor)).slice(2).reverse()) {
      if (!group.hasNext || group.lastRound !== round - 1 || group.lastIds.size < SEARCH_PAGE_SIZE) continue;
      let exclusive = 0;
      let productive = false;
      for (const id of group.newIds) {
        if (frequency.get(id) > 1) continue;
        exclusive++;
        if (meetsFocus(candidates.get(id), focus.factors)) productive = true;
      }
      if (!productive) weak.push({ group, exclusive });
    }
    return weak.sort((a, b) => a.exclusive - b.exclusive).map(x => x.group);
  }

  // Count distinct friends on independent first pages. Never infer that a
  // pair is impossible from absence, or reward a factor for its own query.
  function firstPageEvidence(singles, plans, feedback) {
    const rows = new Map();
    for (const g of singles) {
      for (const id of g.firstIds) {
        if (!rows.has(id)) rows.set(id, { sources: new Set(), keys: new Set() });
        rows.get(id).sources.add(g.plan.factor);
      }
    }
    const byKey = new Map(plans.map(p => [factorKey(p.factor.type, p.factor.num), p.factor]));
    for (const [id, row] of rows) {
      for (const f of feedback.scores.get(id)?.satisfied || []) {
        const factor = byKey.get(factorKey(f.type, f.num));
        if (factor) row.keys.add(factor);
      }
    }
    return function support(base) {
      const hits = new Map();
      if (rows.size < SEARCH_PAGE_SIZE || !base.length) return hits;
      for (const { sources, keys } of rows.values()) {
        if (!base.every(f => keys.has(f))) continue;
        for (const f of keys) {
          if (sources.size === 1 && sources.has(f)) continue;
          hits.set(f, (hits.get(f) || 0) + 1);
        }
      }
      for (const [f, n] of hits) if (n < 3) hits.delete(f);
      return hits;
    };
  }

  // A query can contain only six values. Rotate complementary subsets;
  // all mandatory factors remain in preferences and in local validation.
  function requiredWindows(plans, rarity) {
    const required = plans.filter(p => p.factor.tier === REQUIRED_TIER).map(p => p.factor);
    if (required.length < 6) return [];
    const others = plans.map(p => p.factor).slice(6);
    const core = required.slice(0, 6).sort((a, b) => (rarity.get(a) ?? Infinity) - (rarity.get(b) ?? Infinity));
    const windows = [];
    if (!others.length) return [core.slice(0, 5), core.slice(0, 4).concat(core[5])];
    for (let i = 0; i < others.length; i++) {
      const add = others.slice(i, i + (others[i + 1]?.tier === REQUIRED_TIER ? 2 : 1));
      const rotate = core.slice(2);
      const base = core.slice(0, 2).concat(rotate.slice(i % 4), rotate.slice(0, i % 4));
      windows.push([...base.slice(0, 6 - add.length), ...add]);
    }
    if (others.length === 1) windows.push([...core.slice(0, 4), core[5], others[0]]);
    return windows;
  }

  function branchYield(group, candidates, focus) {
    if (!group.hasNext || group.lastIds.size < SEARCH_PAGE_SIZE) return 0;
    let hits = 0;
    for (const id of group.newIds) {
      if (meetsFocus(candidates.get(id), focus.factors)) hits++;
    }
    return hits;
  }

  function estimateScarcity(singles) {
    // Estimate scarcity within an equal priority from ordinary first pages.
    // Exclude each factor's own query and count distinct friends only.
    const rarity = new Map();
    const samples = new Map();
    for (const g of singles) {
      for (const card of g.sample) {
        if (card?.role_id == null) continue;
        const id = String(card.role_id);
        const prior = samples.get(id);
        samples.set(id, { card, source: prior && prior.source !== g ? null : g });
      }
    }
    if (samples.size >= SEARCH_PAGE_SIZE) {
      for (const g of singles) {
        const f = g.plan.factor;
        let hits = 0;
        for (const { card, source } of samples.values()) {
          if (source !== g && meetsFocus(card, [f])) hits++;
        }
        rarity.set(f, hits);
      }
    }
    return rarity;
  }

  function alternateThresholds(singles) {
    // Probe the other star threshold only when the ordinary first page
    // actually misses it. Both thresholds remain mandatory for a full hit.
    const dual = [];
    for (const g of singles) {
      const f = g.plan.factor;
      if (!f.minSelfStars || f.minStars <= f.minSelfStars) continue;
      const self = g.plan.filters[0].values[0].self_rarity !== undefined;
      const submitted = self ? { ...f, minStars: 0 } : { ...f, minSelfStars: 0 };
      if (!g.sample.some(c => meetsFocus(c, [submitted]) && !meetsFocus(c, [f]))) continue;
      dual.push({ id: "alternate-" + g.plan.id, label: f.name + (self ? " · 家系" : " · 本体"),
        filters: buildFactorFilters([f], self ? "total" : "self"), keys: [f], alternate: true });
    }
    return dual;
  }

  async function discoverCandidates(preferences, candidates, fetchPage, onPage, scorer = createSearchScorer(preferences)) {
    const minWins = clampMinWinRaceCount(preferences.minWinRaceCount);
    const extraBudget = preferences.highQuality === true ? qualityPageLimit(preferences.depth) : 0;
    const plans = planQueries(preferences, Infinity);
    // With more than twelve factors both baseline and combined are present.
    const overflow = plans.splice(STANDARD_FACTOR_LIMIT + 2);
    const groups = plans.map(queryGroup);
    let focus = focusQuery(plans, preferences);
    let probe = null;
    const newest = new Map();
    const budget = plans.length * preferences.depth + extraBudget;
    let completed = 0;
    const rounds = [];
    const advanced = new Map();
    let ordinaryRound = 0;
    let diluted = new Set();
    async function read(group, newIds) {
      const page = ++group.page;
      const result = await fetchPage(group.plan, page, ++completed, budget);
      group.hasNext = result.hasNext;
      // A loose server match must not enter the preview or guide later probes.
      // Keep the original cached page and the server's pagination flag intact.
      const records = minWins ? result.records.filter(candidate =>
        toFiniteNumber(candidate?.hero_card?.win_race_count) >= minWins) : result.records;
      if (group.plan.id === "combined" && page === 1) {
        if (focus && looseCombination(records, focus.filters)) focus = null;
        if (focus) diluted = dilutedTypes(records, group.plan);
        else if (extraBudget) group.loose = looseCombination(records, group.plan.filters);
      }
      // A later page in this run may come from an older cache entry.
      const fetchedAt = result.fetchedAt ?? (result.cached ? 0 : completed);
      if (ordinaryRound) {
        group.lastRound = ordinaryRound;
        group.lastIds = new Set();
        group.newIds = new Set();
      }
      for (const candidate of records) {
        const id = String(candidate?.role_id ?? "");
        if (!id) continue;
        if (ordinaryRound) {
          group.lastIds.add(id);
          if (!candidates.has(id)) group.newIds.add(id);
        }
        if (page === 1) group.firstIds.add(id);
        if (newIds && !candidates.has(id)) newIds.add(id);
        if (newest.get(id) > fetchedAt) continue;
        newest.set(id, fetchedAt);
        candidates.set(id, candidate);
      }
      const batch = { records, fetchedAt };
      onPage?.(batch, completed, result.cached);
      if (extraBudget && ordinaryRound) {
        (rounds[ordinaryRound] ??= []).push(batch);
        if (!group.hasNext) group.endRound = ordinaryRound;
        if (page === 1 && group.plan.factor) group.sample = records;
      }
      return batch;
    }

    // Return null when no probe was needed. Zero means the probe ran but
    // contributed no additional qualified IDs after merging by freshness.
    async function supplement() {
      // An exhausted single already covers the intersection for that filter.
      if (groups.some(g => !g.hasNext && focus.factors.includes(g.plan.factor))) return null;
      const before = new Set();
      for (const [id, candidate] of candidates) {
        if (meetsFocus(candidate, focus.factors)) before.add(id);
        if (before.size >= SEARCH_PAGE_SIZE) return null;
      }
      probe = queryGroup(focus);
      await read(probe);
      let added = 0;
      for (const id of probe.firstIds) {
        if (!before.has(id) && meetsFocus(candidates.get(id), focus.factors)) added++;
      }
      return added;
    }

    let focusAdded = null;
    let restore = null;
    let restored = false;
    let combine;
    const promoted = [];
    // Keep level-two state intact for the quality planner. Further ordinary
    // reads are independent cursors, replayable without a second request.
    let branches = [];
    const tail = overflow.slice();
    let sibling;
    function deepTrades(round) {
      const trades = new Map();
      if (round < 3 || !focus || (probe && !probe.hasNext && focus.factors.every(f => f.tier === REQUIRED_TIER)) ||
          groups.some(g => !g.hasNext && focus.factors.includes(g.plan.factor))) return trades;
      const donors = weakContinuations(groups, focus, candidates, round);
      if (round === 3) {
        branches = [...promoted, ...(probe ? [probe] : [])].map(g => ({ ...g }));
        if (promoted.length === 2 && promoted[1].plan.factors.length > promoted[0].plan.factors.length) {
          const item = promoted[1].plan.factors.at(-1);
          sibling = combinationBuilder(groups, focus)([item]);
        }
      }
      if (!donors.length) return trades;
      const live = branches.filter(g => !groups.some(single => !single.hasNext && g.plan.factors.includes(single.plan.factor)));
      const choices = live.map(group => ({ group, hits: branchYield(group, candidates, focus) }));
      const best = choices.sort((a, b) => b.hits - a.hits)[0];
      if (sibling && !groups.some(g => !g.hasNext && sibling.factors.includes(g.plan.factor))) {
        const group = queryGroup({ ...sibling, id: "sibling" });
        trades.set(donors.shift(), group);
        branches.push(group);
        sibling = null;
      }
      // Even one new fully qualified friend can justify another key page
      // when the first probe found very few, but never extend an empty page.
      const rareKey = best && best.group.plan === focus && focusAdded > 0 && focusAdded < 3;
      if (donors.length && best?.hits >= (rareKey ? 1 : 3)) trades.set(donors.shift(), best.group);
      if (donors.length && tail.length && trades.size < 2) trades.set(donors.shift(), queryGroup(tail.shift()));
      return trades;
    }
    // Every plan gets its first page. The same round prefix applies at every depth.
    for (let round = 1; round <= preferences.depth; round++) {
      ordinaryRound = round;
      const trades = deepTrades(round);
      const { deferred, loans } = round === 2 && focus
        ? planContinuations(groups, focus, candidates, preferences, scorer) : { loans: [] };
      for (const group of groups) {
        if (group.hasNext && group !== deferred && !loans.includes(group) && !trades.has(group)) await read(group);
      }
      for (const [donor, branch] of trades) {
        if (branch.plan.factors && groups.some(g => !g.hasNext && branch.plan.factors.includes(g.plan.factor))) {
          await read(donor);
          continue;
        }
        const batch = await read(branch);
        if (extraBudget) advanced.set(signature(branch.plan.filters) + "/" + branch.page,
          { batch, round, hasNext: branch.hasNext });
      }
      if (deferred) {
        focusAdded = await supplement();
        if (focusAdded === null) await read(deferred);
        else if (focusAdded === 0) restore = deferred;
      }
      if (loans.length) {
        const keyOpen = !groups.some(g => !g.hasNext && focus.factors.includes(g.plan.factor));
        const useful = keyOpen && (!probe || (probe.hasNext && focusAdded > 0));
        // Avoid adding another value that can dilute a required filter.
        // Keep the second single's continuation while evidence is mixed.
        const risky = new Set(focus.factors.filter(f =>
          f.tier === REQUIRED_TIER && diluted.has(f.type)).map(f => f.type));
        const choices = useful ? groups.filter(g => g.plan.factor && g.hasNext &&
          !focus.factors.includes(g.plan.factor) && !risky.has(g.plan.factor.type)) : [];
        combine = combinationBuilder(groups, focus);
        for (const donor of loans) {
          let plan;
          const next = choices[0]?.plan.factor;
          if (!probe && !diluted.size && canNarrow(promoted[0], candidates, next, groups.find(g => g.plan.id === "combined"))) {
            plan = combine([promoted[0].plan.factors.at(-1), next]);
          }
          while (!plan && choices.length) plan = combine([choices.shift().plan.factor]);
          if (!plan) {
            await read(donor);
            continue;
          }
          const group = queryGroup(plan);
          const batch = await read(group);
          promoted.push(group);
          batch.promoted = group;
          if (risky.size || looseCombination(batch.records, plan.filters)) choices.length = 0;
        }
      }
      // Reclaim at most one unused page from an exhausted group. Never
      // borrow from later rounds or skip a page of the displaced query.
      if (restore && restore.hasNext && completed < plans.length * round) {
        await read(restore);
        restored = true;
        restore = null;
      }
    }
    const summary = { focusAdded, restored, combinedPages: promoted.length };
    if (!extraBudget) return summary;
    ordinaryRound = 0;

    const extra = await searchExtraPages({ preferences, scorer, rounds, groups, focus, probe, overflow, read, advanced,
      combine: combine || combinationBuilder(groups, focus), anchors: promoted.slice() });
    return { ...summary, ...extra };
  }

  async function searchExtraPages({ preferences, scorer, rounds, groups, focus, probe, overflow, read, combine, anchors, advanced }) {
    // The full pool always receives the newest rows, but planning at level d
    // only sees ordinary rounds 1..d and the extra pages chosen so far.
    const feedback = qualityFeedback(preferences, scorer);
    let level = 2;
    const open = g => !g.endRound || g.endRound > level;
    const singles = groups.filter(g => g.plan.factor);
    const keyOpen = () => focus && !singles.some(g => !open(g) && focus.factors.includes(g.plan.factor))
      && (!probe || probe.hasNext);
    const active = [];
    const branches = [];
    const usable = factors => !singles.some(g => !open(g) && factors.includes(g.plan.factor))
      && !branches.some(g => !g.hasNext && g.plan.factors.every(f => factors.includes(f)));
    let extraPages = 0;
    let qualityAdded = 0;
    const prepaid = [];

    async function extend(group) {
      const paid = advanced.get(signature(group.plan.filters) + "/" + (group.page + 1));
      if (paid) {
        // Charge the virtual page only until its ordinary round. Otherwise a
        // deeper run would change the earlier level's exploration sequence.
        prepaid.push(paid.round);
        group.page++;
        group.hasNext = paid.hasNext;
        recordPage(group, feedback.ingest(paid.batch));
        return;
      }
      const fresh = new Set();
      const batch = await read(group, fresh);
      extraPages++;
      recordPage(group, feedback.ingest(batch), fresh);
    }

    function recordPage(group, ids, fresh) {
      group.previousHits = group.lastHits?.size || 0;
      group.lastHits = new Set();
      group.points = group.matches = 0;
      for (const id of ids) {
        const result = feedback.scores.get(id);
        if (!result.matchedCount) continue;
        group.matches++;
        if (fresh?.has(id)) qualityAdded++;
        if (result.requiredSatisfiedCount !== result.requiredRequestedCount) continue;
        const keys = group.plan.keys || focus?.factors;
        if (keys && !meetsFocus(result.candidate, keys)) continue;
        group.lastHits.add(id);
        group.points += result.score;
      }
      // Carry evidence across a single weak page without letting early
      // successes dominate the most recent discoveries.
      group.recentYield = (group.recentYield || 0) * 0.5 + group.lastHits.size;
      if (group.page === 1 && group.plan.factors && group !== probe) branches.push(group);
      if (group.hasNext && !active.includes(group)) active.push(group);
    }

    for (const batch of rounds[1]) feedback.ingest(batch);
    const rarity = estimateScarcity(singles);
    const allPlans = singles.map(g => g.plan).concat(overflow);
    const longList = overflow.length >= 4;
    const support = firstPageEvidence(singles, allPlans, feedback);
    const combined = groups.find(g => g.plan.id === "combined");
    const windows = combined && !combined.loose && open(combined) ? requiredWindows(allPlans, rarity) : [];
    const required = allPlans.filter(p => p.factor.tier === REQUIRED_TIER).map(p => p.factor);
    const fullSample = singles.some(g => g.firstIds.size >= SEARCH_PAGE_SIZE);
    const sparse = focus && fullSample && required.some(f => rarity.get(f) < 3);
    // With only one hard requirement the second key is a preference. If
    // that pair runs out, try a different companion for the scarce key.
    const available = () => singles.filter(open).map(g => g.plan);
    const alternateCore = focus && fullSample && required.length === 1
      ? available().filter(p => !focus.factors.includes(p.factor)) : [];
    const remaining = available().filter(p => !focus?.factors.includes(p.factor) &&
      !anchors.some(g => g.plan.factors.includes(p.factor)));
    function pick(plans, coverage, base = focus?.factors || []) {
      return leastCovered(plans, coverage, rarity, support(base)).factor;
    }
    function tailPlan(coverage, first = false) {
      const single = leastCovered(overflow, coverage);
      // Without a hard requirement, keep the first tail query tied to
      // the original pair. Independent peers can follow on later slots.
      if (longList && keyOpen() && !sparse && overflow.length && (!first || required.length)) {
        const joint = support([single.factor]);
        const match = overflow.findIndex(p => p.factor.tier === single.factor.tier &&
          p.factor.colorId === single.factor.colorId && joint.has(p.factor));
        if (match >= 0) {
          const items = [single.factor, overflow[match].factor];
          const independent = focus.factors.every(f => f.tier !== REQUIRED_TIER &&
            f.tier === single.factor.tier && f.colorId === single.factor.colorId);
          const pair = combine(items, independent ? [] : focus.factors);
          if (pair) {
            overflow.splice(match, 1);
            return independent ? { ...pair, keys: items } : pair;
          }
        }
      }
      return (keyOpen() && combine([single.factor])) || single;
    }

    const dual = alternateThresholds(singles.filter(open));
    const peers = focus && focus.factors.every(f => f.tier !== REQUIRED_TIER &&
      f.colorId === focus.factors[0].colorId && f.tier === focus.factors[0].tier)
      ? remaining.filter(p => p.factor.colorId === focus.factors[0].colorId && p.factor.tier === focus.factors[0].tier)
      : [];
    const peerTail = fullSample && longList && peers.length >= 2 &&
      overflow.every(p => p.factor.colorId === peers[0].factor.colorId && p.factor.tier === peers[0].factor.tier);
    function explorePlan({ coverage, positions }) {
      while (dual.length) {
        const plan = dual.shift();
        if (usable(plan.keys)) return plan;
      }
      while (windows.length && open(combined) && usable(required)) {
        const factors = windows.shift();
        if (!usable(factors)) continue;
        const plan = combine(factors, []);
        if (plan) return { ...plan, label: "必需条件分组 · " + factors.map(f => f.name).join("、"), keys: required };
      }
      const rarePair = probe && !probe.hasNext && (probe.firstIds.size < 3 || probe.newIds?.size === 0);
      while (alternateCore.length && (sparse || rarePair) && !keyOpen() && usable(required)) {
        const item = pick(alternateCore, coverage, required);
        const plan = usable([...required, item]) && combine([item], required);
        if (plan) return { ...plan, keys: required };
      }
      // Equally ranked preferences need not all contain the first pair.
      while (peers.length >= 2) {
        // Use an existing exploration slot before displacing a continuation.
        if (peerTail && overflow.length && keyOpen()) return tailPlan(coverage);
        const plan = combine([pick(peers, coverage), pick(peers, coverage)], []);
        if (plan && usable(plan.factors)) return { ...plan, keys: plan.factors };
      }
      if (keyOpen()) {
        if (anchors.length === 2) {
          const pair = anchors.splice(0);
          // Ordinary search may have already tried A+B. Complete the
          // independent B branch even if the narrower A+B was exhausted.
          if (pair[1].plan.factors.length > pair[0].plan.factors.length) {
            const sibling = pair[1].plan.factors.at(-1);
            const plan = usable([...focus.factors, sibling]) && combine([sibling]);
            if (plan) return plan;
          } else if (pair.every(g => g.hasNext && usable(g.plan.factors))) {
            const plan = combine(pair.map(g => g.plan.factors.at(-1)));
            if (plan) return plan;
          }
        }
        // Beam width two. Expand productive intersections a factor at a
        // time. A completed subset cannot yield new IDs in a narrower query.
        const live = available().map(p => p.factor);
        const parents = branches.filter(g => g.hasNext && usable(g.plan.factors) && g.plan.factors.length < 6
          && g.lastHits.size && focus.factors.every(f => g.plan.factors.includes(f)));
        bestContinuation(parents, positions);
        for (const parent of parents.slice(0, 2)) {
          const base = parent.plan.factors;
          const choices = available().filter(p => !base.includes(p.factor));
          while (choices.length) {
            const factors = base.concat(pick(choices, coverage, base));
            if (!usable(factors)) continue;
            const plan = combine(factors.filter(f => !focus.factors.includes(f)));
            if (plan) return plan;
          }
        }
        while (remaining.length) {
          const item = pick(remaining, coverage);
          if (!live.includes(item)) continue;
          const lead = branches[0];
          const plan = (lead?.hasNext && !lead.matches && usable(lead.plan.factors) && combine([lead.plan.factors.at(-1), item]))
            || combine([item]);
          if (plan) return plan;
        }
      }
      return overflow.length ? tailPlan(coverage) : null;
    }

    for (const batch of rounds[2] || []) {
      const ids = feedback.ingest(batch);
      if (batch.promoted) recordPage(batch.promoted, ids);
    }
    if (keyOpen()) {
      probe ??= queryGroup(focus);
      if (probe.page < level) await extend(probe);
      while (keyOpen() && remaining.length && anchors.length < 2) {
        const item = anchors.length || sparse ? pick(remaining, feedback.front().coverage) : remaining.shift().factor;
        const plan = combine([item]);
        if (!plan) continue;
        const group = queryGroup(plan);
        await extend(group);
        anchors.push(group);
      }
    }
    if (overflow.length) await extend(queryGroup(tailPlan(feedback.front().coverage, true)));

    // Seek a missing item together with strengths of different leaders.
    // Keep the original keys, server limits and exhausted-subset checks.
    function fillGap(leaders) {
      if (!keyOpen() || focus.factors.length >= 6) return null;
      const live = available().map(p => p.factor).filter(f => !focus.factors.includes(f));
      const ordered = leaders.slice();
      ordered.push(...ordered.splice(0, (level - 3) % Math.max(1, ordered.length)));
      for (const leader of ordered) {
        const satisfied = new Set(leader.satisfied.map(f => factorKey(f.type, f.num)));
        if (!focus.factors.every(f => satisfied.has(factorKey(f.type, f.num)))) continue;
        const kept = live.filter(f => satisfied.has(factorKey(f.type, f.num)));
        if (!kept.length) continue;
        const missing = live.find(f => !satisfied.has(factorKey(f.type, f.num)));
        if (!missing) continue;
        const additions = [missing, ...kept.slice(0, Math.min(2, 5 - focus.factors.length))];
        while (additions.length) {
          if (usable([...focus.factors, ...additions])) {
            const plan = combine(additions);
            if (plan) return { ...plan, gap: true };
          }
          additions.pop();
        }
      }
      return null;
    }

    let explore = false;
    let bonus = 0;
    for (; level <= preferences.depth; level++) {
      if (level > 2) for (const batch of rounds[level] || []) feedback.ingest(batch);
      const productive = fullSample && active.some(g => g.hasNext && g.recentYield >= 3 &&
        g.lastHits.size && (!g.plan.factors || usable(g.plan.factors)));
      if (level > 3 && productive) bonus++;
      const seekGap = level > 3 && productive && !sparse;
      // Reserve a share of each new level for as-yet unqueried factors.
      // Keep at least one slot for productive continuations.
      let reserve = longList && fullSample && level > 2 ? Math.min(peerTail ? 1 : 2, Math.ceil(overflow.length / 4)) : 0;
      if (level === 2 && !peerTail && fullSample && !sparse && overflow.length >= 6 && !dual.length) reserve = 1;
      while (extraPages + prepaid.filter(round => round > level).length < level * EXTRA_PAGES_PER_DEPTH + bonus) {
        const front = feedback.front();
        if (reserve > 0 && overflow.length && !windows.length && keyOpen()) {
          reserve--;
          await extend(queryGroup(tailPlan(front.coverage)));
          continue;
        }
        const options = active.filter(g => g.hasNext && g.page < level &&
          (!g.plan.factors || (usable(g.plan.factors) && (g.plan.keys || keyOpen()))));
        const best = bestContinuation(options, front.positions);
        const repeat = best?.lastHits.size && best.top10 && best.previousHits && !explore;
        let plan;
        // Try a leader's missing factor only in the additional slot earned this round.
        if (seekGap && !repeat && !dual.length && !windows.length &&
            extraPages + prepaid.filter(round => round > level).length === level * EXTRA_PAGES_PER_DEPTH + bonus - 1) {
          plan = fillGap(front.leaders);
        }
        if (!plan && (explore || !best?.lastHits.size)) plan = explorePlan(front);
        if (plan) {
          await extend(queryGroup(plan));
          explore = false;
        } else if (best) {
          await extend(best);
          explore = true;
        } else break;
      }
    }
    return { extraPages, qualityAdded };
  }

  function flattenFactorResponse(data) {
    let groups = [];
    if (Array.isArray(data)) {
      groups = data[0]?.factor_groups || data;
    } else if (data && Array.isArray(data.factor_groups)) {
      groups = data.factor_groups;
    }
    return groups.flatMap((group) =>
      (group.factors || []).map((factor) => ({
        type: Number(factor.type ?? group.type),
        num: factor.num,
        name: String(factor.name || factor.num),
        colorId: TYPE_TO_COLOR.get(Number(factor.type ?? group.type)),
        subtype: TYPE_NAMES[Number(factor.type ?? group.type)] || "其他"
      }))
    ).filter((factor) => factor.colorId);
  }

  function flattenHeroCardResponse(data) {
    const cards = Array.isArray(data)
      ? data
      : Array.isArray(data?.hero_cards)
        ? data.hero_cards
        : [];
    return cards.map((card) => ({
      ...card,
      name: String(card.name || card.card_name || card.card_id),
      rarity: Math.min(3, Math.max(0, Math.trunc(toFiniteNumber(card.rarity, 0)))),
      icon_url: String(card.icon_url || card.avatar_url || "")
    })).filter((card) => card.card_id !== null && card.card_id !== undefined);
  }

  return {
    COLOR_DEFINITIONS,
    DEFAULT_COLOR_ORDER,
    COLOR_WEIGHTS,
    TIER_WEIGHTS,
    REQUIRED_TIER,
    MIN_FACTOR_STARS,
    MAX_FACTOR_STARS,
    MIN_SELF_STARS,
    MAX_SELF_STARS,
    DEFAULT_SELF_STARS,
    MAX_GREEN_FACTORS_PER_QUERY,
    TYPE_NAMES,
    factorKey,
    clampFactorStars,
    clampSelfStars,
    clampTier,
    tierPriorityRank,
    normalizeColorOrder,
    reorderColor,
    scoreCandidate,
    createSearchScorer,
    topScores,
    rankCandidates,
    summarizeCandidateFactors,
    buildFactorFilters,
    planQueries,
    discoverCandidates,
    SEARCH_PAGE_SIZE,
    EXTRA_PAGES_PER_DEPTH,
    MAX_SEARCH_DEPTH,
    clampMinWinRaceCount,
    qualityPageLimit,
    sortScores,
    flattenFactorResponse,
    flattenHeroCardResponse
  };
});

(function initFactorRecognizer(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  } else {
    root.UmaFactorRecognizer = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function factorRecognizerFactory() {
  "use strict";

  const DEFAULT_ALIASES = Object.freeze({
    "心头一击": "心头一击♪啾",
    "URA": "URA剧本"
  });

  // Common guide spellings are usable only when the live catalog supplies
  // a unique target. The catalog and configured aliases always take precedence.
  const GUIDE_SPELLINGS = {
    "直線一氣":"一鼓作气", "直线一气":"一鼓作气", "直線一気":"一鼓作气",
    "迫影":"迫近的暗影", "迫る影":"迫近的暗影", "先駆け":"抢先",
    "游戏到此结束":"游戏到此为止！", "弯道回复":"弯道恢复○",
    "主要距离":"标准距离○", "非主要距离":"非标准距离○",
    "春赛马娘":"春季优俊少女○", "夏赛马娘":"夏季优俊少女○",
    "秋赛马娘":"秋季优俊少女○", "冬赛马娘":"冬季优俊少女○"
  };
  for (const stat of "速耐力智根毅") {
    for (const rank of ["", "+"]) GUIDE_SPELLINGS["点燃" + stat + rank] = "点燃青春·" + stat + rank;
  }

  const MATCH_PRIORITY = Object.freeze({
    exact: 4,
    alias: 3,
    traditional: 3,
    prefix: 2,
    fuzzy: 1,
    "traditional-fuzzy": 1,
    "fuzzy-multi": 1,
    "traditional-fuzzy-multi": 1
  });
  const MIN_PREFIX_LENGTH = 4;
  const MAX_PREFIX_MISSING = 2;
  const MIN_PREFIX_RATIO = 0.75;
  const SHORT_FACTOR_LENGTH = 3;
  const AUTO_TIER_SKILL_THRESHOLD = 20;
  const AUTO_TIER_BAND_SIZE = 10;
  const LONG_OCR_MIN_LENGTH = 80;
  const LONG_OCR_MIN_ANCHORS = 8;
  const LONG_OCR_NOISE_PHRASES = Object.freeze([
    "领跑推荐", "领跑选学", "跟前推荐", "跟前选学", "前列推荐", "前列选学",
    "居中推荐", "居中选学", "后追推荐", "后追选学", "逃推荐", "逃选学"
  ]);

  function isMeaningfulCharacter(character) {
    return character === "○" || character === "◎" || character === "+" || /[\p{L}\p{N}]/u.test(character);
  }

  /**
   * NFKC-normalize input while retaining a map back to UTF-16 offsets in the
   * original string. Decorative punctuation is discarded, except ○, ◎ and
   * +, which distinguish official factor names.
   */
  function normalizeWithMap(input) {
    const source = String(input ?? "");
    let normalized = "";
    const map = [];
    let sourceOffset = 0;

    for (const sourceCharacter of source) {
      const sourceStart = sourceOffset;
      const sourceEnd = sourceStart + sourceCharacter.length;
      sourceOffset = sourceEnd;
      const folded = sourceCharacter.normalize("NFKC").toLowerCase();

      for (const character of folded) {
        if (!isMeaningfulCharacter(character)) continue;
        normalized += character;
        // Algorithms below index strings by UTF-16 code unit. Repeat the map
        // entry for the uncommon retained astral character so offsets remain
        // aligned with String.prototype.slice/indexing.
        for (let unit = 0; unit < character.length; unit += 1) {
          map.push({ start: sourceStart, end: sourceEnd });
        }
      }
    }

    return { text: normalized, normalized, map, source };
  }

  function normalizeText(input) {
    return normalizeWithMap(input).text;
  }

  function normalizeLiteralName(input) {
    return String(input ?? "").normalize("NFKC").trim().replace(/\s+/g, " ");
  }

  function factorKey(factor, normalizedName, ordinal) {
    if (factor && factor.key !== undefined && factor.key !== null) {
      return String(factor.key);
    }
    const type = factor?.type;
    const num = factor?.num ?? factor?.factor_num ?? factor?.factor_id;
    if (type !== undefined && type !== null && num !== undefined && num !== null) {
      return `${Number(type)}:${String(num)}`;
    }
    if (num !== undefined && num !== null) return `?:${String(num)}`;
    return `name:${normalizedName}:${ordinal}`;
  }

  function flattenFactorRecords(factors) {
    const source = Array.isArray(factors) ? factors : [];
    const flattened = [];
    for (const item of source) {
      if (item && Array.isArray(item.factors)) {
        for (const factor of item.factors) {
          flattened.push({ ...factor, type: factor.type ?? item.type });
        }
      } else {
        flattened.push(item);
      }
    }
    return flattened;
  }

  function createTrieNode() {
    return { children: new Map(), terminals: [] };
  }

  function insertSurface(trie, surface, entry, matchKind) {
    if (!surface) return;
    let node = trie;
    for (const character of surface) {
      if (!node.children.has(character)) {
        node.children.set(character, createTrieNode());
      }
      node = node.children.get(character);
    }
    node.terminals.push({ entry, matchKind, surface });
  }

  function lookupSurface(index, text) {
    let node = index.trie;
    for (const unit of normalizeText(text)) {
      node = node.children.get(unit);
      if (!node) return null;
    }
    return node;
  }

  function iterableAliases(customAliases) {
    if (customAliases instanceof Map) return [...customAliases.entries()];
    if (Array.isArray(customAliases)) {
      return customAliases.flatMap((item) => {
        if (Array.isArray(item) && item.length >= 2) return [[item[0], item[1]]];
        if (item && typeof item === "object" && item.alias !== undefined) {
          return [[item.alias, item.target ?? item.name ?? item.key, item.matchKind]];
        }
        return [];
      });
    }
    if (customAliases && typeof customAliases === "object") {
      return Object.entries(customAliases);
    }
    return [];
  }

  function distinctEntries(terminals) {
    const byKey = new Map();
    for (const terminal of terminals) {
      const current = byKey.get(terminal.entry.key);
      if (!current || MATCH_PRIORITY[terminal.matchKind] > MATCH_PRIORITY[current.matchKind]) {
        byKey.set(terminal.entry.key, terminal);
      }
    }
    return [...byKey.values()].sort((left, right) =>
      left.entry.key.localeCompare(right.entry.key, "zh-CN")
    );
  }

  function boundedEditDistance(left, right, maximum = 1) {
    if (Math.abs(left.length - right.length) > maximum) return maximum + 1;
    // At most k edits can delete or replace k of the first k+1 code units.
    // A completely disjoint prefix can never match, so skip the DP matrix.
    if (left.length > maximum) {
      let shared = false;
      for (let i = 0; i <= maximum; i += 1) {
        if (right.includes(left[i])) {
          shared = true;
          break;
        }
      }
      if (!shared) return maximum + 1;
    }
    let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
    for (let row = 1; row <= left.length; row += 1) {
      const current = [row];
      let rowMinimum = current[0];
      for (let column = 1; column <= right.length; column += 1) {
        const substitution = previous[column - 1] + (left[row - 1] === right[column - 1] ? 0 : 1);
        current[column] = Math.min(previous[column] + 1, current[column - 1] + 1, substitution);
        rowMinimum = Math.min(rowMinimum, current[column]);
      }
      if (rowMinimum > maximum) return maximum + 1;
      previous = current;
    }
    return previous[right.length];
  }

  function fuzzyCorrectionCost(input, canonical) {
    if (/[○◎+]/.test(input)) return null;

    // A normal Chinese full stop is discarded during normalization. When a
    // whole list line exactly names the lower ○ skill, safely restore ○ only;
    // never infer ◎ or +, which change the requested factor.
    if (canonical.endsWith("○")) {
      const base = canonical.slice(0, -1);
      if (input === base) return 1;
      if (input.length === base.length + 1
        && (input.slice(1) === base || input.slice(0, -1) === base)) return 2;
      return null;
    }
    if (/[◎+]/.test(canonical)) return null;

    if (canonical.length >= 3) {
      const maximumDistance = Math.min(4, Math.max(1, Math.floor(canonical.length * 0.25)));
      const distance = boundedEditDistance(input, canonical, maximumDistance);
      if (distance >= 1 && distance <= maximumDistance) return distance;
    }
    if (canonical.length >= 2 && input.length === canonical.length + 1
      && (input.slice(1) === canonical || input.slice(0, -1) === canonical)) return 1;
    return null;
  }

  /** Build a reusable recognition index from the current live factor catalog. */
  function buildCatalogIndex(factors, options = {}) {
    const records = flattenFactorRecords(factors);
    const entries = [];
    const canonicalByName = new Map();
    const literalByName = new Map();
    const entryByKey = new Map();
    const trie = createTrieNode();
    const issues = [];

    records.forEach((factor, ordinal) => {
      if (!factor || typeof factor !== "object") return;
      const name = String(factor.name ?? factor.factor_name ?? "").trim();
      const normalizedName = normalizeText(name);
      if (!normalizedName) return;
      const entry = {
        factor,
        key: factorKey(factor, normalizedName, ordinal),
        name,
        normalizedName
      };
      entries.push(entry);
      if (!canonicalByName.has(normalizedName)) canonicalByName.set(normalizedName, []);
      canonicalByName.get(normalizedName).push(entry);
      const literalName = normalizeLiteralName(name);
      if (!literalByName.has(literalName)) literalByName.set(literalName, []);
      literalByName.get(literalName).push(entry);
      if (!entryByKey.has(entry.key)) entryByKey.set(entry.key, entry);
      insertSurface(trie, normalizedName, entry, "exact");
    });

    const mergedAliases = new Map(Object.entries(DEFAULT_ALIASES)
      .map(([alias, target]) => [alias, { target, matchKind: "alias" }]));
    for (const [alias, target, requestedKind] of iterableAliases(options.aliases)) {
      const matchKind = requestedKind === "traditional" ? "traditional" : "alias";
      mergedAliases.set(String(alias), { target, matchKind });
    }
    const reserved = new Set([...mergedAliases.keys()].map(normalizeText));
    for (const [alias, target] of Object.entries(GUIDE_SPELLINGS)) {
      if (canonicalByName.has(normalizeText(alias)) || reserved.has(normalizeText(alias))) continue;
      if (literalByName.get(normalizeLiteralName(target))?.length === 1) mergedAliases.set(alias, { target, matchKind:"alias" });
    }

    const installedAliases = [];
    for (const [aliasName, definition] of mergedAliases) {
      const alias = normalizeText(aliasName);
      if (!alias) continue;
      const targetReference = definition.target;
      let targets = [];
      if (targetReference !== undefined && targetReference !== null) {
        const direct = entryByKey.get(String(targetReference));
        // Translation tables use the official spelling. Removing punctuation
        // first would collapse distinct targets such as 马力全开 and 马力全开！.
        targets = direct ? [direct] : literalByName.get(normalizeLiteralName(targetReference))
          ?? canonicalByName.get(normalizeText(targetReference)) ?? [];
      }
      const uniqueTargets = new Map(targets.map((entry) => [entry.key, entry]));
      if (uniqueTargets.size !== 1) {
        issues.push({
          code: "alias-target-not-unique",
          alias: String(aliasName),
          target: String(targetReference ?? ""),
          message: `别名“${String(aliasName)}”没有唯一对应的目录因子，已忽略。`
        });
        continue;
      }
      const entry = [...uniqueTargets.values()][0];
      insertSurface(trie, alias, entry, definition.matchKind);
      installedAliases.push({
        alias: String(aliasName),
        normalizedAlias: alias,
        target: entry,
        matchKind: definition.matchKind
      });
    }

    // A prose description of learned ranks can point to one inheritable
    // white factor. Prefer an actual ◎ entry if present. Literal symbols
    // in the input still require the matching variant.
    for (const [name, targets] of canonicalByName) {
      if (!/[○◎]$/.test(name) || targets.length !== 1 || Number(targets[0].factor.type) !== 4) continue;
      const base = name.slice(0, -1);
      const single = name.endsWith("○");
      const endings = single ? ["单圈","單圈"] : ["双圈","雙圈"];
      if (single && !canonicalByName.has(base + "◎")) endings.push("双圈", "雙圈");
      for (const ending of endings) {
        const spelling = base + ending;
        if (!canonicalByName.has(spelling) && !reserved.has(spelling)) insertSurface(trie, spelling, targets[0], "alias");
      }
    }

    // Precompute all permitted canonical prefixes. Keeping collisions in the
    // map is intentional: the recognizer reports them instead of guessing.
    const prefixMap = new Map();
    for (const entry of entries) {
      const length = entry.normalizedName.length;
      const minimum = Math.max(
        MIN_PREFIX_LENGTH,
        length - MAX_PREFIX_MISSING,
        Math.ceil(length * MIN_PREFIX_RATIO)
      );
      for (let prefixLength = minimum; prefixLength < length; prefixLength += 1) {
        // A missing enhanced-skill marker is never an abbreviation.
        if (/[◎+]/.test(entry.normalizedName.slice(prefixLength))) continue;
        const prefix = entry.normalizedName.slice(0, prefixLength);
        if (!prefixMap.has(prefix)) prefixMap.set(prefix, new Map());
        prefixMap.get(prefix).set(entry.key, entry);
      }
    }

    const prefixLengths = [...new Set([...prefixMap.keys()].map((prefix) => prefix.length))]
      .sort((left, right) => right - left);

    // Reuse the same catalog spellings for whole lines, list items and OCR.
    const spellings = [
      ...entries.map(entry => ({ entry, surface:entry.normalizedName, matchKind:"fuzzy" })),
      ...installedAliases.filter(alias => alias.matchKind === "traditional").map(alias => ({
        entry:alias.target, surface:alias.normalizedAlias, matchKind:"traditional-fuzzy"
      }))
    ];

    return {
      spellings,
      entries,
      trie,
      prefixMap,
      prefixLengths,
      aliases: installedAliases,
      issues,
      literalByName,
      options: { ...options }
    };
  }

  const CHINESE_DIGITS = "零一二三四五六七八九";

  // Read numbers only where a threshold can occur. Never replace numerals in
  // the catalog itself (e.g. 心头一击 or 777), or turn a bare 一 into a star.
  function readStarCount(input, start, marked) {
    const text = input.text;
    let cursor = start;
    for (const prefix of ["至少", "最低", "星"]) {
      if (text.startsWith(prefix, cursor)) {
        cursor += prefix.length;
        marked = true;
      }
    }
    const from = cursor;
    while (cursor < text.length && /[0-9]/.test(text[cursor])) {
      if (cursor > from && /[,，、;；|｜/／\r\n]/.test(input.source.slice(input.map[cursor - 1].end, input.map[cursor].start))) break;
      cursor += 1;
    }
    let value;
    let raw = text.slice(from, cursor);
    if (cursor > from) {
      const literal = input.source.slice(input.map[from].start, input.map[cursor - 1].end).normalize("NFKC");
      if (/^\d+\.\d+$/.test(literal)) raw = literal;
      value = Number(raw);
    } else {
      const digit = text[cursor];
      value = digit === "两" || digit === "兩" ? 2 : CHINESE_DIGITS.indexOf(digit);
      if (digit === "十") value = 10;
      if (value < 0) return null;
      cursor += 1;
      if (digit === "十" && CHINESE_DIGITS.includes(text[cursor])) {
        value += CHINESE_DIGITS.indexOf(text[cursor++]);
      }
      raw = text.slice(from, cursor);
      if (!marked && text[cursor] !== "星"
        && !/^\s*[★⭐☆]/u.test(input.source.slice(input.map[cursor - 1].end))) return null;
    }
    // Normalization discards punctuation, including minus signs.
    const negative = from > 0 && /[-−－]\s*$/.test(input.source.slice(input.map[from - 1].end, input.map[from].start));
    if (negative) {
      value = -value;
      raw = "-" + raw;
    }
    if (text[cursor] === "星") cursor += 1;
    if (text.startsWith("以上", cursor)) cursor += 2;
    return { value, raw, end:cursor };
  }

  function parseThresholdSuffix(input, start) {
    const text = input.text;
    let cursor = start;
    let total = null;
    let self = null;
    let explicitTotal = false;
    let explicitSelf = false;
    const validationErrors = [];
    const marker = ["家系合计", "家系合計", "家系", "合计", "合計", "总计", "總計"]
      .find(label => text.startsWith(label, cursor));
    const totalDigits = readStarCount(input, cursor + (marker?.length ?? 0), Boolean(marker));
    if (totalDigits) {
      cursor = totalDigits.end;
      explicitTotal = true;
      total = totalDigits.value;
      if (!Number.isInteger(total) || total < 1 || total > 9) {
        validationErrors.push({
          code: "total-stars-out-of-range",
          field: "minStars",
          value: total,
          message: `总星数 ${totalDigits.raw} 超出 1–9 星范围。`
        });
      }
    }

    if (text.startsWith("本体", cursor) || text.startsWith("本體", cursor)) {
      const markerStart = cursor;
      cursor += 2;
      const selfDigits = readStarCount(input, cursor, true);
      if (selfDigits) {
        explicitSelf = true;
        self = selfDigits.value;
        cursor = selfDigits.end;
        if (!Number.isInteger(self) || self < 0 || self > 3) {
          validationErrors.push({
            code: "self-stars-out-of-range",
            field: "minSelfStars",
            value: self,
            message: `本体星数 ${selfDigits.raw} 超出 0–3 星范围。`
          });
        }
      } else {
        validationErrors.push({
          code: "self-stars-missing",
          field: "minSelfStars",
          value: null,
          message: "“本体”后缺少 0–3 星数字。"
        });
        // Consuming the marker lets the global segmenter report a focused
        // error. A no-suffix candidate is also retained as an alternative.
        cursor = markerStart + 2;
      }
    }

    return {
      end: cursor,
      minStars: total,
      minSelfStars: self,
      explicitTotal,
      explicitSelf,
      validationErrors
    };
  }

  function originalSpan(normalizedInput, start, end) {
    if (end <= start || !normalizedInput.map[start]) return { start: 0, end: 0 };
    return {
      start: normalizedInput.map[start].start,
      end: normalizedInput.map[end - 1].end
    };
  }

  function isOriginalBoundary(source, offset, direction) {
    if (direction < 0) {
      if (offset <= 0) return true;
      offset -= 1;
      if (offset && /[\uDC00-\uDFFF]/.test(source[offset])) offset -= 1;
    }
    if (offset >= source.length) return true;
    return !isMeaningfulCharacter(String.fromCodePoint(source.codePointAt(offset)).normalize("NFKC"));
  }

  function literalCollisionMatch(normalizedInput, start, nameEnd, entries) {
    if (!normalizedInput.map[start] || !normalizedInput.map[nameEnd - 1]) return null;
    const sourceStart = normalizedInput.map[start].start;
    const sourceEnd = normalizedInput.map[nameEnd]?.start ?? normalizedInput.source.length;
    const literalSource = normalizeLiteralName(
      normalizedInput.source.slice(sourceStart, sourceEnd)
    ).replace(/[\u00ad\u034f\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/gu, "");
    const matches = entries
      .map((item) => item.entry)
      .filter((entry) => {
        const literalName = normalizeLiteralName(entry.name);
        if (!literalSource.startsWith(literalName)) return false;
        return normalizeText(literalSource.slice(literalName.length)) === "";
      })
      .sort((left, right) => normalizeLiteralName(right.name).length - normalizeLiteralName(left.name).length);
    if (!matches.length) return null;
    const bestLength = normalizeLiteralName(matches[0].name).length;
    const best = new Map(matches
      .filter((entry) => normalizeLiteralName(entry.name).length === bestLength)
      .map((entry) => [entry.key, entry]));
    return best.size === 1 ? [...best.values()][0] : null;
  }

  function makeAction(normalizedInput, start, nameEnd, terminalInfo, thresholds) {
    const end = thresholds ? thresholds.end : nameEnd;
    const parsed = thresholds || {
      minStars: null,
      minSelfStars: null,
      explicitTotal: false,
      explicitSelf: false,
      validationErrors: []
    };
    const span = originalSpan(normalizedInput, start, end);
    const sourceText = normalizedInput.source.slice(span.start, span.end);
    const explicitThreshold = parsed.explicitTotal || parsed.explicitSelf;
    const boundarySafe = isOriginalBoundary(normalizedInput.source, span.start, -1)
      && isOriginalBoundary(normalizedInput.source, span.end, 1);

    if (terminalInfo.ambiguous && terminalInfo.matchKind === "exact") {
      const literalEntry = literalCollisionMatch(
        normalizedInput, start, nameEnd, terminalInfo.entries
      );
      if (literalEntry) {
        terminalInfo = {
          ambiguous: false,
          terminal: { entry: literalEntry, matchKind: "exact" }
        };
      }
    }

    if (terminalInfo.ambiguous) {
      const canonicalLength = Math.max(
        ...terminalInfo.entries.map((entry) => entry.entry.normalizedName.length)
      );
      const confidence = terminalInfo.matchKind === "prefix"
        ? Math.min(0.9, (nameEnd - start) / canonicalLength * 0.9)
        : ["fuzzy", "traditional-fuzzy", "fuzzy-multi", "traditional-fuzzy-multi"].includes(terminalInfo.matchKind)
          ? 0.65
          : 1;
      return {
        type: "ambiguous",
        start,
        nameEnd,
        end,
        entries: terminalInfo.entries.map((item) => item.entry),
        matchKind: terminalInfo.matchKind,
        confidence,
        ...parsed,
        span,
        sourceText,
        shortUnsafe: nameEnd - start <= SHORT_FACTOR_LENGTH
          && !explicitThreshold
          && !boundarySafe
      };
    }

    const terminal = terminalInfo.terminal;
    const canonicalLength = terminal.entry.normalizedName.length;
    const matchedLength = nameEnd - start;
    const confidence = terminal.matchKind === "exact"
      ? 1
      : terminal.matchKind === "alias" || terminal.matchKind === "traditional"
        ? 0.97
        : ["fuzzy", "traditional-fuzzy"].includes(terminal.matchKind)
          ? 0.65
          : ["fuzzy-multi", "traditional-fuzzy-multi"].includes(terminal.matchKind)
            ? 0.55
          : Math.min(0.9, matchedLength / canonicalLength * 0.9);
    return {
      type: "resolved",
      start,
      nameEnd,
      end,
      entry: terminal.entry,
      matchKind: terminal.matchKind,
      confidence,
      ...parsed,
      span,
      sourceText,
      shortUnsafe: matchedLength <= SHORT_FACTOR_LENGTH
        && !explicitThreshold
        && !boundarySafe
    };
  }

  function addActionVariants(target, normalizedInput, start, nameEnd, terminalInfo) {
    // A different modifier requests a different skill. Prefer the full spelling
    // and never infer the unmodified factor when the requested variant is absent.
    if (/[○◎+]/.test(normalizedInput.text[nameEnd])) return;
    target.push(makeAction(normalizedInput, start, nameEnd, terminalInfo, null));
    const thresholds = parseThresholdSuffix(normalizedInput, nameEnd);
    if (thresholds.end <= nameEnd) return;
    if (normalizedInput.table && !thresholds.explicitSelf) {
      // A bare digit in a chart may be a rank, icon or duration.
      const { start:from, end } = originalSpan(normalizedInput, nameEnd, thresholds.end);
      if (!/[星★☆⭐]|家系|合[计計]|[总總][计計]/.test(normalizedInput.source.slice(from, end + 1))) return;
    }
    target.push(makeAction(normalizedInput, start, nameEnd, terminalInfo, thresholds));
  }

  function addNameCorrection(byStart, input, index, start, end, listItem) {
    if (end - start < 2 || byStart[start].some(action => action.end >= end)) return;
    let value = input.text.slice(start, end);
    if (/[○◎+]/.test(value)) return;
    const suffix = value.search(/(?:本[体體]|家系|至少|星)?(?:[0-9]|[零一二两兩三四五六七八九十](?=星))/);
    if (suffix >= 0) {
      if (suffix < 2 || parseThresholdSuffix(input, start + suffix).end !== end) return;
      end = start + suffix;
      value = value.slice(0, suffix);
      listItem = true;
    }
    let bestCost = Infinity;
    const best = new Map();
    for (const { entry, surface, matchKind } of index.spellings) {
      const restoreCircle = surface === value + "○";
      if (!restoreCircle && (listItem
        ? value.length < 4 || value.length !== surface.length
        : value.length < 3)) continue;
      const cost = fuzzyCorrectionCost(value, surface);
      if (cost === null || cost > bestCost || (listItem && cost !== 1)) continue;
      if (cost < bestCost) {
        best.clear();
        bestCost = cost;
      }
      if (!best.has(entry.key)) best.set(entry.key, {
        entry, matchKind:cost > 1 && surface.length >= 8 ? matchKind + "-multi" : matchKind
      });
    }
    if (best.size !== 1) return;
    addActionVariants(byStart[start], input, start, end, {
      ambiguous:false, terminal:best.values().next().value
    });
  }

  // Retain punctuation inside official names. These are extra candidates,
  // not hard splits: the segmenter still prefers a complete exact spelling.
  function addListCorrections(byStart, input, index, separator) {
    const { source, map } = input;
    let start = 0;
    for (let i = 1; i < map.length; i += 1) {
      if (map[i - 1].end >= map[i].start) continue;
      if (!separator.test(source.slice(map[i - 1].end, map[i].start))) continue;
      addNameCorrection(byStart, input, index, start, i, true);
      start = i;
    }
    if (start) addNameCorrection(byStart, input, index, start, map.length, true);
  }

  function addLongOcrFuzzyCandidates(byStart, normalizedInput, index) {
    const text = normalizedInput.text;
    const surfaces = index.spellings;

    for (let start = 0; start < text.length; start += 1) {
      const bySpan = new Map();
      for (const item of surfaces) {
        const circleBase = item.surface.endsWith("○") ? item.surface.slice(0, -1) : null;
        const maximumDistance = circleBase
          ? 0
          : Math.min(4, Math.max(1, Math.floor(item.surface.length * 0.25)));
        const minimumLength = circleBase
          ? circleBase.length
          : Math.max(2, item.surface.length - maximumDistance);
        const maximumLength = circleBase
          ? circleBase.length
          : item.surface.length + maximumDistance;
        for (let inputLength = minimumLength; inputLength <= maximumLength; inputLength += 1) {
          if (start + inputLength > text.length) continue;
          const input = text.slice(start, start + inputLength);
          let cost = null;
          if (circleBase) {
            if (input === circleBase) cost = 1;
          } else if (item.surface.length >= 4 && !/[0-9○◎+]/.test(input)) {
            cost = fuzzyCorrectionCost(input, item.surface);
          }
          if (cost === null) continue;
          const end = start + inputLength;
          const spanKey = String(end);
          if (!bySpan.has(spanKey)) bySpan.set(spanKey, []);
          bySpan.get(spanKey).push({ ...item, cost, end });
        }
      }

      for (const candidates of bySpan.values()) {
        const minimumCost = Math.min(...candidates.map((item) => item.cost));
        const best = candidates.filter((item) => item.cost === minimumCost);
        const uniqueTargets = new Map();
        for (const item of best) {
          const current = uniqueTargets.get(item.entry.key);
          if (!current || MATCH_PRIORITY[item.matchKind] > MATCH_PRIORITY[current.matchKind]) {
            uniqueTargets.set(item.entry.key, item);
          }
        }
        if (uniqueTargets.size !== 1) continue;
        const candidate = [...uniqueTargets.values()][0];
        let matchKind = candidate.matchKind;
        if (candidate.cost > 1 && candidate.surface.length >= 8) {
          matchKind = matchKind === "traditional-fuzzy"
            ? "traditional-fuzzy-multi"
            : "fuzzy-multi";
        }
        addActionVariants(byStart[start], normalizedInput, start, candidate.end, {
          ambiguous: false,
          terminal: { entry: candidate.entry, matchKind }
        });
      }
    }
  }

  function protectLongOcrNoisePhrases(byStart, normalizedInput) {
    const text = normalizedInput.text;
    const phrases = LONG_OCR_NOISE_PHRASES.map((phrase) => normalizeText(phrase));
    const ranges = [];
    for (let start = 0; start < text.length;) {
      const phrase = phrases
        .filter((item) => text.startsWith(item, start))
        .sort((left, right) => right.length - left.length)[0];
      if (!phrase) {
        start += 1;
        continue;
      }
      ranges.push({ start, end: start + phrase.length });
      start += phrase.length;
    }

    for (const range of ranges) {
      for (let start = 0; start < byStart.length; start += 1) {
        byStart[start] = byStart[start].filter((action) =>
          action.end <= range.start || action.start >= range.end
        );
      }
      const span = originalSpan(normalizedInput, range.start, range.end);
      byStart[range.start].push({
        type: "ignored",
        start: range.start,
        nameEnd: range.end,
        end: range.end,
        matchKind: "noise",
        confidence: 1,
        validationErrors: [],
        sourceText: normalizedInput.source.slice(span.start, span.end),
        span,
        shortUnsafe: false
      });
    }
  }

  function enumerateCandidates(normalizedInput, index, options = {}) {
    const text = normalizedInput.text;
    const byStart = Array.from({ length: text.length }, () => []);

    for (let start = 0; start < text.length; start += 1) {
      let node = index.trie;
      for (let cursor = start; cursor < text.length; cursor += 1) {
        node = node.children.get(text[cursor]);
        if (!node) break;
        if (!node.terminals.length) continue;
        const terminals = distinctEntries(node.terminals);
        if (terminals.length === 1) {
          addActionVariants(byStart[start], normalizedInput, start, cursor + 1, {
            ambiguous: false,
            terminal: terminals[0]
          });
        } else {
          addActionVariants(byStart[start], normalizedInput, start, cursor + 1, {
            ambiguous: true,
            entries: terminals,
            matchKind: "exact"
          });
        }
      }

      for (const prefixLength of index.prefixLengths) {
        const end = start + prefixLength;
        if (end > text.length) continue;
        const entriesByKey = index.prefixMap.get(text.slice(start, end));
        if (!entriesByKey) continue;
        const entries = [...entriesByKey.values()]
          .sort((left, right) => left.key.localeCompare(right.key, "zh-CN"));
        if (entries.length === 1) {
          addActionVariants(byStart[start], normalizedInput, start, end, {
            ambiguous: false,
            terminal: { entry: entries[0], matchKind: "prefix" }
          });
        } else {
          addActionVariants(byStart[start], normalizedInput, start, end, {
            ambiguous: true,
            entries: entries.map((entry) => ({ entry })),
            matchKind: "prefix"
          });
        }
      }

      // Stable de-duplication also prevents a canonical exact name and a
      // weaker prefix/alias for the same factor from producing duplicate DP
      // branches with identical semantics.
      const deduplicated = new Map();
      for (const action of byStart[start]) {
        const identity = action.type === "resolved"
          ? `${action.end}|${action.entry.key}|${action.minStars}|${action.minSelfStars}`
          : `${action.end}|ambiguous|${action.entries.map((entry) => entry.key).join(",")}|${action.minStars}|${action.minSelfStars}`;
        const current = deduplicated.get(identity);
        if (!current || MATCH_PRIORITY[action.matchKind] > MATCH_PRIORITY[current.matchKind]) {
          deduplicated.set(identity, action);
        }
      }
      byStart[start] = [...deduplicated.values()].sort((left, right) => {
        if (right.end !== left.end) return right.end - left.end;
        if (left.type !== right.type) return left.type === "resolved" ? -1 : 1;
        const priorityDelta = MATCH_PRIORITY[right.matchKind] - MATCH_PRIORITY[left.matchKind];
        if (priorityDelta) return priorityDelta;
        const leftKey = left.entry?.key || left.entries.map((entry) => entry.key).join(",");
        const rightKey = right.entry?.key || right.entries.map((entry) => entry.key).join(",");
        return leftKey.localeCompare(rightKey, "zh-CN");
      });
    }

    addNameCorrection(byStart, normalizedInput, index, 0, text.length, false);
    addListCorrections(byStart, normalizedInput, index, /[,，、;；|｜/／]/);
    if (/\s/.test(normalizedInput.source.trim())) {
      addListCorrections(byStart, normalizedInput, index, /[\s,，、;；|｜/／]/);
    }

    if (options.longOcr) {
      addLongOcrFuzzyCandidates(byStart, normalizedInput, index);
      protectLongOcrNoisePhrases(byStart, normalizedInput);
    }

    return byStart;
  }

  function emptyMetrics() {
    return {
      knownChars: 0,
      resolvedChars: 0,
      errors: 0,
      ambiguous: 0,
      quality: 0,
      matches: 0,
      prefixes: 0
    };
  }

  function addMetrics(base, action) {
    if (!action) return { ...base };
    const length = action.end - action.start;
    return {
      knownChars: base.knownChars + length,
      resolvedChars: base.resolvedChars + (action.type === "resolved" ? length : 0),
      errors: base.errors + action.validationErrors.length,
      ambiguous: base.ambiguous + (action.type === "ambiguous" ? 1 : 0),
      quality: base.quality + Math.round(action.confidence * 1000 * length),
      matches: base.matches + (action.type === "ignored" ? 0 : 1),
      prefixes: base.prefixes + (action.matchKind === "prefix" ? 1 : 0)
    };
  }

  function compareMetrics(left, right) {
    const comparisons = [
      left.knownChars - right.knownChars,
      right.errors - left.errors,
      left.resolvedChars - right.resolvedChars,
      right.ambiguous - left.ambiguous,
      left.quality - right.quality,
      right.prefixes - left.prefixes,
      right.matches - left.matches
    ];
    return comparisons.find((value) => value !== 0) || 0;
  }

  function segment(text, candidatesByStart, allowUnsafeShort) {
    const length = text.length;
    const dp = Array(length + 1);
    dp[length] = { metrics: emptyMetrics(), step: null };

    for (let position = length - 1; position >= 0; position -= 1) {
      let best = {
        metrics: { ...dp[position + 1].metrics },
        step: { type: "unknown", start: position, end: position + 1, next: position + 1 }
      };
      for (const action of candidatesByStart[position]) {
        if (!allowUnsafeShort && action.shortUnsafe) continue;
        const suffix = dp[action.end];
        if (!suffix) continue;
        const candidate = {
          metrics: addMetrics(suffix.metrics, action),
          step: { type: "match", action, next: action.end }
        };
        if (compareMetrics(candidate.metrics, best.metrics) > 0) best = candidate;
      }
      dp[position] = best;
    }

    const steps = [];
    let position = 0;
    while (position < length) {
      const step = dp[position].step;
      steps.push(step);
      position = step.next;
    }
    return { steps, metrics: dp[0].metrics };
  }

  function bestMatchKind(left, right) {
    return MATCH_PRIORITY[right] > MATCH_PRIORITY[left] ? right : left;
  }

  // Required (4) outranks high (1), medium (2) and low (3). An unmarked
  // repeat must not promote an explicitly optional factor to the default.
  function mergeGuideTiers(left, right) {
    if (left == null) return right;
    if (right == null) return left;
    return left === 4 || right === 4 ? 4 : Math.min(left, right);
  }

  function consolidateResolved(actions) {
    const byKey = new Map();
    const duplicateCounts = new Map();

    for (const action of actions) {
      const occurrence = {
        sourceText: action.sourceText,
        span: action.span,
        minStars: action.minStars,
        minSelfStars: action.minSelfStars,
        explicitTotal: action.explicitTotal,
        explicitSelf: action.explicitSelf,
        explicitTier: action.explicitTier,
        matchKind: action.matchKind,
        confidence: action.confidence
      };
      const current = byKey.get(action.entry.key);
      if (!current) {
        byKey.set(action.entry.key, {
          factor: action.entry.factor,
          key: action.entry.key,
          ...occurrence,
          occurrences: [occurrence]
        });
        continue;
      }

      duplicateCounts.set(action.entry.key, (duplicateCounts.get(action.entry.key) || 1) + 1);
      current.occurrences.push(occurrence);
      current.explicitTotal ||= action.explicitTotal;
      current.explicitSelf ||= action.explicitSelf;
      current.explicitTier = mergeGuideTiers(current.explicitTier, action.explicitTier);
      if (action.explicitTotal) {
        current.minStars = current.minStars === null
          ? action.minStars
          : Math.max(current.minStars, action.minStars);
      }
      if (action.explicitSelf) {
        current.minSelfStars = current.minSelfStars === null
          ? action.minSelfStars
          : Math.max(current.minSelfStars, action.minSelfStars);
      }
      current.matchKind = bestMatchKind(current.matchKind, action.matchKind);
      current.confidence = Math.max(current.confidence, action.confidence);
    }

    const warnings = [...duplicateCounts.entries()].map(([key, count]) => {
      const record = byKey.get(key);
      const name = String(record.factor?.name ?? record.factor?.factor_name ?? key);
      return {
        code: "duplicate-factor",
        key,
        count,
        message: `因子“${name}”出现 ${count} 次，已合并并采用最高的显式星级要求。`
      };
    });

    return { resolved: [...byKey.values()], warnings };
  }

  function collectUnknown(steps, normalizedInput) {
    const unknown = [];
    let runStart = null;
    let runEnd = null;
    const flush = () => {
      if (runStart === null) return;
      const span = originalSpan(normalizedInput, runStart, runEnd);
      unknown.push({
        text: normalizedInput.source.slice(span.start, span.end),
        normalized: normalizedInput.text.slice(runStart, runEnd),
        span
      });
      runStart = null;
      runEnd = null;
    };

    for (const step of steps) {
      if (step.type === "unknown") {
        if (runStart === null) runStart = step.start;
        runEnd = step.end;
      } else {
        flush();
      }
    }
    flush();
    return unknown;
  }

  /**
   * Recognize a punctuation-tolerant, concatenated factor request.
   *
   * The returned thresholds remain null when omitted. Invalid values are kept
   * verbatim and surfaced through errors; callers must respect canApply.
   */
  function recognizeSingleFactorText(text, index, options = {}) {
    if (!index || !index.trie || !index.prefixMap) {
      throw new TypeError("recognizeFactorText requires an index from buildCatalogIndex().");
    }
    const source = String(text ?? "");
    const literalName = normalizeLiteralName(source);
    const literalEntries = index.literalByName?.get(literalName) || [];
    const uniqueLiteralEntries = new Map(literalEntries.map((entry) => [entry.key, entry]));
    if (literalName && uniqueLiteralEntries.size === 1) {
      const entry = [...uniqueLiteralEntries.values()][0];
      const trimmedSource = source.trim();
      const start = source.indexOf(trimmedSource);
      const span = { start, end: start + trimmedSource.length };
      const occurrence = {
        sourceText: trimmedSource,
        span,
        minStars: null,
        minSelfStars: null,
        explicitTotal: false,
        explicitSelf: false,
        matchKind: "exact",
        confidence: 1
      };
      return {
        resolved: [{
          factor: entry.factor,
          key: entry.key,
          minStars: null,
          minSelfStars: null,
          explicitTotal: false,
          explicitSelf: false,
          matchKind: "exact",
          confidence: 1,
          sourceText: trimmedSource,
          span,
          occurrences: [occurrence]
        }],
        ambiguous: [],
        unknown: [],
        warnings: [],
        errors: [],
        coverage: 1,
        canApply: true
      };
    }

    const normalizedInput = normalizeWithMap(source);
    if (!normalizedInput.text) {
      return {
        resolved: [],
        ambiguous: [],
        unknown: [],
        warnings: [],
        errors: [],
        coverage: 0,
        canApply: false
      };
    }

    normalizedInput.table = options.table;
    const candidatesByStart = enumerateCandidates(normalizedInput, index, options);
    if (options.skillList && normalizedInput.text.includes("轰")) {
      // One-character shorthand needs an item boundary or an adjacent
      // recognized name. Avoid pulling it out of an unrelated phrase.
      const anchored = new Set();
      for (const group of candidatesByStart) {
        for (const action of group) {
          if (action.type !== "resolved" || action.end <= action.start + 1 || action.matchKind.includes("fuzzy")) continue;
          anchored.add(action.start);
          anchored.add(action.end);
        }
      }
      for (const [start, group] of candidatesByStart.entries()) {
        if (normalizedInput.text[start] !== "轰") continue;
        candidatesByStart[start] = group.filter(a => a.matchKind !== "alias" || a.end !== start + 1
          || !a.shortUnsafe || anchored.has(start) || anchored.has(a.end));
      }
    }
    let segmentation = segment(normalizedInput.text, candidatesByStart, true);
    const preliminaryCoverage = segmentation.metrics.knownChars / normalizedInput.text.length;
    if (preliminaryCoverage < 0.75 && !options.skillList && !/或下位白(?:技能)?$/.test(normalizedInput.text)) {
      segmentation = segment(normalizedInput.text, candidatesByStart, false);
    }

    const resolvedActions = [];
    const ambiguous = [];
    const ignoredActions = [];
    const errors = [];
    for (const step of segmentation.steps) {
      if (step.type !== "match") continue;
      const action = step.action;
      for (const validationError of action.validationErrors) {
        const factor = action.type === "resolved" ? action.entry.factor : null;
        errors.push({
          ...validationError,
          key: action.type === "resolved" ? action.entry.key : null,
          factor,
          sourceText: action.sourceText,
          span: action.span
        });
      }
      if (action.type === "resolved") {
        resolvedActions.push(action);
      } else if (action.type === "ambiguous") {
        ambiguous.push({
          sourceText: action.sourceText,
          span: action.span,
          minStars: action.minStars,
          minSelfStars: action.minSelfStars,
          explicitTotal: action.explicitTotal,
          explicitSelf: action.explicitSelf,
          matchKind: action.matchKind,
          confidence: action.confidence,
          candidates: action.entries.map((entry) => ({
            factor: entry.factor,
            key: entry.key,
            name: entry.name
          }))
        });
      } else if (action.type === "ignored") {
        ignoredActions.push(action);
      }
    }

    const consolidated = consolidateResolved(resolvedActions);
    const unknownResidue = collectUnknown(segmentation.steps, normalizedInput);
    const unknown = options.ignoreUnknownResidue
      ? unknownResidue.filter(item => /[○◎+]/.test(item.normalized))
      : unknownResidue;
    // Catalog/alias setup diagnostics remain available as index.issues. They
    // are not input warnings and therefore must not appear on every parse.
    const warnings = [
      ...consolidated.warnings,
      ...ignoredActions.map((action) => ({
        code: "ignored-line",
        text: action.sourceText,
        message: `已忽略未识别内容“${action.sourceText}”。`
      })),
      ...(options.ignoreUnknownResidue ? unknownResidue.filter(item => !/[○◎+]/.test(item.normalized)).map((item) => ({
        code: "ignored-residue",
        text: item.text,
        message: `已忽略“${item.text}”中的未识别字符。`
      })) : [])
    ];
    const coverage = Math.round(
      segmentation.metrics.knownChars / normalizedInput.text.length * 10000
    ) / 10000;
    const canApply = consolidated.resolved.length > 0
      && ambiguous.length === 0
      && unknown.length === 0
      && errors.length === 0;

    return {
      resolved: consolidated.resolved,
      ambiguous,
      unknown,
      warnings,
      errors,
      coverage,
      canApply
    };
  }

  // Structural labels belong to the guide, not the factor vocabulary. Keep
  // them out of fuzzy matching, and keep catalog names such as 不要丢下我 intact.
  const GUIDE_LABELS = new Map([
    [4, "必备 必備 必需 必须 必須 必带 必帶 必学 必學 必拿 必点 必點 刚需 剛需 必不可缺 必不可少"],
    [1, "推荐 推薦 建议 建議 强烈推荐 強烈推薦 优先 優先 高优先 高優先 高优先级 高優先級"],
    [2, "次选 次選 普通 次优先 次優先 中优先级 中優先級"],
    [3, "可选 可選 选学 選學 可学 可學 备选 備選 低优先级 低優先級 优先级低 優先級低"],
    ["skip", "不推荐 不推薦 不建议 不建議 不需要 不要 不要带 不要帶 不选 不選 不学 不學 不带 不帶 无需 無需 避雷"],
    [null, "蓝因子 藍因子 红因子 紅因子 绿因子 綠因子 白因子 固有技能 白技能 金技能 技能优先级 技能優先級 优先级 優先級 其他 非必需 非必须 非必备 不是必备 不是必需"]
  ].flatMap(([tier, labels]) => labels.split(" ").map(label => [label, tier])));
  const RUN_STYLES = new Map([
    ["领跑","领跑"], ["領跑","领跑"], ["领头","领跑"], ["領頭","领跑"], ["逃","领跑"],
    ["跟前","跟前"], ["前列","跟前"], ["居中","居中"], ["后追","后追"], ["後追","后追"]
  ]);
  const STYLE_NAME = "(?:" + [...RUN_STYLES.keys()].join("|") + ")";
  // The list alternative has no label capture. It is only a counter if the
  // section itself starts with a number (速度 3、耐力 means three stars).
  const GUIDE_MARKER = new RegExp(
    "([【(\\[]?)(" + STYLE_NAME + ")?("
    + [...GUIDE_LABELS.keys()].sort((a, b) => b.length - a.length).join("|")
    + "|t(?:ier)?[ \\t]*\\d+(?:\\.\\d+)?)(?:的?(?:[红紅蓝藍绿綠白金]?技能|[红紅蓝藍绿綠白]?因子))?([】)\\]]?)"
    + "|[①-⑳]|\\(\\d{1,2}\\)|\\d{1,2}[.、)](?!\\d)|\\+(?=\\s*\\p{L})", "giu"
  );

  function guideLevel(label) {
    if (GUIDE_LABELS.has(label)) return GUIDE_LABELS.get(label);
    // Only an explicit requirement can set tier 4. Unknown T levels reset
    // the previous heading and are reported to the player.
    return /^t(?:ier)?\s*[0-3]$/i.test(label) ? Math.max(1, Number(label.at(-1))) : null;
  }

  function startsWithFactor(text, offset, index) {
    let node = index.trie;
    for (const character of text.slice(offset)) {
      for (const unit of normalizeText(character)) {
        node = node.children.get(unit);
        if (!node) return false;
        if (node.terminals.length) return true;
      }
    }
    return false;
  }

  // Ask the segmenter where the last name starts rather than treating the
  // comma in 向着，更远的地方…… as an item boundary.
  function lastItemStart(part, index) {
    const parsed = recognizeSingleFactorText(part, index);
    if (!parsed.canApply) return part.search(/[^,，、;；|｜/／。]+$/);
    let start = 0;
    for (const item of parsed.resolved) {
      start = Math.max(start, item.occurrences.at(-1).span.start);
    }
    return start;
  }

  // Only consume a complete title. Bare 领跑 on a line is a valid red factor.
  function skillHeading(line) {
    const title = line.match(/^\s*(?:【|\[)?([^:】\]\r\n]{1,30})(?:[】\]]\s*:?|:|$)/);
    if (!title) return null;
    const label = title[1].replace(/\s/g, "");
    if (/^(?:(?:种马|種馬)白因子(?:选择|選擇)?|白因子(?:选择|選擇))$/.test(label)) {
      return { length:title[0].length, style:null };
    }
    const green = label.match(/^(.+?)(?:有效)?[绿綠]$/);
    if (green && GUIDE_LABELS.has(green[1])) {
      return { length:title[0].length, style:null, tier:guideLevel(green[1]) };
    }
    const prefix = green ? green[1] : label.replace(/[红紅蓝藍绿綠白金]?技能$/, "");
    const hasSkills = prefix !== label;
    if (!hasSkills && !/[:】\]]/.test(title[0])) return null;
    if ((hasSkills && !prefix) || /^(?:通用|共通|全跑法)$/.test(prefix)) {
      return { length:title[0].length, style:null };
    }
    if (RUN_STYLES.has(prefix)) return { length:title[0].length, style:RUN_STYLES.get(prefix) };
    const style = [...RUN_STYLES.keys()].find(name => prefix.startsWith(name));
    const level = style && prefix.slice(style.length);
    if (GUIDE_LABELS.has(level)) return { length:title[0].length, style:RUN_STYLES.get(style), tier:guideLevel(level) };
    return null;
  }

  // Preserve source offsets when removing a role note or an alternative
  // translation. Keep (本体2), (必备), and punctuation inside names intact.
  function maskGuideNotes(line, index) {
    const blank = token => " ".repeat(token.length);
    let text = line.replace(/(?<=^|[\p{L}\p{N}○◎+）)])\s*[(（]\s*([^()（）\r\n]{1,32})\s*[)）]/gu, (token, body, at) => {
      if (at === 0 && !startsWithFactor(line, token.length, index)) return token;
      const note = body.trim();
      const translation = /^(?:日服|外服|台服|臺服|国服|國服|日版|台版)(?:叫|称为|稱為|译作|譯作|名[为為]?|[:：])/.test(note);
      const aside = /(?:不产出|不產出|不提供|不给|不給|套刚需|套剛需)$|^[绿綠][速耐力智根毅]$/.test(note);
      return RUN_STYLES.has(note) || translation || aside ? blank(token) : token;
    });
    if (text.includes("以及")) {
      text = text.replace(/(?<=[,，、])\s*以及\s*/g, (token, at) =>
        startsWithFactor(text, at + token.length, index) ? blank(token) : token);
    }
    // Repair the documented 先峰 typo only alongside a TW spelling and
    // the verified 先鋒 translation. Never fuzzy-match arbitrary short names.
    const pioneer = text.includes("先峰") && lookupSurface(index, "先鋒")?.terminals;
    if (pioneer?.length === 1 && pioneer[0].matchKind === "traditional" && pioneer[0].entry.name === "抢先"
      && !lookupSurface(index, "先峰")?.terminals.length
      && index.aliases.some(a => a.matchKind === "traditional" && text.includes(a.alias) && a.alias !== "先鋒")) {
      text = text.replace(/(?<=^|[\s:：、,，+＋/／])先峰(?=$|[\s、,，+＋/／])/g, "先鋒");
    }
    return text;
  }

  // 领跑/跟前弯道 is a choice of styles. 领跑直线/弯道 asks for
  // both skills. Do not expand a list of standalone red factors.
  const STRAIGHT_OR_CORNER = "(?:弯道|彎道|直线|直線)";
  const SKILL_PAIR = new RegExp(
    "(?<![\\p{L}\\p{N}/／])(?:"
    + "(?<styles>" + STYLE_NAME + "(?:\\s*[/／、]\\s*" + STYLE_NAME + "){1,3}|跑法)"
    + "\\s*(?<skill>" + STRAIGHT_OR_CORNER + "|诀窍|訣竅)(?<mark>[○◎+]?(?:\\s*[0-9０-９]+星?)?)"
    + "|(?<prefix>" + STYLE_NAME + "|英里|一哩|[短中长長]距[离離])"
    + "(?<first>" + STRAIGHT_OR_CORNER + "[○◎]?)\\s*[/／]\\s*(?<second>" + STRAIGHT_OR_CORNER + "[○◎]?)"
    + ")(?![\\p{L}\\p{N}])", "gu"
  );

  function expandSkill(text, index) {
    const result = recognizeSingleFactorText(text, index);
    const [item] = result.resolved;
    if (result.resolved.length === 1 && Number(item.factor.type) === 4 && !result.unknown.length
      && !item.matchKind.includes("fuzzy")) return result;
    // An unavailable variant must not fall back to a red factor.
    return { ...result, canApply:false, resolved:[], coverage:0,
      unknown:[{ text, normalized:normalizeText(text), span:{start:0,end:text.length} }] };
  }

  function guideContext(original, text, index) {
    if (/^\s*(?:其中)?(?:[标標][红紅]|[红紅]色|加粗).*(?:必|要[带帶]|[刚剛]需)/.test(text)) {
      return "原文用颜色或粗体标出必需项。纯文本没有这些格式，请自行核对。";
    }
    // These numbers describe the trained runner, not inherited stars.
    if (/回复值|回復值|[0-9]{3,5}\s*(?:持久力|耐力|速度|力量|智力|毅力).*(?:%|回复|回復)/.test(text)) {
      return "已跳过面板属性和回复量。";
    }
    // A character tier list often contains repeated parenthesized styles.
    // A real list of named skills with role notes still parses in full.
    const tier = text.match(/^\s*t(?:ier)?\s*\d+\s*:\s*/i);
    if (tier && original !== text && (original.match(/[(（](?:领跑|领头|跟前|前列|居中|后追|後追)[)）]/g) || []).length >= 2
      && !recognizeSingleFactorText(text.slice(tier[0].length), index).canApply) {
      return "已跳过角色强度榜和跑法注释。";
    }
    return null;
  }

  // Only move an explicit star count before a complete catalog spelling.
  // Bare numbers such as 2速3智 may refer to support cards.
  function moveLeadingStars(part, index) {
    if (!/[星★⭐☆]/.test(part)) return part;
    let previousEnd = 0;
    return part.replace(/(^|[:：、,，;；|+＋]|(?<!\s)\s)(\s*)([-−－]?(?:[0-9０-９]+(?:[.．][0-9０-９]+)?|[零一二两兩三四五六七八九十])\s*[星★⭐☆])(\s*)([\p{L}○◎]+)(?=$|[\s、,，;；|+＋（(])/gu,
      (full, sep, space, stars, gap, name, at) => {
        if (/\s/.test(sep) && at !== previousEnd) return full;
        if (!lookupSurface(index, name)?.terminals.length) return full;
        previousEnd = at + full.length;
        return sep.replace(/[+＋]/, "、") + space + name + gap + stars.replace(/[★⭐☆]/, "星");
      });
  }

  function appendGuideSkills(rows, row) {
    const { text:part, start } = row;
    const combo = row.compact ? /(?<!\d)[三3]走位/g : /(?<![^\s,，、:：])[三3]走位(?=$|[\s,，、])/g;
    if (part.includes("走位")) {
      let from = 0;
      for (const match of part.matchAll(combo)) {
        const end = match.index + match[0].length;
        const before = part.slice(from, match.index);
        if (normalizeText(before)) appendGuideSkills(rows, { ...row, text:before, start:start + from, end:start + match.index });
        rows.push({ ...row, text:match[0], start:start + match.index, end:start + end, positions:true });
        from = end;
      }
      if (from) {
        if (normalizeText(part.slice(from))) appendGuideSkills(rows, { ...row, text:part.slice(from), start:start + from });
        return true;
      }
    }
    let from = 0;
    function addRow(to, expansion) {
      const text = part.slice(from, to);
      if (normalizeText(text)) {
        rows.push({ ...row, text, start:start + from, end:start + to, ...expansion });
      }
      from = to;
    }
    for (const match of part.matchAll(SKILL_PAIR)) {
      const { styles, skill, mark, prefix, first, second } = match.groups;
      const end = match.index + match[0].length;
      if (styles) {
        const suffix = (({ 彎道:"弯道", 直線:"直线", 訣竅:"诀窍" })[skill] ?? skill) + mark;
        const names = styles === "跑法" ? [...new Set(RUN_STYLES.values())]
          : styles.split(/[/／、]/).map(s => RUN_STYLES.get(s.trim()));
        if (new Set(names).size < 2) continue;
        addRow(match.index);
        addRow(end, { shared:{ names, suffix } });
      } else {
        const base = RUN_STYLES.get(prefix) ?? prefix.replace("一哩","英里").replace("長","长").replace("離","离");
        const full = tail => base + tail.replace("彎","弯").replace("線","线");
        addRow(match.index);
        addRow(match.index + prefix.length + first.length, { expanded:full(first) });
        from = end - second.length;
        addRow(end, { expanded:full(second) });
      }
    }
    if (!from) rows.push(row);
    else addRow(part.length);
    return from > 0;
  }

  const GUIDE_COMMENT = /^\s*(?:说明|說明|备注|備註|注意|解析|注)\s*[:：]/;

  // Rich-text copies can flatten several style sections onto a single
  // line. Split only at another complete title, retaining source offsets.
  function* guideLines(source) {
    for (const line of source.matchAll(/[^\r\n]+/g)) {
      const raw = line[0];
      if (!raw.trim()) continue;
      let start = 0;
      if (/[:：】\]］]/.test(raw) && !GUIDE_COMMENT.test(raw)) {
        const titles = /(?:[【\[［]|(?<=[\s,，;；。|｜]))(?=[领領跟前居后後逃通共全])/g;
        for (const { index:at } of raw.matchAll(titles)) {
          if (!at || !skillHeading(raw.slice(at, at + 36).replace(/[：［］]/g, c => c.normalize("NFKC")))) continue;
          const prefix = raw.slice(start, at);
          if (!normalizeText(prefix)) continue;
          yield { original:prefix, offset:line.index + start };
          start = at;
        }
      }
      yield { original:raw.slice(start), offset:line.index + start };
    }
  }

  // These short forms are used in skill lists. Do not put them in the
  // general trie: a word in a caption is not necessarily a requested skill.
  const TABLE_NAMES = {
    "北黑大":"胜利凯歌，嘿呦！", "北黑继承":"胜利凯歌，嘿呦！", "星云继承":"愿者上钩",
    "神鹰继承":"胜利者☆飞扑", "丸善继承":"红焰档/LP1211-M", "喜马":"优俊少女爱好者",
    "白垂":"回避失速优俊少女", "金垂":"不停步的女孩", "彼方":"向着，更远的地方……",
    "登龙":"登天之龙", "轰":"震天高呼！特雷森后援团！！"
  };
  // Keep the written stat and the enhanced marker. A bare 真谛 cannot
  // select any one of these families.
  for (const stat of "速耐力毅智心") {
    for (const mark of ["", "+"]) TABLE_NAMES["真谛" + stat + mark] = "比赛的真谛·" + stat + mark;
  }
  const POSITION_SKILLS = ["危险回避", "位置感", "点燃青春·智"];
  const tableIndexes = new WeakMap();
  const seedIndexes = new WeakMap();

  // Derived from hint-finder/data/cn.json by scripts/build-guide-scopes.mjs.
  const TABLE_GREEN_SKILLS = new Set(["东京赛场○","中山赛场○","交流重赏○","京都赛场○","伏兵○","共鸣","冬季优俊少女○","冬季优俊少女◎","冬日寒风","函馆赛场○","初夏疾风","后追诀窍○","夏季优俊少女○","夏季优俊少女◎","夜间赛○","大井赛场○","孤狼","对抗意识○","小仓赛场○","居中诀窍○","幸运7","彻底盯紧○","急弯○","投机取巧","擅长内道○","擅长外道○","擅长迈步","春季优俊少女○","晴天○","札幌赛场○","标准距离○","泥巴大师","独行侠○","玩泥巴○","玩泥巴◎","盛冈赛场○","秋季优俊少女○","自信十足","自制力","船桥赛场○","良场地○","良场地◎","良场地恶煞","超级幸运7","跟前诀窍○","路况不佳○","逆时针○","阪神赛场○","阴天○","隆尚赛场○","雨天○","雪天○","非标准距离○","顺时针○","顺时针◎","顺时针恶煞","领跑诀窍○"]);
  const TABLE_SKILL_SCOPES = [
    ["领跑",["先发制人","准备压制","危险回避","坚韧不拔","抢先","拼尽全力","活泼优俊少女","疾步","第二支箭","第六感","绝影","输出1000%！","逃亡者","逃脱术","重新开始","随势而动","领跑弯道○","领跑的骄傲","领跑直线○","领跑者","领跑诀窍○"]],
    ["跟前",["上进心","不屈的精神","保留体力","决心的直线下坡","准备突围","势不可挡","大展身手","大胃王","干扰","怪物","打飞它吧！","正面较量","步伐稳健","比赛策略家","气势如虹","游刃有余","滴水不漏","直线下坡","短兵相接","稳步紧追","营养补给","跟前弯道○","跟前直线○","跟前诀窍○","轻巧舞步","迈向胜利","进攻姿态","速度之星","重振旗鼓","锁定目标","风云之志"]],
    ["居中",["不顾一切","准备外道超越","努力家","努力者","勇往直前","十万火急","十万马力","压力","向前抢位","大局观","大胆无畏","始于足下","威风堂堂","居中弯道○","居中弯道◎","居中直线○","居中直线◎","居中诀窍○","平静的呼吸","开始行动","换乘能手","无畏之心","最高档位","浑然忘我","满溢的热情","潜伏状态","登天之龙","百万马力","稍作休息","突击之魂","观察能力","超越架势","迅速果断","锐利目光","锐利脚步","锐脚一闪","锐脚圆刃","马力全开"]],
    ["后追",["一鼓作气","倾尽全力的步伐","冷静","后方待机","后追弯道○","后追弯道◎","后追直线○","后追诀窍○","强攻策略","放学后的乐趣","月影圆刃","沉着冷静","沉睡的狮子","犀利步伐","率先发力","疾风怒涛","看穿","知天命者","破局之策","策士","视线","超群冲刺","超群的犀利步伐","迫近的暗影"]]
  ];
  const exclusiveStyle = new Map(TABLE_SKILL_SCOPES.flatMap(([role, names]) => names.map(name => [name, role])));

  function skillTableIndex(index, seed = false) {
    const cache = seed ? seedIndexes : tableIndexes;
    if (!cache.has(index)) {
      const skill = entry => seed || [3, 4].includes(Number(entry.factor.type));
      const aliases = index.aliases.filter(a => skill(a.target)).map(a => ({
        alias:a.alias, target:a.target.key, matchKind:a.matchKind
      }));
      for (const [alias, name] of Object.entries(TABLE_NAMES)) {
        const targets = index.literalByName.get(normalizeLiteralName(name));
        if (targets?.length === 1 && skill(targets[0]) && !lookupSurface(index, alias)?.terminals.length) {
          aliases.push([alias, targets[0].key]);
        }
      }
      // An omitted circle at the end of a table cell is common even in
      // three-character skills. Never supply an omitted ◎ or +.
      for (const entry of index.entries) {
        if (seed && Number(entry.factor.type) === 6 && entry.name.endsWith("剧本")) {
          const base = entry.name.slice(0, -2);
          if (base.length >= 2 && !lookupSurface(index, base)?.terminals.length &&
            lookupSurface(index, entry.name)?.terminals.length === 1) aliases.push([base, entry.key]);
        }
        if (!skill(entry) || !entry.name.endsWith("○")) continue;
        const base = entry.name.slice(0, -1);
        if (!lookupSurface(index, base)?.terminals.length && lookupSurface(index, entry.name)?.terminals.length === 1) {
          aliases.push([base, entry.key]);
        }
      }
      cache.set(index, buildCatalogIndex(index.entries.filter(skill).map(e => e.factor), { aliases }));
    }
    return cache.get(index);
  }

  const ROLE_HEADING = new RegExp("^(" + STYLE_NAME + ")(推荐|选学|必学|有必学|优先|可学|不推荐|不学)(?:\\s*[:：]|$)");
  const COLUMN_TITLE = new RegExp("^技能推荐\\s*(" + STYLE_NAME + "(?:\\s*[/／、]\\s*" + STYLE_NAME + "){1,3})$");
  const COLUMN_LEVEL = /^(必学|高优先级?|次优先|欠优先|优先级低|尤先级低)\s*[:：]/;
  const TABLE_LEVEL = /^(?:[Tt]([0-3Oo])\s*)?(必学|必须学习|优秀(?:技能)?|高效|推荐学习)$/;
  const REFERENCE_LEVELS = new Map([["优先学习",1], ["可选学习",3], ["一般收益",3]]);

  // In a flattened pair of columns, "领跑/跟前" alone gives no boundary.
  // Require a fresh cycle of ordered labels for every role in the title.
  function columnStarts(lines, roles) {
    const starts = new Map();
    let last = 0;
    for (const line of lines) {
      const label = line.text.match(COLUMN_LEVEL)?.[1];
      if (!label) continue;
      const rank = label === "必学" ? 1 : label.startsWith("高") ? 2 : label.endsWith("低") ? 4 : 3;
      if (rank === 1) {
        if (starts.size && last < 3) return null;
        starts.set(line.start, roles[starts.size]);
      } else if (!last || rank <= last) return null;
      last = rank;
    }
    return starts.size === roles.length && last >= 3 && new Set(roles).size === roles.length ? starts : null;
  }

  // Some infographics place a character-specific recovery recipe below
  // the general skills. OCR may put the caption AFTER its icons. Look for
  // the formula, not a particular character, and never cross a new title.
  function markRecoveryNotes(lines) {
    const boundary = /^(?:领跑|跟前|居中|后追|绿技能|通用|技能)[^\s]{0,3}(?:推荐|选学|必学|回复)$/;
    const formula = /回复点法|[中末][盘期]回复.*[+＋]|固有需要依靠.*回复|帽思路.*回复|回复求稳/;
    const beginning = /^(?:777|U\s*=\s*ma[2²]|放学后的乐趣|[+＋])/i;
    let found = false;
    for (const [i, line] of lines.entries()) {
      if (!formula.test(line.text)) continue;
      let from = i;
      for (let j = i - 1; j >= 0 && j >= i - 9; j -= 1) {
        if (boundary.test(lines[j].text) || lines[j].aside) break;
        if (beginning.test(lines[j].text)) from = j;
      }
      let end = i;
      for (let j = i + 1; j < lines.length && j <= i + 5; j += 1) {
        if (boundary.test(lines[j].text) || ROLE_HEADING.test(lines[j].text)) break;
        if (lines[j].text.length > 12 && !formula.test(lines[j].text)) break;
        end = j;
      }
      for (let j = from; j <= end; j += 1) lines[j].aside = true;
      found = true;
    }
    return found;
  }

  // When two columns have been read across the page, only use the actual
  // skill restrictions as anchors. A debuff targeting a role need not be
  // restricted to that role. Never infer a mandatory tier from a column.
  function arrangeTableRows(rows, index, { matrixLabels, list, note }) {
    const styles = new Set(rows.map(r => r.style).filter(Boolean));
    if (!matrixLabels && (!list || styles.size < 2)) return rows;
    const scoped = [];
    const cells = [];
    for (const row of rows) {
      if (row.expanded || row.shared || row.positions || row.compact) continue;
      row.result ??= recognizeTableCell(row, index);
      const result = row.result;
      if (result.resolved.length !== 1 || result.errors.length || result.ambiguous.length || result.unknown.length) continue;
      const [item] = result.resolved;
      if (matrixLabels) {
        if (item.matchKind.includes("fuzzy")) continue;
        cells.push(row);
      }
      if (Number(item.factor.type) !== 4) continue;
      const role = exclusiveStyle.get(item.factor.name) ?? exclusiveStyle.get(item.factor.lowerSkillName);
      if (role && (matrixLabels || styles.has(role))) {
        row.scope = role;
        scoped.push(row);
      }
    }
    if (matrixLabels) {
      // Headers can survive in just one column. Keep those blocks only when
      // corroborated by an exclusive skill and free of conflicting anchors.
      const counts = new Map();
      const confirmed = new Set();
      const conflicts = new Set();
      for (const row of scoped) {
        if (!counts.has(row.scope)) counts.set(row.scope, new Set());
        counts.get(row.scope).add(row.result.resolved[0].factor.num);
        const label = matrixLabels.get(row.group);
        if (!label || label === "通用") continue;
        if (label === row.scope || (label === "大差距领跑" && row.scope === "领跑")) confirmed.add(row.group);
        else conflicts.add(row.group);
      }
      const anchored = [...counts.values()].filter(ids => ids.size >= 2).length >= 2;
      const kept = [];
      for (const row of cells) {
        const label = matrixLabels.get(row.group);
        if (label === "通用" && !row.scope) {
          kept.push({ ...row, style:null, tier:null });
        } else if (anchored && confirmed.has(row.group) && !conflicts.has(row.group)) {
          kept.push({ ...row, style:label, tier:null });
        } else if (anchored && row.scope && counts.get(row.scope).size >= 2) {
          kept.push({ ...row, style:row.scope, tier:null });
        }
      }
      if (kept.length) note("各栏文字交错，只列出归属明确的技能。其他技能可单独粘贴。");
      return kept;
    }
    // Only uncorrected, independent names can establish a column. An
    // explicit role in a straight/corner skill identifies its own row.
    const evidence = new Map();
    for (const row of scoped) {
      if (row.result.resolved[0].matchKind.includes("fuzzy")) continue;
      const key = row.group + ":" + row.scope;
      if (!evidence.has(key)) evidence.set(key, new Set());
      evidence.get(key).add(row.result.resolved[0].factor.num);
    }
    let moved = false;
    let previous = -1;
    for (const [i, row] of rows.entries()) {
      if (!row.scope) continue;
      const last = rows[previous];
      const previousIndex = previous;
      const cell = row.result.resolved[0];
      const corrected = cell.matchKind.includes("fuzzy");
      if (!corrected) previous = i;
      if (row.scope === row.style || (!row.style && !row.passive) || row.tier === 4
        || (row.style === "大差距领跑" && row.scope === "领跑")) continue;
      const explicitRole = !corrected && /^(?:领跑|跟前|居中|后追)(?:弯道|直线|诀窍)[○◎]?$/.test(cell.factor.name);
      const corroborated = (evidence.get(row.group + ":" + row.scope)?.size ?? 0) >= 2;
      if (!row.passive && !explicitRole && !corroborated) continue;
      if (corroborated && !corrected && last?.scope === row.scope && last.group === row.group) {
        for (let j = previousIndex + 1; j < i; j += 1) {
          const between = rows[j];
          if (!between.passive && !between.scope && between.result?.resolved.every(item => Number(item.factor.type) === 4)) {
            between.style = row.scope;
          }
        }
      }
      row.style = row.scope;
      moved = true;
    }
    // A green-skill heading is frequently pulled up into the middle of two
    // columns. Only actual green skills belong in every style. Where a
    // column has exclusive anchors, keep its other cells in that column.
    const shared = item => TABLE_GREEN_SKILLS.has(item.factor.name)
      || TABLE_GREEN_SKILLS.has(item.factor.lowerSkillName) || /^比赛的真谛·心[+]?$/u.test(item.factor.name);
    const anchors = scoped.filter(row => row.passive);
    if (anchors.length) {
      const first = anchors[0];
      let current = first;
      for (const row of rows) {
        if (!row.passive || row.group !== first.group) continue;
        if (row.scope) current = row;
        if (row.result?.resolved.length && !row.result.resolved.every(shared)) {
          row.style = current.scope;
          if (row.result.unknown.some(u => /^(和|以及|还有)$/.test(u.normalized))) {
            row.result.resolved = [];
            note("已跳过插在绿技能栏中的解说文字。");
          }
        }
      }
    }
    if (moved) note("部分技能与所在栏的跑法不符，已按技能适用跑法分开。");
    return rows;
  }

  function skillTable(source, index) {
    if (!/技能(?:推荐|参考|名称|梯度[表榜]|加点推荐|[（(])/.test(source)) return null;
    const lines = [];
    for (const m of source.matchAll(/[^\r\n]+/g)) {
      const text = m[0].replace(/^[\s●•◆]+/, "").trimEnd();
      if (text) lines.push({ text, start:m.index + m[0].indexOf(text) });
    }
    if (lines.length < 4) return null;
    const title = lines[0].text;
    const reference = /^(?:大差距)?(?:领头|领跑|前列|跟前|居中|后追)技能参考$/.test(title);
    const columns = title.match(COLUMN_TITLE);
    const roles = lines.filter(l => ROLE_HEADING.test(l.text));
    const compact = Boolean(columns) || (title === "技能推荐" && roles.length >= 2 && roles.some(l => /[:：]/.test(l.text)));
    const chart = /技能梯度[表榜]|技能加点推荐|技能推荐[（(].+跑法[）)]/.test(source);
    const panels = lines.some(l => /^技能[（(](?:必学|可学技能|高优先级|领跑|跟前|居中|后追)[）)]$/.test(l.text))
      || lines.some(l => l.text === "技能名称") && lines.some(l => l.text.startsWith("推荐来源"));
    const list = !compact && /技能推荐$/.test(title) && roles.length >= 2;
    const matrix = lines.filter(l => l.text === "技能推荐").length > 1;
    if (!compact && !chart && !panels && !list && !matrix && !reference) return null;
    // Explicit mixed factor requests still use the standard star parser.
    if (/(?:^|\n)\s*(?:[红蓝绿白]因子|本体)\s*[:：]/.test(source)) return null;
    const warnings = [];
    const note = message => {
      if (!warnings.some(w => w.message === message)) warnings.push({code:"guide-context", message});
    };
    const unclear = () => {
      note("多列技能在文字中交错，无法确定跑法。请单独粘贴需要的一栏。");
      return {rows:[], warnings, structured:true};
    };
    const starts = columns && columnStarts(lines, columns[1].split(/\s*[/／、]\s*/).map(role => RUN_STYLES.get(role)));
    if (columns && !starts) return unclear();
    if (list && markRecoveryNotes(lines)) note("已跳过单独列出的回复点法。");
    const ladderStyle = lines.map(l => l.text.match(/^技能梯度[表榜][（(](.+?)[）)]$/)?.[1]).find(Boolean);
    const onlyStyle = RUN_STYLES.get(ladderStyle) ?? (ladderStyle === "大差距领跑" ? "领跑" : null);
    const interleaved = matrix && !list && !chart && !panels && !compact;
    const matrixLabels = interleaved ? new Map() : null;
    const rows = [];
    let style = null;
    let tier = null;
    let group = 0;
    let sectionStart = 0;
    let inheritOnly = false;
    let passive = false;
    let seed = false;
    let collapsed = false;
    let aside = false;
    let active = !list && !compact;
    function section(nextStyle, level, onlyInherited = false) {
      if (sectionStart !== rows.length || style !== nextStyle || level === null) collapsed = false;
      if (group && sectionStart === rows.length && typeof tier === "number" && typeof level === "number"
        && style === nextStyle && tier !== level) {
        note("分档标题挤在一起，这一段按未标注处理。");
        collapsed = true;
      }
      style = nextStyle;
      tier = collapsed && level !== "skip" ? null : level;
      passive = false;
      seed = false;
      inheritOnly = onlyInherited;
      active = true;
      sectionStart = rows.length;
      group += 1;
    }

    function append(text, start) {
      if (!active || !text.trim()) return;
      if (tier === "skip") {
        warnings.push({code:"excluded-section", text:text.trim()});
        return;
      }
      if (!compact && (normalizeText(text).length < 2 && text !== "轰" || /^\d+$/.test(text) && text !== "777")) return;
      appendGuideSkills(rows, { text, start, end:start + text.length, tier, style, group, inheritOnly,
        passive, seed, table:true, compact });
    }

    for (const [lineNumber, line] of lines.entries()) {
      let { text, start } = line;
      if (line.aside) continue;
      if (/^激活\s*Windows/i.test(text)) break;
      if (/^(?:不推荐|不建议|不学|不用学|不要学|无需|避雷)(?:[：:]|$)/.test(text)) {
        section(style, "skip");
        const colon = text.search(/[：:]/);
        if (colon >= 0) append(text.slice(colon + 1), start + colon + 1);
        continue;
      }
      if (/(?:以下|本期|本次|^注).*(?:不推荐学习|不建议学习)|^(?:※?注意[，,]|本期无效|千万[别別]学)|配卡可考虑使用/.test(text)) {
        active = false;
        note("已跳过说明和不推荐的技能。");
        continue;
      }
      if (/^注(?:释)?[:：]/.test(text)) {
        if (compact) break;
        continue;
      }
      if (reference) {
        if (lineNumber === 0) continue;
        if (GUIDE_LABELS.has(text) || REFERENCE_LEVELS.has(text)) {
          section(null, REFERENCE_LEVELS.get(text) ?? guideLevel(text));
          continue;
        }
        if (/学习|携带|收益|高优先级|需要|注意|马娘|搭配|不推荐|本期|这期|^注|仅为|下位|建议/.test(text)) continue;
      }
      if (list && /^.{1,8}(?:回复|绿)技能[（(]需要/.test(text)) {
        aside = true;
        note("已跳过单独列出的角色搭配。");
      }
      if (aside) {
        if (!ROLE_HEADING.test(text) && !/^(?:领跑|跟前|居中|后追)(直线|弯道)/.test(text)) continue;
        aside = false;
      }
      if (list && /^(?:技能方面大家|巅峰杯剧本技能|部分金技能|仅供参考|.+帽推荐)/.test(text)) {
        active = false;
        continue;
      }
      if (/^(?:例如|萌新|本期.+(?:较多|内卷)|.+跑法缺少|.+帽这期|其余跑法|(?:领跑|跟前|居中|后追)回复?$)/.test(text)) continue;
      if (line === lines[0] && (columns || /技能推荐$/.test(text))) continue;
      if (matrixLabels) {
        if (text === "大差距" && lines[lineNumber + 1]?.text === "领跑") continue;
        const longLead = /^(?:大逃|大差距领跑)$/.test(text) || (text === "领跑" && lines[lineNumber - 1]?.text === "大差距");
        const label = longLead ? "大差距领跑" : /^(?:通用|通用技能|共通技能)$/.test(text) ? "通用" : RUN_STYLES.get(text);
        if (label || text === "技能推荐") {
          // Adjacent labels without any intervening cells have lost their
          // boundaries. Do not attach the flattened list to the last title.
          const stacked = matrixLabels.has(group) && sectionStart === rows.length;
          section(null, null);
          if (label) matrixLabels.set(group, stacked ? null : label);
          continue;
        }
      }
      if (/^(?:通用继承固有|种马因子推荐|通用技能|共通技能|绿技能推荐|通用|常规绿技能一览)(?:[：:]|$)/.test(text)) {
        section(null, null);
        passive = list && text.startsWith("绿技能推荐");
        seed = text.startsWith("种马因子推荐");
        const colon = text.search(/[：:]/);
        if (colon >= 0) append(text.slice(colon + 1), start + colon + 1);
        continue;
      }
      const header = text.match(ROLE_HEADING);
      if (list && /^(?:大逃|大差距领跑)推荐(?:回复)?$/.test(text)) {
        section("大差距领跑", null);
        continue;
      }
      if (header) {
        const level = header[2] === "有必学" ? 1 : guideLevel(header[2]);
        section(RUN_STYLES.get(header[1]), level, list && header[2] === "选学");
        text = text.slice(header[0].length);
        start += header[0].length;
      } else if (compact) {
        const label = text.match(COLUMN_LEVEL);
        if (label) {
          section(starts?.get(line.start) ?? style, guideLevel(label[1].replace(/^欠/, "次").replace(/^尤/, "优")));
          start += label[0].length;
          text = text.slice(label[0].length);
        } else if (/^.{1,14}(必学|点法|推荐)[:：]|^(?:速闸|耐闸)/.test(text)) {
          active = false;
          continue;
        }
        if (!active) continue;
      } else {
        const panel = text.match(/^技能[（(](.+?)[）)]$/)?.[1].replace(/技能$/, "");
        if (panel) {
          if (RUN_STYLES.has(panel)) section(RUN_STYLES.get(panel), null);
          else section(style, guideLevel(panel));
          continue;
        }
        const label = text.match(TABLE_LEVEL);
        if (chart && (/^[Tt][0-3Oo]$/.test(text) || label)) {
          if (/^[Tt][0-3Oo]$/.test(text) && TABLE_LEVEL.test(lines[lineNumber + 1]?.text)) continue;
          const level = label && /^必/.test(label[2]) ? 4 : /^优秀/.test(text) ? 2 : guideLevel(text.slice(0, 2).replace(/[Oo]/, "0"));
          section(style, level);
          continue;
        }
        if (/^(?:技能推荐|技能梯度[表榜]|固有$|推荐来源|注释|推荐通过|其他推荐技能|三走位[：:]?$|后倾推荐)/.test(text)
          || RUN_STYLES.has(text) || /(?:回复点法|中[盘期]回复|末期回复|本期固有|技能优先级|不强求|尽量学习|不推荐|不建议|不要学|不用学|不需要|技能获取来源)/.test(text)) continue;
        if (panels || chart) {
          if (/持续|搭配|技能|加速力|优先级|米[（(]|高于|低于|要么|可妥协|提供|若配卡|开出|效果/.test(text)) continue;
          if (text.length > 14 && /[，。；,]/.test(text)) continue;
        }
      }
      if (compact) {
        if (/^(?:就是|如果|然后|所以|转到|要是)|这一?期.*(?:尽量|很重要)|漏了|以激活|[，。]$/.test(text) && !header) continue;
        text = text.replace(/[（(](?:(?:强度|大逃|前排用|后排用)[^()（）]*|\d+开)[）)]/g, s => " ".repeat(s.length));
        // Some lists have two labels on the same line, with no space.
        let from = 0;
        for (const match of text.matchAll(/(可学|选学|高优先|次优先|优先级低)\s*[:：]|(不推荐|不建议|不学|不带)\s*[:：]?/g)) {
          append(text.slice(from, match.index), start + from);
          section(style, guideLevel(match[1] ?? match[2]));
          from = match.index + match[0].length;
        }
        append(text.slice(from), start + from);
      } else {
        append(text, start);
      }
    }
    const skills = skillTableIndex(index);
    const joined = [];
    for (const row of rows) {
      const last = joined.at(-1);
      // The first half of a wrapped unique skill may itself be a valid
      // gold skill. Prefer the exact full title, within the same section.
      if (last?.group === row.group && !last.expanded && !row.expanded && !last.positions && !row.positions
        && !last.shared && !row.shared && /^[ \t]*\r?\n[ \t]*$/.test(source.slice(last.end, row.start))) {
        const full = source.slice(last.start, row.end);
        const entries = lookupSurface(skills, full)?.terminals;
        if (entries?.length === 1 && entries[0].matchKind === "exact") {
          last.text = full;
          last.end = row.end;
          last.joined = true;
          continue;
        }
      }
      if (onlyStyle && row.shared?.names.includes(onlyStyle)) {
        row.expanded = onlyStyle + row.shared.suffix;
        delete row.shared;
      }
      joined.push(row);
    }
    const ordered = arrangeTableRows(joined, skills, {matrixLabels, list, note});
    if (interleaved && !ordered.length) return unclear();
    for (const row of ordered) {
      if (row.style || row.shared || row.expanded) continue;
      row.result ??= recognizeTableCell(row, row.seed ? skillTableIndex(index, true) : skills);
      if (row.seed) {
        const owner = item => exclusiveStyle.get(item.factor.name) ?? exclusiveStyle.get(item.factor.lowerSkillName);
        const combo = row.positions && row.result.resolved.map(owner).find(Boolean);
        for (const item of row.result.resolved) item.onlyStyle = combo || owner(item);
      }
    }
    return { rows:ordered, warnings, structured:true };
  }

  function guideRows(source, index, requestedStyle) {
    const table = skillTable(source, index);
    if (table) return selectGuideStyle(table, requestedStyle);
    const rows = [];
    const warnings = [];
    let tier = null;
    let activeStyle = null;
    let structured = false;
    let group = 0;
    let previousLineEnd = 0;
    for (const { original, offset } of guideLines(source)) {
      // Fold only single-code-unit syntax so every offset remains an offset
      // into the pasted text, including emoji, full-width letters and CRLF.
      const raw = maskGuideNotes(original, index);
      if (raw !== original) structured = true;
      const text = raw.replace(/[！-～]/g, c => c.normalize("NFKC"));
      if (/\n\s*\n/.test(source.slice(previousLineEnd, offset))) {
        tier = null;
        activeStyle = null;
        group += 1;
      }
      previousLineEnd = offset + raw.length;
      const context = guideContext(original, text, index);
      if (context) {
        warnings.push({ code:"guide-context", message:context });
        tier = null;
        activeStyle = null;
        structured = true;
        group += 1;
        continue;
      }
      if (GUIDE_COMMENT.test(text)) {
        warnings.push({ code:"ignored-line", text:raw.trim(), message:"已跳过攻略说明。" });
        tier = null;
        structured = true;
        group += 1;
        continue;
      }
      const bullet = text.match(/^\s*[-*•·#>]+\s+/);
      let cursor = bullet?.[0].length ?? 0;
      let numbering = null;
      let headingEnd = null;
      if (bullet) structured = true;
      const heading = skillHeading(text.slice(cursor));
      // A separate attribute or aptitude list after the skill columns
      // applies to all of them. White subheadings still belong to each role.
      if (activeStyle && /^[蓝藍红紅]因子\s*:/.test(text.slice(cursor)) &&
        rows.some(r => r.style && r.style !== activeStyle) && rows.at(-1)?.style === activeStyle) {
        activeStyle = null;
      }
      if (heading) {
        activeStyle = heading.style;
        cursor += heading.length;
        tier = heading.tier ?? null;
        structured = true;
        group += 1;
      }

      function append(end, level = tier) {
        const start = offset + cursor;
        const original = raw.slice(cursor, end);
        const part = moveLeadingStars(original, index);
        if (original !== part) structured = true;
        cursor = end;
        const words = normalizeText(part);
        if (!words) return;
        if (level === "skip") {
          const text = part.replace(/^[\s:：、，,；;|]+|[\s:：、，,；;|]+$/g, "");
          warnings.push({ code:"excluded-section", text, message:"已跳过攻略中明确不推荐的内容。" });
          return;
        }
        const previous = rows.at(-1);
        if (previous?.group === group && /^本[体體](?:至少|最低|星)?[0-9零一二两兩三四五六七八九十]*星?(?:以上)?$/.test(words)
          && /^[ \t]*\r?\n[ \t]*$/.test(source.slice(previous.end, start))) {
          previous.end = offset + end;
          previous.text += source.slice(previous.start + previous.text.length, start) + part;
          structured = true;
          return;
        }
        if (appendGuideSkills(rows, { text:part, start, end:offset + end, tier:level, group, style:activeStyle })) {
          structured = true;
        }
      }

      for (const match of text.matchAll(GUIDE_MARKER)) {
        const [token, open, role, marker, close] = match;
        const at = match.index;
        if (at < cursor) continue;
        let end = at + token.length;
        let label = marker;
        // T1777 can mean T1 followed by the skill 777. Only split if the
        // remaining digits begin a known name and there is no heading colon.
        const extra = marker?.match(/^t(?:ier)?[ \t]*[0-3](\d+)$/i)?.[1];
        if (extra && !open && !close && text[end] !== ":" && startsWithFactor(text, end - extra.length, index)) {
          end -= extra.length;
          label = marker.slice(0, -extra.length);
        }
        const before = text[at - 1];
        const after = text[end];
        if (!label) {
          if (token === "+") {
            // A spaced plus, or the plus in 速度6+英里3, separates items. A skill such as
            // 点燃青春智+ retains its modifier even before another skill.
            const spaced = /\s/.test(before) && /\s/.test(after);
            if (!spaced) {
              if (!startsWithFactor(text, end, index)) continue;
              if (!/[0-9星★⭐☆]/.test(before)) {
                const left = lookupSurface(index, text.slice(cursor, at));
                // The live factor list may omit an enhanced rank. Retain
                // the modifier for both known families even in that case.
                if (!left?.terminals.length || left.children.has("+")
                  || left.terminals.some(t => /^(?:点燃青春|比赛的真谛)/.test(t.entry.normalizedName))) continue;
              }
            }
          } else {
            const circled = /[①-⑳]/.test(token);
            if (!circled && at > cursor && !/[\s,、;:|/]/.test(before)) continue;
            const style = token.replace(/\d+/, "#");
            const number = Number(token.match(/\d+/)?.[0]);
            if (!circled && (numbering
              ? style !== numbering.style || number !== numbering.next
              : /[\p{L}\p{N}]/u.test(text.slice(cursor, at)))) continue;
            numbering = { style, next:number + 1 };
          }
          append(at);
          structured = true;
          cursor = end;
          group += 1;
          continue;
        }

        const wrapped = Boolean(open && close);
        if (!wrapped && at > cursor && isMeaningfulCharacter(before)) continue;
        if (!wrapped && after && isMeaningfulCharacter(after)) {
          // Compact headings such as T2打基础 need a catalog anchor. Never
          // split a real name like 不要丢下我, or disrupt a dense OCR passage.
          if (role && text.length >= LONG_OCR_MIN_LENGTH) continue;
          if (!role && startsWithFactor(text, at, index)) continue;
          if (!/^不(?:推荐|推薦|建议|建議)$/.test(label) && !startsWithFactor(text, end, index)) continue;
        }
        // Preserve the OCR warning on standalone style headers, while using
        // their tier for the lines below. An embedded title is handled by OCR.
        if (!wrapped && !after && LONG_OCR_NOISE_PHRASES.includes(token)) {
          if (text.trim() !== token) continue;
          warnings.push({ code:"ignored-line", text:token, message:"跑法标题不作为因子导入。" });
          tier = guideLevel(label);
          if (role) activeStyle = RUN_STYLES.get(role);
          group += 1;
          cursor = end;
          continue;
        }
        const level = guideLevel(label);
        if (level === null && !GUIDE_LABELS.has(label)) {
          warnings.push({ code:"unknown-tier", text:label, message:"未识别的分档按未标注处理。" });
        }
        // A category on the same heading qualifies the label ("必备：蓝因子：速度").
        // A category starting a new list ends the previous section.
        if (level === null && headingEnd === cursor && /(?:因子|技能)$/.test(label)
          && !normalizeText(text.slice(cursor, at))) {
          cursor = end;
          continue;
        }
        // A trailing annotation changes just the last item. Parentheses can
        // have a space before them. Bracketed headings can open the next list.
        const suffix = wrapped && at > cursor && (open === "("
          ? /[^,\s、;:|/。]\s*$/.test(text.slice(cursor, at)) || !source.slice(offset + end).trim()
          : !/[\s,、;:|/。]/.test(before))
          && (open === "(" || !after || /[\s,、;|/。]/.test(after));
        if (suffix) {
          const last = lastItemStart(raw.slice(cursor, at), index);
          if (last > 0) append(cursor + last);
          append(at, tier === "skip" ? tier : level);
        } else {
          append(at);
          tier = level;
          if (role) activeStyle = RUN_STYLES.get(role);
          numbering = null;
          headingEnd = end;
        }
        cursor = end;
        group += 1;
        structured = true;
      }
      append(text.length);
    }
    return selectGuideStyle({ rows, warnings, structured }, requestedStyle);
  }

  function selectGuideStyle({ rows, warnings, structured }, requestedStyle) {
    const styles = [...new Set(rows.flatMap(row => row.shared?.names ?? (row.style ? [row.style] : [])))];
    if (styles.length < 2 && !rows.some(row => row.shared)) return { rows, warnings, structured };
    const style = styles.includes(requestedStyle) ? requestedStyle : null;
    const selected = rows.filter(row => row.shared ? row.shared.names.includes(style) : !row.style || row.style === style);
    for (const row of selected) {
      if (row.shared) row.expanded = style + row.shared.suffix;
    }
    const belongs = (item, role) => !item.onlyStyle || !styles.includes(item.onlyStyle)
      || item.onlyStyle === role || (role === "大差距领跑" && item.onlyStyle === "领跑");
    const hasCommon = rows.some(row => !row.style && !row.shared &&
      (!row.result || row.result.resolved.some(item => belongs(item, null))));
    for (const row of selected) {
      if (row.seed && row.result) row.result.resolved = row.result.resolved.filter(item => belongs(item, style));
    }
    return { rows:selected, warnings, structured:true, styles, style, hasCommon };
  }

  function guideChoice(text, result, index) {
    // Inspect residue only, so 或 inside an official spelling has no effect.
    if (!result.unknown.some(x => /或(?!许|許)|[二两兩2][选選]一/.test(x.normalized))) return null;
    // A gold skill and its own lower rank are a single search condition.
    // Only collapse the entire expression when the live white ID agrees.
    const [item] = result.resolved;
    if (result.resolved.length === 1 && item.factor.virtualGold && !result.errors.length && !result.ambiguous.length
      && item.occurrences.length === 1 && !item.matchKind.includes("fuzzy") && result.unknown.length === 1
      && result.unknown[0].span.start >= item.span.end && /^或下位白(?:技能)?$/.test(result.unknown[0].normalized)) {
      const lower = index.literalByName.get(normalizeLiteralName(item.factor.lowerSkillName));
      if (lower?.length === 1 && item.factor.num != null && !lower[0].factor.virtualGold && Number(lower[0].factor.type) === 4
        && lower[0].factor.num === item.factor.num) {
        return { ...result, canApply:true, coverage:1, unknown:[], warnings:[...result.warnings,
          { code:"guide-context", message:item.factor.name + "和下位白技能按同一个因子搜索。" }] };
      }
    }
    const pair = /[0-9]\s*[速耐力智根毅]\s*[*×xX]\s*[2-9]/.test(text);
    const message = pair ? "有多套配种方案，请只保留一匹的需求，如“速度6、耐力3”。"
      : "有备选因子，请只保留要用的一种。";
    return { ...result, canApply:false, coverage:0, resolved:[], unknown:[], warnings:[],
      errors:[...result.errors, { code:"factor-choice", message, sourceText:text.replace(/^[\s:：]+/, "").trim(), span:{ start:0, end:text.length } }] };
  }

  // In explanatory prose accept only clearly introduced, bounded names.
  // Never promote a conditional recommendation or a following sentence to 必需.
  function guideProse(text, result) {
    if (!result.unknown.length || result.coverage >= 0.7 || !/[，,。]/.test(text)
      || !/(?:种马|種馬|因子)/.test(text) || result.errors.length || result.ambiguous.length
      || result.unknown.some(u => /[○◎+\d星]/.test(u.normalized))) return null;
    const context = (message, resolved = []) => ({ ...result, resolved, unknown:[], canApply:resolved.length > 0,
      warnings:[{ code:"guide-context", message }] });
    if (/(?:要练|要練|育成|培养|培養)\s*(?:领跑|领头|前列|跟前|居中|后追|後追)/.test(text)) {
      return context("已跳过按跑法分别讨论的育成说明。");
    }
    const list = text.match(/(?:技能|因子)[：:]([^。；;]+)/);
    if (list && result.resolved.length && !/不推荐|不需要|无需|必须|必需|必备/.test(text)) {
      const start = list.index + list[0].length - list[1].length;
      const end = start + list[1].length;
      if (result.resolved.every(r => r.occurrences.every(o => o.span.start >= start && o.span.end <= end))
          && result.unknown.every(u => u.span.end <= start || u.span.start >= end)) {
        return context("已提取正文中列出的因子。", result.resolved);
      }
    }
    if (result.resolved.length < 2 || /不(?:要|推荐|建议|必|需|用|带|学|是)|无需|避免|别带|放弃/.test(text)) return null;
    const required = new Set();
    for (const { factor, occurrences } of result.resolved) {
      if (![3,4,6].includes(Number(factor.type))) return null;
      for (const item of occurrences) {
        const before = text.slice(0, item.span.start).trimEnd();
        const after = text.slice(item.span.end).trimStart();
        if (item.matchKind.includes("fuzzy") || item.explicitTotal || item.explicitSelf
          || (item.matchKind === "prefix" && normalizeText(item.sourceText) + "○" !== normalizeText(factor.name))
          || !/^(?:$|[,，、。；;]|因子|等|[单双單雙]圈)/.test(after)) return null;
        if (/(?:必须|必須|必需|必备|必備)(?:要)?(?:带上?|帶上?|继承|学会|做进|放进|放入)?(?:种马中?)?的?$/.test(before)) {
          required.add(item);
        } else if (!/(?:[：:、,，]|像|例如|以及|推荐(?:玩家)?(?:将|带|学)?|建议(?:玩家)?(?:将|带|学)?)$/.test(before)) {
          return null;
        }
      }
    }
    if (required.size !== (text.match(/必须|必須|必需|必备|必備/g) || []).length) return null;
    for (const record of result.resolved) {
      for (const item of record.occurrences) {
        if (required.has(item)) item.explicitTier = record.explicitTier = 4;
      }
    }
    return context("已从攻略正文中提取技能和因子，请核对预览。", result.resolved);
  }

  function recognizePassage(text, index, required = false) {
    const strict = recognizeSingleFactorText(text, index);
    // A short paste has no reliable table context. Accept abbreviations
    // only when they complete an entire skill list without guessing.
    const shortList = !strict.canApply && !strict.errors.length && !strict.ambiguous.length
      && text.length <= LONG_OCR_MIN_LENGTH && normalizeText(text);
    if (shortList && Object.keys(TABLE_NAMES).some(alias => alias.length > 1 && shortList.includes(alias))) {
      const list = recognizeSingleFactorText(text, skillTableIndex(index));
      if (list.canApply && list.resolved.every(item => !item.matchKind.includes("fuzzy"))
        && list.resolved.some(item => item.occurrences.some(o => o.matchKind === "alias" && Object.hasOwn(TABLE_NAMES, normalizeText(o.sourceText))))) return list;
    }
    const choice = guideChoice(text, strict, index);
    if (choice) return choice;
    // An embedded negative in a sentence is not a positive list of every
    // skill the author mentions. Keep explicit invalid requests visible.
    if (!required && !strict.errors.length && !strict.ambiguous.length && strict.resolved.length
        && strict.unknown.some(u => /不(?:推荐|推薦|建议|建議|需要|要带|要帶|用学|用學)|无需|没必要|别学|没用|無用/.test(u.normalized))
        && !strict.unknown.some(u => /[○◎+]|必[备備须須需]/.test(u.normalized))) {
      return { ...strict, resolved:[], unknown:[], canApply:false, coverage:0,
        warnings:[{code:"guide-context", message:"已跳过含否定建议的说明句。"}] };
    }
    if (!required) {
      const prose = guideProse(text, strict);
      if (prose) return prose;
    }
    // A clean list needs no full-catalog fuzzy pass. In particular there is
    // no reason to reconsider an exact name because the guide is long.
    if (strict.canApply || strict.resolved.length < LONG_OCR_MIN_ANCHORS
      || normalizeText(text).length < LONG_OCR_MIN_LENGTH) return strict;
    const ocr = recognizeSingleFactorText(text, index, { longOcr:true, ignoreUnknownResidue:!required });
    return ocr.resolved.length >= strict.resolved.length ? { ...ocr, longOcr:true } : strict;
  }

  function recognizeTableCell(row, index) {
    if (row.positions && POSITION_SKILLS.every(name => index.literalByName.get(normalizeLiteralName(name))?.length === 1)) {
      const result = recognizeSingleFactorText(POSITION_SKILLS.join("、"), index);
      for (const item of result.resolved) item.occurrences[0].matchKind = "alias";
      return result;
    }
    const text = row.text.replace(/\+/gu, (sign, at) => {
      const left = row.text.slice(0, at);
      if (/(?:点燃(?:青春)?|真谛)[·•]?[速耐力智毅心]$/.test(left)) return sign;
      return at === 0 || startsWithFactor(row.text, at + 1, index) || /(?:大逃|普逃)|\+.+\+/.test(row.text)
        ? "、" : sign;
    });
    const cellWithNumber = text.match(/^(?:\d+\s*(\D+)|(\D+?)\s*\d+)$/u);
    const numbered = cellWithNumber && lookupSurface(index, cellWithNumber[1] || cellWithNumber[2])?.terminals.length === 1;
    const result = recognizeSingleFactorText(text, index, {table:!row.seed, skillList:row.compact || numbered});
    // A truncated family heading cannot identify a stat. Leave it out of
    // the import, visibly, instead of inventing a variant or losing the page.
    result.ambiguous = result.ambiguous.filter(item => {
      if (item.matchKind !== "prefix" || item.explicitSelf || item.explicitTotal || row.tier === 4) return true;
      result.unknown.push({ text:item.sourceText, normalized:normalizeText(item.sourceText), span:item.span });
      return false;
    });
    return guideChoice(text, result, index) ?? result;
  }

  function recognizeFactorText(text, index, options = {}) {
    if (!index?.trie || !index.prefixMap) {
      throw new TypeError("recognizeFactorText requires an index from buildCatalogIndex().");
    }
    const source = String(text ?? "");
    if (index.literalByName?.has(normalizeLiteralName(source))) return recognizeSingleFactorText(source, index);
    const { rows, warnings, structured, styles, style, hasCommon } = guideRows(source, index, options.style);
    if (rows.some(row => row.table)) index = skillTableIndex(index);
    if (!structured && (rows.length <= 1 || source.length >= LONG_OCR_MIN_LENGTH)) {
      const result = recognizePassage(source, index);
      if ((!warnings.length && rows.length <= 1) || result.longOcr) return result;
    }

    const actions = [];
    const ambiguous = [];
    const errors = [];
    const unknown = [];
    const multiline = /[\r\n]/.test(source.trim());
    let normalizedLength = 0;
    let knownLength = 0;
    let longOcr = false;
    const unresolved = result => !result.resolved.length && !result.ambiguous.length && !result.errors.length
      && !result.warnings.some(w => w.code === "guide-context");
    function parseRow(row) {
      if (row.expanded) return expandSkill(row.expanded, index);
      if (row.table || row.positions) return recognizeTableCell(row, index);
      return recognizePassage(row.text, index, row.tier === 4);
    }
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      const next = rows[i + 1];
      let length = normalizeText(row.text).length;
      let result = row.result ?? parseRow(row);

      // Only reconnect a wrapped OCR name within the same section, when neither
      // line stands alone. Slice the source so spans retain any line breaks.
      if (!row.table && unresolved(result) && next?.group === row.group && !row.expanded && !next.expanded) {
        next.result ??= parseRow(next);
        if (unresolved(next.result)) {
          const joined = recognizeSingleFactorText(source.slice(row.start, next.end), index);
          if (joined.canApply && joined.resolved.length === 1 && joined.coverage === 1) {
            result = joined;
            length += normalizeText(next.text).length;
            i += 1;
          }
        }
      }
      normalizedLength += length;
      knownLength += Math.round(result.coverage * length);
      longOcr ||= Boolean(result.longOcr);
      const shifted = item => ({ ...item, span:row.expanded || row.positions || row.joined ? { start:row.start, end:row.end } : {
        start:row.start + item.span.start, end:row.start + item.span.end
      } });
      for (const record of result.resolved) {
        for (const occurrence of record.occurrences) {
          const item = shifted(occurrence);
          const sourceText = source.slice(item.span.start, item.span.end);
          const aside = row.compact && row.tier === 4 && /[（(][^（）()]*$/.test(row.text.slice(0, occurrence.span.start));
          const tier = aside || row.inheritOnly && Number(record.factor.type) !== 3 ? null : row.tier;
          actions.push({
            ...item, sourceText, explicitTier:tier ?? occurrence.explicitTier,
            matchKind:sourceText === "先峰" && item.sourceText === "先鋒" ? "traditional-fuzzy" : item.matchKind,
            entry:{ factor:record.factor, key:record.key }
          });
        }
      }
      ambiguous.push(...result.ambiguous.map(shifted));
      errors.push(...result.errors.map(shifted));
      warnings.push(...result.warnings.filter(warning => warning.code !== "duplicate-factor"));
      const unresolvedRequest = result.unknown.some(item => /[○◎+]/.test(item.normalized)
        || row.table && /[0-9一二两三四五六七八九十]星|本[体體]\d/.test(item.normalized));
      if (row.table && !row.expanded && !unresolvedRequest) {
        for (const item of result.unknown) {
          if (item.normalized.length < 2 && row.tier !== 4) continue;
          warnings.push({code:row.tier === 4 ? "table-required" : "table-unmatched", text:item.text, span:shifted(item).span});
        }
      } else if (!multiline || row.expanded || row.tier === 4 || unresolvedRequest) {
        unknown.push(...result.unknown.map(shifted));
      } else if (unresolved(result)) {
        warnings.push({
          code:length === 1 ? "ignored-noise" : "ignored-line",
          text:row.text.trim(),
          message:"已忽略无法识别的整行文字。"
        });
      } else {
        warnings.push(...result.unknown.map(item => ({
          code:"ignored-residue", text:item.text, message:"已忽略未识别的字符。"
        })));
      }
    }

    const consolidated = consolidateResolved(actions);
    return {
      resolved:consolidated.resolved, ambiguous, unknown, errors,
      warnings:[...consolidated.warnings, ...warnings],
      coverage:normalizedLength ? Math.round(knownLength / normalizedLength * 10000) / 10000 : 0,
      ...(styles ? { styles, style, hasCommon } : {}),
      ...(longOcr ? { longOcr:true } : {}),
      canApply:consolidated.resolved.length > 0 && !ambiguous.length && !unknown.length && !errors.length
    };
  }

  function planSequentialSkillTiers(items) {
    const source = Array.isArray(items) ? items : [];
    const skillIndexes = source
      .map((item, index) => ({ index, type: Number((item.factor || item)?.type) }))
      .filter((item) => item.type === 4)
      .map((item) => item.index);
    const planned = Array(source.length).fill(null);
    if (skillIndexes.length < AUTO_TIER_SKILL_THRESHOLD) return planned;
    skillIndexes.forEach((sourceIndex, skillIndex) => {
      planned[sourceIndex] = skillIndex < AUTO_TIER_BAND_SIZE
        ? 1
        : skillIndex < AUTO_TIER_BAND_SIZE * 2 ? 2 : 3;
    });
    return planned;
  }

  return {
    DEFAULT_ALIASES,
    AUTO_TIER_SKILL_THRESHOLD,
    AUTO_TIER_BAND_SIZE,
    normalizeWithMap,
    buildCatalogIndex,
    recognizeFactorText,
    mergeGuideTiers,
    planSequentialSkillTiers
  };
});

(function seedOptimizerContentScript() {
  "use strict";

  if (window.__UMA_SEED_OPTIMIZER_CONTENT_V1__) return;
  window.__UMA_SEED_OPTIMIZER_CONTENT_V1__ = true;

  const ranking = globalThis.UmaSeedRanking;
  const recognizer = globalThis.UmaFactorRecognizer;
  const goldSkillMap = globalThis.UmaGoldSkillMap;
  const traditionalNameMap = globalThis.UmaTraditionalNameMap;
  const requestGuard = globalThis.UmaRequestGuard;
  const extensionIconUrl = chrome.runtime.getURL("icons/icon-48.png");
  const REQUEST_CHANNEL = "UMA_SEED_OPTIMIZER_REQUEST_V1";
  const RESPONSE_CHANNEL = "UMA_SEED_OPTIMIZER_RESPONSE_V1";
  const STORAGE_KEY = "umaSeedOptimizerPreferencesV1";
  const SESSION_GET = "UMA_SEED_SESSION_GET_V1";
  const SESSION_SET = "UMA_SEED_SESSION_SET_V1";
  const MANY_FACTOR_COOLDOWN_THRESHOLD = 15;
  const searchGuard = requestGuard?.createSearchRequestGuard();
  let cooldownRenderTimer = null;
  const COLOR_META = {
    blue: { name: "蓝因子", description: "基础属性", examples: "速度、耐力", color: "#008AC5", soft: "#DFF6FD" },
    red: { name: "红因子", description: "场地、距离、跑法适性", examples: "草地、短距离、领跑", color: "#E84B85", soft: "#FFECF1" },
    green: { name: "绿因子", description: "继承固有技能", examples: "璀璨流星、胜利的鼓动", color: "#4E8E04", soft: "#E3F2C8" },
    white: { name: "白因子", description: "技能、比赛、剧本", examples: "URA剧本、顺时针○、中山大奖赛", color: "#4D5D7C", soft: "#EBEFF4" }
  };
  const WHITE_SUBTYPE_META = {
    剧本: { name: "剧本", examples: "URA剧本、青春杯剧本", color: "#AA7D00", soft: "#FFF5BF" },
    技能: { name: "技能", examples: "顺时针○、标准距离○", color: "#4D5D7C", soft: "#EBEFF4" },
    比赛: { name: "比赛", examples: "中京短途赛、中山大奖赛", color: "#4D5D7C", soft: "#EBEFF4" }
  };
  const ICONS = {
    flag: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 21V4c5-4 9 4 15 0v11c-6 4-10-4-15 0"/><path d="M10 4v9m5-7v9M5 9c5-4 9 4 15 0"/></svg>',
    cards: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 18-1 .2-3-13 10-2.4.5 2.2"/><rect x="8" y="6" width="13" height="15" rx="2"/><path d="M14.5 10l1 2.4 2.5 1.1-2.5 1-1 2.5-1-2.5-2.5-1 2.5-1.1Z"/></svg>',
    check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4 10-10"/></svg>',
    spark: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2l1.7 5.1L19 9l-5.3 1.9L12 16l-1.7-5.1L5 9l5.3-1.9L12 2Z"/><path d="m18.5 15 .9 2.6L22 18.5l-2.6.9-.9 2.6-.9-2.6-2.6-.9 2.6-.9.9-2.6Z"/></svg>',
    close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>',
    reset: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10a8 8 0 1 1 1.3 6M4 4v6h6"/></svg>',
    stop: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="3" fill="currentColor" stroke="none"/></svg>',
    swap: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7h17m-4-4 4 4-4 4M21 17H4m4-4-4 4 4 4"/></svg>',
    back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12H4m6-6-6 6 6 6"/></svg>',
    up: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 15 6-6 6 6"/></svg>',
    down: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>',
    search: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/></svg>',
    copy: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="11" height="11" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>',
    clipboard: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2M9 12h6m-6 4h4"/><rect x="9" y="3" width="6" height="4" rx="1"/></svg>'
  };

  const ROLE_PAGE_SIZE = 6;
  const GUIDE_EXAMPLE = "毅力9本体3，英里9本体3，心头一击，位置感打基础点燃青春智，URA剧本";
  let recognitionTimer = null;
  const RESULT_LIMIT = 80;
  const CLOSED_PANEL_RETENTION_MS = 60_000;
  const CARD_BATCH_SIZE = 10;
  const SEARCH_DEPTHS = [2, 3, 4, 8, ranking.MAX_SEARCH_DEPTH];

  const state = {
    open: false,
    loadingFactors: true,
    loadingRoles: true,
    busy: false,
    roleQuery: "",
    roleRarity: "all",
    rolePage: 1,
    rolesCollapsed: false,
    selectedRoleIds: new Set(),
    roles: [],
    activeColor: "blue",
    activeSubtype: "剧本",
    factorQuery: "",
    catalogLimit: 60,
    colorOrder: [...ranking.DEFAULT_COLOR_ORDER],
    selected: new Map(),
    factors: [],
    factorCatalogNames: new Map(),
    factorSearchAliases: new Map(),
    factorIndex: null,
    guideOpen: false,
    editingFactor: null,
    quickFactorText: "",
    recognition: null,
    recognitionBatches: [],
    useGuideOrder: true,
    recognitionNotice: null,
    importUndo: null,
    depth: 2,
    minWinRaceCount: 0,
    highQuality: false,
    filterFull: true,
    catalogStatus: "",
    status: "正在读取简中因子目录…",
    statusKind: "neutral",
    resultContext: null,
    resultTotal: 0,
    results: []
  };

  const pending = new Map();
  window.addEventListener("message", (event) => {
    const message = event.data;
    if (event.source !== window || !message || message.channel !== RESPONSE_CHANNEL) return;
    const resolver = pending.get(message.requestId);
    if (!resolver) return;
    pending.delete(message.requestId);
    clearTimeout(resolver.timer);
    resolver.cleanup();
    if (message.ok) resolver.resolve(message.result);
    else {
      const detail = message.error && typeof message.error === "object"
        ? message.error
        : { message: message.error };
      const error = new Error(detail.message || "页面接口请求失败");
      Object.assign(error, detail);
      resolver.reject(error);
    }
  });

  function bridgeRequest(action, payload = {}, signal) {
    signal?.throwIfAborted();
    const requestId = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    return new Promise((resolve, reject) => {
      const cleanup = () => signal?.removeEventListener("abort", abort);
      const cancel = error => {
        if (!pending.delete(requestId)) return;
        clearTimeout(timer);
        cleanup();
        if (action === "SEARCH_PAGE") window.postMessage({ channel: REQUEST_CHANNEL, requestId, action: "CANCEL_SEARCH_PAGE" }, "*");
        reject(error);
      };
      const abort = () => cancel(signal.reason);
      const timer = setTimeout(() => cancel(new Error("请求超时；请刷新吗哩吗哩页面后重试")), 30000);
      pending.set(requestId, { resolve, reject, timer, cleanup });
      signal?.addEventListener("abort", abort, { once: true });
      window.postMessage({ channel: REQUEST_CHANNEL, requestId, action, payload }, "*");
    });
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  function clampDepth(value) {
    // Migrate old settings to the closest preset, preferring fewer pages on ties.
    const pages = Math.min(ranking.MAX_SEARCH_DEPTH, Math.max(2, Number(value) || 2));
    return SEARCH_DEPTHS.reduce((best, n) => Math.abs(n - pages) < Math.abs(best - pages) ? n : best);
  }

  function effectiveDepth() {
    // Keep the ordinary selection intact while high quality is enabled.
    return state.highQuality ? ranking.MAX_SEARCH_DEPTH : state.depth;
  }

  function renderDepthOptions(depth) {
    return SEARCH_DEPTHS.map(pages => {
      const limit = pages * ranking.SEARCH_PAGE_SIZE;
      return `<option value="${pages}" title="每组最多 ${limit} 位"${depth === pages ? " selected" : ""}>${pages} 页</option>`;
    }).join("");
  }

  function cooldownSeconds() {
    return searchGuard ? Math.ceil(searchGuard.remainingCooldownMs() / 1000) : 0;
  }

  function scheduleCooldownRender() {
    if (cooldownRenderTimer) clearTimeout(cooldownRenderTimer);
    cooldownRenderTimer = null;
    const remaining = searchGuard?.remainingCooldownMs() || 0;
    if (remaining <= 0 || !state.open || elements.body.hidden) return;
    cooldownRenderTimer = setTimeout(() => {
      cooldownRenderTimer = null;
      if (!state.busy) updateActionBar();
    }, Math.min(1000, remaining + 20));
  }

  function factorVisualMeta(factorOrColor) {
    const colorId = typeof factorOrColor === "string" ? factorOrColor : factorOrColor?.colorId;
    const base = COLOR_META[colorId] || COLOR_META.white;
    if (colorId !== "white" || typeof factorOrColor === "string") return base;
    return { ...base, ...(WHITE_SUBTYPE_META[factorOrColor?.subtype] || {}) };
  }

  function catalogFactorKey(factor) {
    return String(factor?.catalogKey || factor?.key || ranking.factorKey(factor?.type, factor?.num));
  }

  function selectedFactorSubtitle(factor) {
    if (factor?.virtualGold) return `金技能 → ${factor.lowerSkillName}`;
    return factor?.subtype || "因子";
  }

  function activeFactorVisualMeta() {
    return factorVisualMeta({ colorId: state.activeColor, subtype: state.activeSubtype });
  }

  function preferenceDocument() {
    return {
      colorOrder: [...state.colorOrder],
      cardIds: [...state.selectedRoleIds],
      desiredFactors: [...state.selected.values()].map((item) => ({ ...item })),
      depth: effectiveDepth(),
      minWinRaceCount: state.minWinRaceCount,
      highQuality: state.highQuality,
      filterFull: state.filterFull
    };
  }

  function persistentPreferenceDocument() {
    return {
      colorOrder: [...state.colorOrder],
      depth: state.depth,
      minWinRaceCount: state.minWinRaceCount,
      highQuality: state.highQuality,
      filterFull: state.filterFull
    };
  }

  function sessionPreferenceDocument() {
    return {
      cardIds: [...state.selectedRoleIds],
      desiredFactors: [...state.selected.values()].map((item) => ({ ...item }))
    };
  }

  function savePersistentPreferences() {
    void chrome.storage.local
      .set({ [STORAGE_KEY]: persistentPreferenceDocument() })
      .catch(() => {});
  }

  function savePreferences() {
    if (state.resultContext) updateActionBar();
    savePersistentPreferences();
    void chrome.runtime
      .sendMessage({ type: SESSION_SET, value: sessionPreferenceDocument() })
      .catch(() => {});
  }

  async function loadPreferences() {
    const [document, sessionResponse] = await Promise.all([
      chrome.storage.local.get(STORAGE_KEY),
      chrome.runtime.sendMessage({ type: SESSION_GET }).catch(() => ({ ok: false }))
    ]);
    const stored = document[STORAGE_KEY] || {};
    const session = sessionResponse?.ok ? sessionResponse.value || {} : {};
    state.colorOrder = ranking.normalizeColorOrder(stored.colorOrder);
    state.activeColor = state.colorOrder[0];
    state.selectedRoleIds = new Set(
      (Array.isArray(session.cardIds) ? session.cardIds : [])
        .filter((cardId) => cardId !== null && cardId !== undefined)
        .map(String)
    );
    state.depth = clampDepth(stored.depth);
    state.minWinRaceCount = ranking.clampMinWinRaceCount(stored.minWinRaceCount);
    state.highQuality = stored.highQuality === true;
    state.filterFull = stored.filterFull !== false;
    for (const factor of Array.isArray(session.desiredFactors) ? session.desiredFactors : []) {
      if (factor && factor.type !== undefined && factor.num !== undefined) {
        state.selected.set(ranking.factorKey(factor.type, factor.num), {
          type: Number(factor.type),
          num: factor.num,
          name: String(factor.name || factor.num),
          tier: ranking.clampTier(factor.tier, 2, true),
          minStars: ranking.clampFactorStars(factor.minStars),
          minSelfStars: ranking.clampSelfStars(factor.minSelfStars),
          colorId: factor.colorId,
          subtype: factor.subtype,
          virtualGold: factor.virtualGold === true,
          goldSkillName: factor.goldSkillName,
          lowerSkillName: factor.lowerSkillName,
          catalogKey: factor.catalogKey,
          key: factor.key
        });
      }
    }
  }

  const host = document.createElement("div");
  host.id = "uma-seed-optimizer-host";
  host.style.all = "initial";
  document.documentElement.appendChild(host);
  const shadow = host.attachShadow({ mode: "open" });
  shadow.innerHTML = `
    <style>
      :host { --surface:#fff; --surface-2:#f7f8f4; --ink:#17231d; --muted:#66726b; --line:#dce4dc; --brand:#0d7848; --brand-dark:#075834; --focus:#1278b4; --danger:#b42318; --panel-layout-width:480px; --panel-layout-height:100dvh; --panel-scale:1; --fs-xs:clamp(10px,calc(9px + .12vw),11px); --fs-sm:clamp(11px,calc(10px + .15vw),13px); --fs-md:clamp(12px,calc(11px + .16vw),14px); --fs-lg:clamp(15px,calc(14px + .2vw),18px); --fs-title:clamp(18px,calc(16px + .25vw),22px); --fs-score:clamp(22px,calc(20px + .3vw),26px); color:var(--ink); font-family:"Microsoft YaHei UI","PingFang SC",system-ui,sans-serif; }
      * { box-sizing:border-box; }
      [hidden] { display:none!important; }
      button,input,select { font:inherit; }
      button { cursor:pointer; }
      button:focus-visible,input:focus-visible,select:focus-visible,[draggable="true"]:focus-visible { outline:3px solid color-mix(in srgb,var(--focus) 75%,white); outline-offset:2px; }
      svg { width:20px; height:20px; fill:none; stroke:currentColor; stroke-width:1.9; stroke-linecap:round; stroke-linejoin:round; }
      .launcher { position:fixed; right:18px; bottom:90px; z-index:2147483646; min-height:52px; border:0; border-radius:18px; padding:0 18px; display:flex; align-items:center; gap:9px; color:#fff; background:linear-gradient(135deg,#0d7848,#075834); box-shadow:0 12px 28px #075e3638; font-weight:700; scale:var(--panel-scale); transform-origin:bottom right; }
      .launcher:hover { filter:brightness(1.04); }
      .launcher-icon { width:30px; height:30px; flex:0 0 auto; border-radius:9px; object-fit:cover; box-shadow:0 1px 5px #053d2530; }
      @media (max-width:520px) { .launcher { right:12px; bottom:72px; width:54px; padding:0; justify-content:center; border-radius:18px; } .launcher span { display:none; } }
      .launcher{background:linear-gradient(115deg,#356aff,#3451e5);box-shadow:0 4px 14px #315cff25}
    </style>
    <button class="launcher" id="launcher" type="button" aria-label="打开种马搜索器"><img class="launcher-icon" src="${extensionIconUrl}" alt="" aria-hidden="true"><span>种马搜索器</span></button>
  `;
  const elements = { launcher: shadow.getElementById("launcher") };

  // The host page only needs the launcher until the user asks for the panel.
  function mountPanel() {
    const template = document.createElement("template");
    template.innerHTML = `
    <style>
      .scrim { position:fixed; inset:0; z-index:2147483645; background:#0d1d1566; opacity:0; pointer-events:none; transition:opacity 180ms ease-out; }
      .scrim.open { opacity:1; pointer-events:auto; }
      .panel { position:fixed; z-index:2147483647; top:0; right:0; width:min(100dvw,var(--panel-layout-width)); max-width:100dvw; height:var(--panel-layout-height); container:optimizer-panel / inline-size; display:flex; flex-direction:column; background:var(--surface-2); box-shadow:-16px 0 50px #0b291a2b; transform:translateX(102%); transform-origin:top right; scale:var(--panel-scale); transition:transform 220ms ease-out; }
      .panel.open { transform:translateX(0); }
      .panel-header { position:relative; z-index:2; flex:0 0 auto; display:flex; align-items:center; justify-content:space-between; padding:18px 18px 14px; color:#fff; background:linear-gradient(145deg,#0b7144,#0d7848); }
      .title-wrap { min-width:0; display:flex; align-items:center; gap:12px; }
      .brand-mark { width:42px; height:42px; border-radius:13px; display:grid; place-items:center; overflow:hidden; background:#ffffff24; box-shadow:0 2px 8px #053d2529; }
      .brand-mark img { display:block; width:100%; height:100%; object-fit:cover; }
      h1 { margin:0; display:flex; align-items:baseline; gap:6px; font-size:20px; line-height:1.25; }
      .brand-credit { flex:0 0 auto; opacity:.68; font-size:10px; font-weight:500; letter-spacing:.02em; white-space:nowrap; }
      .subtitle { margin-top:2px; color:#e6fff1; font-size:12px; line-height:1.4; }
      .source-link { min-height:24px; display:inline-flex; align-items:center; color:inherit; font-weight:650; text-decoration:underline; text-decoration-color:#e6fff180; text-underline-offset:3px; }
      .source-link:hover { color:#fff; text-decoration-color:currentColor; }
      .source-link:focus-visible { border-radius:4px; outline:2px solid #fff; outline-offset:2px; }
      .icon-button { width:44px; height:44px; display:grid; place-items:center; border:0; border-radius:12px; background:transparent; color:inherit; }
      .icon-button:hover { background:#0000000d; }
      .panel-header .icon-button:hover { background:#ffffff20; }
      .panel-body { min-height:0; overflow:auto; overscroll-behavior:contain; padding:14px 14px 120px; }
      .section { margin-bottom:12px; padding:16px; border:1px solid var(--line); border-radius:18px; background:var(--surface); box-shadow:0 4px 12px #10251b08; }
      .section-head { display:flex; align-items:flex-start; justify-content:space-between; gap:12px; margin-bottom:12px; }
      h2 { margin:0; font-size:16px; line-height:1.35; }
      .helper { margin:4px 0 0; color:var(--muted); font-size:12px; line-height:1.55; }
      /* Both rows use the same tracks. Ranks and dots never shift the label's center. */
      .priority-list,.factor-tabs { --column-gap:14px; display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:var(--column-gap); }
      .priority-list { user-select:none; }
      .priority-slot { position:relative; min-width:0; }
      .priority-item,.factor-tab { display:grid; grid-template-columns:minmax(0,1fr) auto minmax(0,1fr); align-items:center; min-height:42px; min-width:0; padding:0 8px; border:1px solid var(--line); border-radius:10px; font-size:15px; font-weight:700; line-height:1.35; white-space:nowrap; }
      .color-label { grid-column:2; grid-row:1; text-align:center; }
      .rank-number,.tab-dot { grid-column:1; grid-row:1; }
      .priority-item { border-color:color-mix(in srgb,var(--factor-color) 24%,var(--factor-soft)); color:color-mix(in srgb,var(--factor-color) 77%,var(--ink)); background:var(--factor-soft); cursor:grab; touch-action:none; }
      .priority-item span { pointer-events:none; }
      .priority-item:hover { border-color:var(--factor-color); }
      .priority-item:focus-visible { outline:2px solid var(--focus); outline-offset:2px; }
      .priority-item.dragging { opacity:.6; cursor:grabbing; outline:1px dashed var(--factor-color); }
      .priority-item.destination { outline:2px solid var(--factor-color); outline-offset:1px; transform:translateY(-2px); }
      .rank-number { justify-self:center; width:22px; border-radius:7px; background:#fffe; text-align:center; font:750 14px/22px system-ui,sans-serif; }
      .swap-priority { position:absolute; z-index:1; top:50%; left:calc(100% + var(--column-gap) / 2); transform:translate(-50%,-50%); display:grid; place-items:center; width:34px; height:34px; padding:0; border:3px solid white; border-radius:50%; background:#f0f4fc; color:#53658b; }
      .swap-priority svg { width:19px; height:19px; }
      .swap-priority:is(:hover,:focus-visible) { color:var(--brand); background:#dfe8ff; }
      .role-tools { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:8px; margin-bottom:9px; }
      #role-rarity { min-width:96px; font-size:13px; color:var(--muted); }
      #role-toggle { display:grid; place-items:center; width:30px; height:30px; padding:0; border:0; border-radius:8px; color:var(--muted); background:#f2f5fb; }
      #role-toggle:hover { color:var(--brand); background:#e8eeff; }
      .chosen-roles { display:flex; flex-wrap:wrap; gap:6px; max-height:132px; overflow:auto; scrollbar-width:thin; }
      .chosen-role { display:inline-flex; align-items:center; gap:5px; max-width:100%; padding:3px 7px 3px 4px; border:1px solid #cedafb; border-radius:18px; font-size:12px; color:var(--brand-dark); background:#eff4ff; }
      .chosen-role span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
      .chosen-role img { width:26px; height:26px; object-fit:contain; }
      .chosen-role svg { width:15px; height:15px; }
      .chosen-role:hover svg { color:var(--danger); }
      .role-catalog { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:7px; }
      .role-option { display:grid; align-items:center; border:1px solid transparent; border-radius:11px; color:var(--ink); text-align:left; }
      .role-image { display:block; width:50px; height:50px; object-fit:contain; }
      .role-image-fallback { display:grid; place-items:center; color:var(--muted); background:#f0f3fc; border-radius:50%; font-weight:800; }
      .role-option-name { overflow:hidden; font-size:12px; font-weight:750; line-height:1.35; display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; }
      .role-rarity { margin-top:3px; color:#9a6700; font-size:10px; font-weight:800; letter-spacing:.04em; }
      .catalog-pagination { min-height:52px; display:grid; grid-template-columns:minmax(88px,1fr) auto minmax(88px,1fr); align-items:center; gap:8px; padding:6px; border-top:1px solid var(--line); background:#fafcfb; }
      .catalog-page-status { min-width:64px; color:var(--muted); font-size:11px; font-weight:750; text-align:center; font-variant-numeric:tabular-nums; white-space:nowrap; }
      .selected-role-summary { display:flex; align-items:center; }
      .clear-roles,.reset-factors { display:inline-flex; align-items:center; gap:4px; flex:none; border:1px solid var(--line); background:white; font-weight:650; color:var(--muted); }
      .reset-factors svg,.toggle-guide svg { width:16px; height:16px; }
      .toggle-guide { display:inline-flex; align-items:center; gap:6px; min-height:35px; padding:0 12px; border:1px solid #cbd8fc; border-radius:9px; color:var(--brand-dark); background:#f4f7ff; font-size:13px; font-weight:650; }
      .toggle-guide:hover { background:#e8eeff; }
      .recognizer-textarea { display:block; width:100%; min-height:66px; resize:vertical; border:1px solid #b4c4f6; border-radius:10px; padding:9px 11px; color:var(--ink); background:#fafbff; font:inherit; font-size:14px; line-height:1.6; }
      .recognizer-textarea:focus { outline:2px solid #4262da26; border-color:var(--brand); background:white; }
      #recognition-feedback { display:grid; gap:7px; margin-top:6px; }
      .recognition-summary { display:flex; align-items:center; flex-wrap:wrap; gap:3px 10px; min-height:28px; color:var(--ink); font-size:13px; }
      .recognition-summary strong { margin-right:auto; }
      .recognition-summary button { min-height:30px; padding:0 5px; font-weight:650; border:0; background:transparent; color:var(--brand-dark); border-radius:7px; }
      .recognition-summary button:hover { background:#edf2ff; }
      .guide-styles { display:flex; flex-wrap:wrap; align-items:center; gap:6px; font-size:var(--fs-sm); color:var(--muted); }
      .guide-styles button { padding:0 12px; min-height:34px; border:1px solid #ced9f8; background:white; border-radius:9px; font-weight:650; color:var(--ink); }
      .guide-styles button:hover { border-color:var(--brand); }
      .guide-styles button[aria-pressed="true"] { color:white; border-color:var(--brand); background:var(--brand); }
      .guide-order { display:flex; align-items:center; flex-wrap:wrap; gap:0 12px; font-size:13px; color:var(--muted); }
      .guide-order .toggle { min-height:30px; }
      .recognition-preview { display:flex; align-items:center; justify-content:flex-end; gap:7px; }
      .recognition-preview-list { flex:1; min-width:0; max-height:clamp(248px,38dvh,396px); overflow-y:auto; }
      .recognition-apply { flex:none; padding:0 14px; border:0; background:linear-gradient(110deg,#3061e3,#5646d8); color:white; font-weight:700; }
      .recognition-issue-summary { border-radius:10px; padding:8px 9px; color:var(--danger); background:#fff0ee; line-height:1.45; }
      .recognition-issue-summary b { display:block; margin-bottom:3px; }
      .recognition-issue-summary p { margin:2px 0 0; overflow-wrap:anywhere; }
      .recognition-notice { min-height:44px; display:flex; align-items:center; justify-content:space-between; gap:8px; margin-top:9px; border-radius:10px; padding:7px 9px; color:var(--brand-dark); background:#eff4ff; font-size:11px; line-height:1.45; }
      .recognition-notice.error { color:var(--danger); background:#fff0ee; }
      .undo-import { flex:0 0 auto; padding-inline:8px; }
      .factor-tabs,.subtype-tabs { margin-bottom:9px; }
      .factor-tab,.subtype-tab { color:var(--muted); background:white; }
      .tab-dot { justify-self:end; margin-right:8px; width:9px; height:9px; border-radius:50%; background:var(--factor-color); }
      .factor-tab.active,.subtype-tab:is(.active,:hover),.factor-option.selected { background:var(--factor-soft); color:color-mix(in srgb,var(--factor-color) 76%,var(--ink)); border-color:color-mix(in srgb,var(--factor-color) 48%,var(--factor-soft)); }
      .subtype-tabs { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:8px; }
      .subtype-tab { min-height:36px; border:1px solid var(--line); border-radius:9px; padding:0 2px; font-size:14px; font-weight:650; }
      .search-field { position:relative; }
      .search-field svg { position:absolute; left:13px; top:12px; color:var(--muted); }
      .search-input { width:100%; min-height:46px; border:1px solid var(--line); border-radius:13px; padding:10px 12px 10px 42px; color:var(--ink); background:#fff; }
      .catalog-shell { margin-top:9px; }
      .factor-catalog,.tier-items { display:flex; flex-wrap:wrap; align-items:center; align-content:flex-start; min-width:0; gap:8px; }
      .factor-catalog,.picked-list .tier-items,.recognition-preview-list { scrollbar-width:thin; scrollbar-color:#c3cee5 transparent; }
      .factor-catalog { max-height:clamp(220px,34dvh,400px); overflow-y:auto; }
      .factor-option { display:inline-flex; align-items:center; justify-content:center; gap:5px; min-height:42px; max-width:100%; padding:7px 16px; border:1px solid var(--line); border-radius:10px; background:white; color:var(--ink); text-align:left; }
      .factor-option:hover { border-color:var(--factor-color); background:color-mix(in srgb,var(--factor-soft) 45%,white); }
      .factor-option.selected .factor-option-state { order:-1; }
      .factor-option.gold-skill { border-color:#d7a72f; background:linear-gradient(135deg,#fffdf3,#fff5c8); }
      .factor-option.gold-skill:hover,.factor-option.gold-skill.selected { border-color:#b98200; background:linear-gradient(135deg,#fff8d8,#ffe99a); }
      .factor-option-name { min-width:0; overflow:visible; font-size:16px; font-weight:650; line-height:1.4; white-space:normal; overflow-wrap:anywhere; text-overflow:clip; }
      .factor-option-state { flex:0 0 auto; color:var(--factor-color); font-size:12px; font-weight:800; }
      .factor-option.gold-skill { grid-template-columns:minmax(0,1fr) auto; grid-template-areas:"name badge" "mapping mapping"; align-items:center; }
      .gold-skill .factor-option-name { grid-area:name; overflow:visible; white-space:normal; line-height:1.35; text-overflow:clip; }
      .gold-skill .factor-option-state { grid-area:badge; align-self:start; }
      .factor-option-mapping { grid-area:mapping; min-width:0; margin-top:2px; overflow:hidden; color:#806000; font-size:12px; font-weight:650; line-height:1.35; white-space:normal; overflow-wrap:anywhere; }
      .catalog-more { min-height:34px; width:100%; margin-top:6px; border:0; border-radius:9px; color:color-mix(in srgb,var(--factor-color) 70%,var(--ink)); background:var(--factor-soft); font-size:13px; font-weight:700; }
      .selected-empty { padding:18px 10px; color:var(--muted); text-align:center; font-size:13px; }
      #selected-factors { margin-top:13px; padding-top:9px; border-top:1px solid var(--line); }
      .picked-heading { display:flex; align-items:center; flex-wrap:wrap; gap:5px 10px; min-height:30px; font-size:13px; color:var(--muted); }
      .picked-heading b { color:var(--ink); font-size:15px; }
      .picked-heading button { margin-left:auto; }
      .picked-list,.recognition-preview-list { display:flex; flex-wrap:wrap; align-content:flex-start; gap:8px; }
      .picked-list { margin-top:9px; }
      .tier-block { --tier-ink:#51607c; --tier-bg:#f3f5fa; --tier-line:#dce2ef; display:grid; grid-template-columns:104px minmax(0,1fr); flex:1 0 100%; min-width:0; border:1px solid var(--tier-line); border-radius:11px; background:white; }
      .tier-block[data-factor-tier="4"] { --tier-ink:#845100; --tier-bg:#fff2c9; --tier-line:#e9bf5a; }
      .tier-block[data-factor-tier="1"] { --tier-ink:#2945b6; --tier-bg:#e8edff; --tier-line:#bdcbff; }
      .tier-block[data-factor-tier="2"] { --tier-ink:#455c94; --tier-bg:#eef2fd; --tier-line:#d0daf2; }
      .tier-label { border-radius:10px 0 0 10px; color:var(--tier-ink); background:var(--tier-bg); }
      .tier-caption { position:sticky; top:0; display:flex; justify-content:center; align-items:center; gap:6px; min-height:54px; font-size:14px; font-weight:700; line-height:1.3; white-space:nowrap; }
      .tier-count { padding:1px 5px; border-radius:6px; background:#ffffffcf; font-size:13px; font-variant-numeric:tabular-nums; }
      .tier-items { padding:7px; }
      .picked-list .tier-items { position:relative; max-height:clamp(110px,20dvh,204px); overflow-y:auto; }
      .tier-block.vacant { display:block; order:1; flex:1 1 78px; border-style:dashed; }
      .vacant .tier-label { border-radius:10px; background:transparent; }
      .vacant .tier-caption { min-height:34px; font-size:13px; }
      .tier-block.factor-drop-active { border-style:solid; border-color:var(--brand); background:#f4f7ff; box-shadow:inset 0 0 0 1px var(--brand); }
      .picked-factor { display:inline-flex; align-items:center; min-height:40px; max-width:100%; padding:8px 12px; border:0; border-radius:9px; background:var(--factor-soft); color:color-mix(in srgb,var(--factor-color) 76%,var(--ink)); font-size:16px; font-weight:650; line-height:1.45; text-align:left; white-space:normal; overflow-wrap:anywhere; }
      .picked-factor.preview.invalid { color:var(--danger); background:#fff0ee; }
      .picked-factor > span { min-width:0; }
      button.picked-factor { cursor:grab; }
      button.picked-factor:hover { box-shadow:inset 0 0 0 1px var(--factor-color); }
      .picked-factor[aria-pressed=true] { box-shadow:inset 0 0 0 2px var(--factor-color); }
      .picked-factor.dragging { opacity:.55; cursor:grabbing; }
      :is(.picked-factor,.factor-option,.chosen-role):focus-visible { outline-offset:-2px; }
      .selected-card { margin-top:9px; display:grid; grid-template-columns:minmax(0,1fr) repeat(3,minmax(58px,74px)) auto; gap:7px; align-items:end; padding:9px; border-radius:10px; background:#f4f7ff; }
      .editing-name { min-width:0; align-self:center; overflow-wrap:anywhere; font-size:15px; }
      .selected-remove { display:inline-flex; align-items:center; justify-content:center; min-height:36px; gap:2px; padding-inline:5px; background:white; border:1px solid #f1d2dc; border-radius:9px; color:#ae314a; font-size:12px; font-weight:650; }
      .selected-remove svg { width:15px; height:15px; stroke-width:2.2; }
      .selected-remove:is(:hover,:focus-visible) { color:#a42d44; background:#ffedf1; border-color:#ebacbd; }
      .compact-factor-field,.tier-field { display:grid; min-width:0; gap:4px; text-align:center; color:var(--muted); font-size:12px; font-weight:600; }
      .star-select,.tier-select { width:100%; min-width:0; height:36px; padding:0 16px 0 4px; border:1px solid var(--line); border-radius:9px; color:var(--ink); background:#f7f9fe; font-weight:700; cursor:pointer; }
      .tier-select { color:color-mix(in srgb,var(--factor-color) 68%,var(--ink)); background:var(--factor-soft); border-color:color-mix(in srgb,var(--factor-color) 20%,white); }
      .selected-card select { font-size:12px; text-align:center; appearance:none; background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12'%3E%3Cpath d='m3 4.5 3 3 3-3' fill='none' stroke='%23586583' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E"); background-position:right 5px center; background-repeat:no-repeat; background-size:12px; }
      .selected-card select:hover { border-color:var(--factor-color); }
      .selected-card option { color:var(--ink); background:white; }
      @media(forced-colors:active) { .selected-card select { appearance:auto; background-image:none; padding:0; } }
      .factor-option,.role-option,.tier-select,.star-select { touch-action:manipulation; }
      .settings { display:flex; align-items:center; justify-content:space-between; gap:10px; }
      .scope-select,.toggle { display:flex; align-items:center; gap:6px; min-height:36px; white-space:nowrap; color:var(--ink); font-size:13px; font-weight:600; }
      .scope-select :is(select,input) { width:78px; min-width:0; }
      .select,#min-wins { min-height:36px; border:1px solid #d4dcee; border-radius:9px; padding:0 8px; color:var(--ink); background:#fff; }
      .select { cursor:pointer; }
      #min-wins::placeholder { color:var(--muted); }
      #min-wins:invalid { border-color:var(--danger); }
      .toggle,.toggle input { cursor:pointer; }
      .toggle input { width:17px; height:17px; margin:0; accent-color:var(--brand); }
      #quality-help { margin-top:6px; }
      .action-bar { position:absolute; z-index:2; left:0; right:0; bottom:0; display:grid; gap:8px; padding:12px 14px max(12px,env(safe-area-inset-bottom)); border-top:1px solid var(--line); background:#fffffff2; backdrop-filter:blur(12px); }
      .primary { min-height:50px; border:0; border-radius:14px; color:#fff; background:linear-gradient(135deg,var(--brand),var(--brand-dark)); font-weight:800; box-shadow:0 7px 16px #0c74452b; }
      .primary:disabled { cursor:not-allowed; opacity:.5; box-shadow:none; }
      .status { min-height:20px; color:var(--muted); font-size:12px; text-align:center; }
      .status.error { color:var(--danger); }
      .status.success { color:var(--brand-dark); }
      #results-section { padding:0; border:0; background:none; box-shadow:none; }
      .results-heading,.result-meta { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
      .results-heading { margin-bottom:10px; }
      .result-count,.result-meta { color:var(--muted); font-size:12px; }
      .result-list { display:grid; grid-template-columns:minmax(0,1fr); gap:14px; }
      .result-card { overflow:hidden; border:1px solid #c6d2f8; border-radius:17px; background:white; box-shadow:0 3px 10px #38469310; }
      .result-banner { position:relative; isolation:isolate; overflow:clip; display:flex; align-items:center; gap:10px; padding:8px 12px; color:#fff; background:linear-gradient(110deg,#2e5bd9,#5644ce 74%,#7056e1); }
      .result-banner:before { content:""; position:absolute; z-index:-1; inset:0; background:repeating-conic-gradient(#ffffff1c 0 25%,transparent 0 50%) center / 24px 24px; mask-image:linear-gradient(90deg,transparent 35%,black 75%); transform:skewX(-18deg); }
      .result-banner:after { content:""; position:absolute; z-index:-1; top:0; bottom:0; right:107px; width:13px; border-inline:6px solid #ffffff29; transform:skewX(-25deg); }
      .rank-bib { display:grid; place-items:center; min-width:32px; height:26px; padding:0 5px; background:#fff; color:#334eba; transform:skewX(-9deg); border-radius:6px; font:900 17px/1 system-ui,sans-serif; }
      .result-card:first-child .rank-bib { background:linear-gradient(#fffac6,#ffd66b); color:#73450c; }
      .result-id { font:800 18px/1.25 system-ui,sans-serif; font-variant-numeric:tabular-nums; letter-spacing:.025em; overflow-wrap:anywhere; }
      .result-banner .copy-button { margin-left:auto; min-height:32px; display:inline-flex; align-items:center; gap:5px; padding:0 11px; white-space:nowrap; border:none; border-radius:9px; background:white; color:#354ac0; font-size:13px; font-weight:700; }
      .result-banner .copy-button:focus-visible { outline-color:white; }
      .result-top { display:grid; grid-template-columns:auto minmax(0,1fr) auto; align-items:center; gap:12px; padding:8px 14px 7px; }
      .hero-family { display:grid; grid-template-columns:73px auto; align-items:center; gap:8px; }
      .parent-images { display:grid; grid-template-columns:repeat(2,52px); gap:4px; }
      .hero-image,.parent-image { width:100%; aspect-ratio:1; object-fit:contain; }
      .hero-family div[aria-hidden] { background:#edf1fb; border-radius:50%; }
      .result-name { font-size:16px; font-weight:800; line-height:1.35; overflow-wrap:anywhere; }
      .result-name span { display:inline-block; font-size:12px; color:var(--muted); font-weight:600; }
      .result-meta { margin-top:5px; gap:4px 8px; font-variant-numeric:tabular-nums; }
      .required-status { padding:2px 6px; border-radius:6px; }
      .required-status.met { color:#147355; background:#e1f8ef; }
      .required-status.unmet,.missing-chip { color:#a53639; background:#fff1ef; }
      .score { text-align:right; }
      .score-value { font:850 23px/1 system-ui,sans-serif; color:var(--brand-dark); font-variant-numeric:tabular-nums; }
      .score-label { margin-top:5px; color:var(--muted); font-size:12px; }
      .factor-chip-list { display:flex; flex-wrap:wrap; align-items:flex-start; gap:6px; padding:0 14px 10px; }
      .match-chip,.missing-chip { border-radius:6px; padding:4px 7px; font-size:13px; font-weight:600; line-height:1.45; overflow-wrap:anywhere; }
      .match-chip { color:color-mix(in srgb,var(--factor-color) 75%,var(--ink)); background:var(--factor-soft); }
      .match-chip.selected-factor { box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--factor-color) 45%,transparent); font-weight:750; }
      .match-chip.shortfall { box-shadow:none; border:1px dashed var(--factor-color); padding:3px 6px; }
      .match-chip strong { display:inline-block; margin-left:5px; padding:0 4px; border-radius:4px; color:#a93533; background:#fff; font-size:12px; }
      .factor-chip-list .required-factor { display:inline-flex; max-width:100%; overflow:hidden; border:1px solid #e6a21a; padding:0; color:color-mix(in srgb,var(--factor-color) 55%,var(--ink)); font-weight:750; box-shadow:none; }
      .required-tag { display:grid; place-items:center; flex:none; padding:0 6px; background:#ffcb4b; color:#512e00; font-size:12px; font-weight:800; white-space:nowrap; }
      .required-name { min-width:0; padding:3px 7px; background:var(--factor-soft); }
      .required-factor:is(.shortfall,.missing-chip) { border-color:#bd3446; color:#9f2434; }
      .required-factor:is(.shortfall,.missing-chip) .required-tag { background:#bd3446; color:white; }
      .missing-title { margin:0 0 6px; padding-inline:14px; font-size:12px; color:#a53639; }
      .detail-toggle { width:100%; display:flex; align-items:center; gap:4px; padding:0 14px; border:none; background:white; color:var(--muted); min-height:34px; font-size:12px; font-weight:700; }
      .detail-title { flex:1; display:flex; align-items:center; gap:10px; margin-right:6px; }
      .detail-title::after { content:""; flex:1; border-top:1px solid #cbd6ee; }
      .detail-action,.detail-toggle svg { color:var(--brand-dark); }
      .result-details { padding-bottom:14px; }
      .detail-toggle:hover { background:#edf2ff; color:var(--brand-dark); }
      .detail-toggle:focus-visible { outline-offset:-3px; }
      .detail-toggle svg { width:16px; height:16px; }
      .detail-toggle[aria-expanded=true] svg { transform:rotate(180deg); }
      @container optimizer-panel (max-width:530px) {
        .result-top { padding-block:12px 10px; }
        .hero-family { grid-template-columns:64px auto; gap:4px; }
        .parent-images { grid-template-columns:40px; gap:2px; }
      }
      @container optimizer-panel (max-width:440px) {
        .result-top { gap:8px; padding:10px; }
        .hero-family { grid-template-columns:56px auto; }
        .parent-images { grid-template-columns:36px; }
        .result-banner { gap:7px; padding:7px 9px; }
        .result-id { font-size:15px; letter-spacing:0; }
        .result-banner .copy-button { padding:0 8px; }
        .result-banner:after { display:none; }
        .result-name { font-size:14px; }
        .score-value { font-size:19px; }
        .result-meta { font-size:11px; }
        .factor-chip-list,.missing-title,.detail-toggle { padding-inline:10px; }
        .results-heading { gap:3px 6px; }
      }
      @container optimizer-panel (max-width:349px) {
        .result-banner .copy-button svg { display:none; }
        .rank-bib { min-width:24px; font-size:14px; }
        .result-id { font-size:14px; }
      }

      .loading-line { height:3px; overflow:hidden; border-radius:99px; background:#dfe8e1; }
      .loading-line::after { content:""; display:block; width:38%; height:100%; background:var(--brand); animation:loading 1s ease-in-out infinite alternate; }
      @keyframes loading { from { transform:translateX(-20%); } to { transform:translateX(190%); } }
      h1 { font-size:var(--fs-title); } h2 { font-size:var(--fs-lg); }
      .brand-credit,.role-rarity { font-size:var(--fs-xs); }
      .catalog-page-status,.selected-role-summary,.recognition-issue-summary,.recognition-notice,.star-select,.tier-select { font-size:var(--fs-sm); }
      .subtitle,.helper,.role-option-name,.catalog-page-button,.clear-roles,.reset-factors,.recognition-apply,.undo-import,.status,.result-count { font-size:var(--fs-md); }
      .selected-empty { width:100%; font-size:clamp(13px,calc(12px + .16vw),15px); }
      @container optimizer-panel (max-width:459px) { .panel-header { padding-inline:12px; } .brand-mark { width:38px; height:38px; } .title-wrap { gap:9px; } }
      @media (max-height:700px) { .panel-header { padding-block:10px; } .panel-body { padding-top:10px; } .section { padding-block:12px; } .factor-catalog { max-height:220px; } }
      @media (prefers-reduced-motion:reduce) { *,*::before,*::after { scroll-behavior:auto!important; animation-duration:.01ms!important; animation-iteration-count:1!important; transition-duration:.01ms!important; } }
/* Art theme; original sidebar dimensions are preserved. See THIRD_PARTY_NOTICES.md. */
:host{--surface:#fff;--surface-2:#f8f7ff;--ink:#232e50;--muted:#5f6c8a;--line:#e0e6f3;--brand:#3d57df;--brand-dark:#304bbd;--focus:#315cff}
.panel{color:var(--ink);font-family:"Microsoft YaHei UI","PingFang SC",system-ui,sans-serif;background-color:var(--surface-2);background-image:url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%22360%22%20height%3D%22420%22%20viewBox%3D%220%200%20360%20420%22%3E%3Cdefs%3E%3Cpath%20id%3D%22shoe%22%20d%3D%22M100.7%2094.6c-2.4-2.1-7-3.9-4.4-7.8%2018.8-27.1%2010.9-70.4-22.4-81.6C67.5%202.9%2060.7%201.8%2054%201.8S40.4%203%2034.1%205.2C.7%2016.5-7.1%2059.8%2011.7%2086.8c2.6%203.8-2%205.7-4.4%207.8-1.6%201.3-1.8%203.5-.5%205%202.8%203.2%205.7%206.4%208.6%209.5%201.4%201.7%203.6%201.2%205.1%200%207.1-4.7%2014.1-9.4%2021.2-14.1.8-.5%201.3-1.2%201.5-2.1.3-1.3%200-2.4-1.1-3.3-3.1-2.9-5.5-6.2-7.3-10.1-3.9-8.8-5-20.5-2-29.7%203.1-9.9%2011.8-15.3%2021.2-15.3s18.1%205.4%2021.2%2015.3c2.9%209.2%201.9%2020.9-2%2029.7-1.8%203.8-4.2%207.2-7.3%2010.1-1%20.9-1.4%202-1.1%203.3.2.9.7%201.6%201.5%202.1%207.1%204.7%2014.1%209.4%2021.2%2014.1%201.5%201.2%203.7%201.6%205.1%200%202.9-3.2%205.7-6.3%208.6-9.5%201.4-1.5%201.1-3.7-.5-5%22%2F%3E%3C%2Fdefs%3E%3Cg%20opacity%3D%22.30%22%3E%3Cuse%20href%3D%22%23shoe%22%20fill%3D%22%23e78dbd%22%20transform%3D%22translate(22%2028)%20rotate(-25)%20scale(0.2)%20translate(-54%20-56)%22%2F%3E%3Cuse%20href%3D%22%23shoe%22%20fill%3D%22%2380bfe5%22%20transform%3D%22translate(178%2075)%20rotate(18)%20scale(0.15)%20translate(-54%20-56)%22%2F%3E%3Cuse%20href%3D%22%23shoe%22%20fill%3D%22%23a7cf73%22%20transform%3D%22translate(338%20135)%20rotate(155)%20scale(0.22)%20translate(-54%20-56)%22%2F%3E%3Cuse%20href%3D%22%23shoe%22%20fill%3D%22%23c3a0e1%22%20transform%3D%22translate(85%20190)%20rotate(-15)%20scale(0.16)%20translate(-54%20-56)%22%2F%3E%3Cuse%20href%3D%22%23shoe%22%20fill%3D%22%23efc35f%22%20transform%3D%22translate(245%20242)%20rotate(205)%20scale(0.23)%20translate(-54%20-56)%22%2F%3E%3Cuse%20href%3D%22%23shoe%22%20fill%3D%22%2370cbb7%22%20transform%3D%22translate(14%20292)%20rotate(28)%20scale(0.17)%20translate(-54%20-56)%22%2F%3E%3Cuse%20href%3D%22%23shoe%22%20fill%3D%22%23e899b6%22%20transform%3D%22translate(140%20357)%20rotate(165)%20scale(0.21)%20translate(-54%20-56)%22%2F%3E%3Cuse%20href%3D%22%23shoe%22%20fill%3D%22%238fa7ed%22%20transform%3D%22translate(321%20390)%20rotate(-32)%20scale(0.15)%20translate(-54%20-56)%22%2F%3E%3C%2Fg%3E%3C%2Fsvg%3E"),url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%22600%22%20height%3D%22760%22%20viewBox%3D%220%200%20600%20760%22%3E%3Crect%20width%3D%22600%22%20height%3D%22760%22%20fill%3D%22%23fcfbff%22%2F%3E%3Cg%20opacity%3D%22.6%22%3E%3Cpath%20d%3D%22M0%200L220%20120%2035%20300Z%22%20fill%3D%22%23f8ddeb%22%2F%3E%3Cpath%20d%3D%22M600%200L390%20170%20520%20365%20600%20330Z%22%20fill%3D%22%23d9effb%22%2F%3E%3Cpath%20d%3D%22M0%20510L235%20390%20160%20690Z%22%20fill%3D%22%23e1f1cf%22%2F%3E%3Cpath%20d%3D%22M600%20515L395%20590%20540%20760%20600%20760Z%22%20fill%3D%22%23fff0bf%22%2F%3E%3Cpath%20d%3D%22M220%20120L380%200%20390%20170Z%22%20fill%3D%22%23e9e0f8%22%2F%3E%3Cpath%20d%3D%22M35%20300L235%20390%200%20510Z%22%20fill%3D%22%23ddf2ec%22%2F%3E%3Cpath%20d%3D%22M235%20390L520%20365%20395%20590Z%22%20fill%3D%22%23f8e0eb%22%2F%3E%3Cpath%20d%3D%22M160%20690L395%20590%20300%20760Z%22%20fill%3D%22%23e0e8fc%22%2F%3E%3C%2Fg%3E%3C%2Fsvg%3E");background-size:360px 420px,600px 760px;background-position:center top;background-repeat:repeat;box-shadow:-12px 0 36px #444e851c}
.panel:focus{outline:none}
.scrim{background:#1f294d50}
.panel-header{padding:13px 16px 9px;overflow:hidden;color:var(--ink);background:linear-gradient(110deg,#fff5fa,#fff 45%,#e9efff)}
.panel-header:before{content:"";position:absolute;inset:0;pointer-events:none;background:repeating-conic-gradient(#fff8 0 25%,transparent 0 50%) right center/28px 28px;transform:skewX(-18deg);mask-image:linear-gradient(95deg,transparent 56%,#000)}
.title-wrap,.panel-header .icon-button{position:relative;z-index:1}
.race-mark{position:absolute;right:56px;top:50%;width:142px;height:62px;transform:translateY(-50%);pointer-events:none;stroke:none;color:#bdcbff}
.brand-mark{background:transparent;box-shadow:none}
.brand-credit{color:#646e8b;opacity:1;font-size:11px}
.subtitle{color:var(--muted);font-size:12px}
.source-link{min-height:18px;text-decoration-color:#bfc8e0}
.source-link:hover{color:var(--brand)}
.source-link:focus-visible{outline-color:var(--focus)}
.panel button,.selected-card select{transition:color .14s,background-color .14s,border-color .14s,box-shadow .14s}
.panel button:disabled{cursor:not-allowed}
.panel button svg{flex:none;pointer-events:none}
.panel-header .icon-button{background:#ffffffcf;color:#516184;border:1px solid #dce3f6;width:36px;height:36px;padding:0;border-radius:50%}
.panel-header .icon-button:hover{background:#fff;color:var(--brand);box-shadow:0 2px 7px #33458418}
.tool-tabs{display:flex;flex:0 0 auto;gap:8px;padding:7px 14px 11px;background:#fff;border-bottom:1px solid #dde3f4;box-shadow:0 2px 7px #27377008}
.tool-tabs button,.catalog-page-button{display:flex;justify-content:center;align-items:center;gap:8px}
.tool-tabs button{flex:1;min-height:42px;border:0;border-radius:11px;background:#f0f3fb;color:#516184;font-size:15px;font-weight:750}
.tool-tabs button:hover{background:#e5ecff;color:var(--brand-dark)}
.tool-tabs button[aria-selected=true],.primary{color:#fff;background:linear-gradient(110deg,#3262e8,#5746dd);box-shadow:inset 0 1px 0 #ffffff29,0 3px 8px #3547d024}
.panel-body{flex:1;padding:14px 14px 18px;counter-reset:stage;scrollbar-width:thin;scrollbar-color:#c3cee5 transparent}
.section{padding:14px;border-radius:16px;box-shadow:0 3px 11px #4b48850b}
.section-head{align-items:center;gap:8px;margin-bottom:10px;counter-increment:stage}
.section-head h2{display:flex;align-items:center;gap:9px;white-space:nowrap;font-size:16px}
.section-head h2:before{content:counter(stage,decimal-leading-zero);display:grid;place-items:center;height:22px;min-width:30px;transform:skewX(-9deg);border-radius:5px;background:#e8eeff;color:#354fcb;font:900 14px/1 system-ui,sans-serif;font-variant-numeric:tabular-nums}
.selected-role-summary,.sort-note{color:var(--muted);font-size:12px}
.selected-role-summary{min-width:0;min-height:26px;margin:0;padding:0;background:none;gap:5px}
.selected-role-summary>span,.role-option-name,.role-costume{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.clear-roles,.reset-factors{min-height:30px;padding:0 9px;border-radius:9px;font-size:12px}
.clear-roles:hover,.reset-factors:hover,#clear-pending-recognition:hover{background:#fff1f3;color:#b32445;border-color:#f5c1ce}
.search-input{min-height:42px;border-radius:11px;border-color:#d4dcee;background:#fafbff;padding:8px 12px 8px 40px;font-size:14px}
.search-input::placeholder,.recognizer-textarea::placeholder{color:#697795}
.search-input:focus{background:#fff}
.search-field svg{left:12px;top:50%;transform:translateY(-50%);width:18px;height:18px;pointer-events:none}
.role-option{position:relative;grid-template-columns:50px minmax(0,1fr);gap:9px;min-height:64px;padding:6px;border-color:#e2e7f3;background:#fcfdff;transition:background-color .15s,border-color .15s}
.role-option:hover{background:#f3f6ff;border-color:#9fb2ed}
.role-option.selected{color:var(--brand-dark);border-color:var(--brand);background:#edf2ff;box-shadow:inset 0 0 0 .5px var(--brand)}
.role-caption{display:grid;min-width:0;gap:2px}
.role-option-name{display:block;font-size:14px;font-weight:750}
.role-costume{font-size:11px;line-height:1.3;color:var(--muted)}
.role-rarity{margin:0;color:#b27400;font-size:11px;letter-spacing:.09em;line-height:1.1}
.role-check{position:absolute;right:4px;bottom:4px;display:grid;place-items:center;color:#fff;background:var(--brand);border-radius:50%;width:17px;height:17px}
.role-check svg,.factor-option-state svg{width:14px;height:14px;stroke-width:2.7}
.catalog-pagination{min-height:38px;border:0;background:none;margin-top:9px;padding:0}
.catalog-page-button,.copy-button,.undo-import{min-height:38px;border:1px solid #d6dff8;border-radius:10px;color:var(--brand-dark);background:#f4f7ff;font-size:13px;font-weight:650}
.catalog-page-button svg,.copy-button svg{width:17px;height:17px;stroke-width:2.1}
.catalog-page-button svg{transform:rotate(-90deg)}
:is(.catalog-page-button,.copy-button,.undo-import):hover:not(:disabled){background:#e8eeff;border-color:#a3b6f5;color:#253fc1}
:is(.catalog-page-button,.primary,.recognition-apply):disabled{border-color:#e2e7f2;background:#eff2f8;color:#737f9b;opacity:1;box-shadow:none}
.recognition-apply{min-height:38px;border-radius:10px;font-size:13px}
.recognition-apply:hover:not(:disabled){background:var(--brand-dark)}
.factor-tab:hover:not(.active){background:color-mix(in srgb,var(--factor-soft) 48%,white);border-color:color-mix(in srgb,var(--factor-color) 45%,white)}
.catalog-page-status{font-size:13px}
.rules{margin-top:8px;font-size:12px;color:var(--muted)}
.rules summary{width:fit-content;cursor:pointer;line-height:26px}
.rules summary:hover{color:var(--brand-dark)}
.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.factor-option.gold-skill{display:grid;row-gap:3px}
.factor-option-state{display:inline-flex;align-items:center;gap:3px}
.selected-empty{padding:9px 6px;font-size:13px}
.action-bar{position:relative;flex:none;padding:8px 14px max(12px,env(safe-area-inset-bottom));gap:6px;background:#fff;border-color:#dfe3f2;box-shadow:0 -4px 16px #444e850c}
.status{font-size:13px;line-height:1.5;min-height:20px}
.search-actions{display:grid}
.search-actions button{display:inline-flex;align-items:center;justify-content:center;gap:7px;padding:0 12px;white-space:nowrap}
.search-actions .primary{min-height:46px;font-size:15px;letter-spacing:.02em;border-radius:12px}
#depth:disabled{color:var(--muted);background:#f2f4fa;opacity:1;cursor:not-allowed}
.primary:hover:not(:disabled){filter:brightness(1.06)}
#stop-button{background:#fff1f3;color:#af2344;border:1px solid #f6bcc9;box-shadow:none}
#stop-button:hover{background:#ffe3e9;filter:none}
.panel button:active:not(:disabled){box-shadow:inset 0 0 0 50px #26356712}
@container optimizer-panel (max-width:640px){
  .priority-item,.factor-tab{font-size:14px}
  .rank-number{width:19px;font-size:13px;line-height:20px}
  .swap-priority{width:30px;height:30px;border-width:2px}
  .factor-option{padding-inline:11px;min-height:40px}
  .factor-option-name,.picked-factor{font-size:15px}
  .picked-factor{padding:7px 10px}
  .factor-catalog,.tier-items,.picked-list,.recognition-preview-list{gap:7px}
  .tier-block{grid-template-columns:72px minmax(0,1fr)}
  .tier-caption{flex-direction:column;gap:2px;font-size:13px}
  .recognition-preview{flex-wrap:wrap}
  .recognition-preview-list{flex-basis:100%}
  .settings{display:grid;grid-template-columns:1fr 1fr;gap:4px 12px}
  .scope-select{justify-content:space-between}
}
@container optimizer-panel (max-width:530px){
  .priority-suffix{display:none}
  .factor-tab{padding-inline:2px}
  .tab-dot{width:8px;height:8px;margin-right:5px}
  .rank-number{width:18px;font-size:12px}
  .picked-heading{gap:5px 7px;font-size:12px}
  .picked-heading b{font-size:14px}
}
@container optimizer-panel (max-width:485px){
  .selected-card{grid-template-columns:repeat(3,minmax(0,1fr)) auto}
  .editing-name{grid-column:1/-1}
}
@container optimizer-panel (max-width:440px){
  .panel-body{padding:10px}.section{padding:12px}
  .tool-tabs{padding-inline:10px}.race-mark{width:102px;right:50px}
  .role-option{grid-template-columns:40px minmax(0,1fr);gap:6px;padding:5px}
  .role-image{width:40px;height:40px}.role-option-name{font-size:13px}
  .section-head h2{gap:6px;font-size:15px}
  .sort-note,.selected-role-summary{font-size:11px}
}
@container optimizer-panel (max-width:400px){
  .scope-select{grid-column:1/-1}
}
@container optimizer-panel (max-width:360px){
  .race-mark{display:none}
  .role-option{grid-template-columns:34px minmax(0,1fr);gap:4px}
  .role-image{width:34px;height:34px}.role-option-name{font-size:12px}
  .role-costume{font-size:10.5px}
  .scope-select,.toggle{gap:4px;font-size:12px}
  .selected-card{gap:4px;padding-inline:5px}
  .subtype-tab{font-size:13px}
  .picked-heading span{order:1;width:100%}
  .priority-item{padding-inline:4px}
  .swap-priority{width:26px;height:26px}
  .swap-priority svg{width:16px;height:16px}
  .rank-number{width:15px;line-height:18px}
  .tab-dot{display:none}
}
@media (max-height:700px){.panel-header{padding-block:7px}.tool-tabs{padding-block:5px}.action-bar{padding-block:6px;gap:3px}.search-actions .primary{min-height:40px}}
@container optimizer-panel (max-width:330px){
  .role-tools{gap:5px}
  #role-rarity{min-width:80px;padding-inline:3px}
  .search-input{padding-inline:30px 4px;font-size:12px}
  .search-field svg{left:8px}
  .factor-option{padding-inline:9px}
  .settings,.role-catalog{grid-template-columns:minmax(0,1fr)}
  .section-head{flex-wrap:wrap}
  .selected-card{grid-template-columns:repeat(3,minmax(0,1fr))}
  .selected-remove{grid-column:1/-1}
  .sort-note{max-width:82px}
  .priority-item,.factor-tab{padding-inline:0}
  .rank-number{background:none;width:auto}
}
@media(prefers-reduced-motion:reduce){*,*:before,*:after{transition:none!important}}

      #hints-panel{flex:1;min-height:0;width:100%;border:0;background:transparent}
    </style>
    <div class="scrim" id="scrim"></div>
    <div class="panel" id="panel" tabindex="-1" role="dialog" aria-modal="true" aria-labelledby="optimizer-title" aria-hidden="true" inert>
      <header class="panel-header">
        <div class="title-wrap"><div class="brand-mark"><img src="${extensionIconUrl}" alt="" aria-hidden="true"></div><div><h1 id="optimizer-title">种马搜索器<span class="brand-credit">by Songe</span></h1><div class="subtitle"><a class="source-link" href="https://wiki.biligame.com/umamusume/" target="_blank" rel="noopener noreferrer" aria-label="打开赛马娘 BWIKI 数据来源（新窗口）">数据来源：BWIKI</a></div></div></div>
        <svg class="race-mark" viewBox="0 0 156 68" aria-hidden="true">
          <path d="M3 27h58m-37 8h46M6 43h48" stroke="currentColor" stroke-width="3"/>
          <g transform="rotate(18 87 33)" stroke="currentColor" fill="none">
            <path d="M70 15c-13 25-3 40 15 40s29-16 16-40" stroke-width="11"/>
            <path d="M64 12h13m17 0h13" stroke-width="5"/>
            <path d="M68 22c-8 22 2 33 17 33s26-14 17-33" stroke="#fff" stroke-width="3.2" stroke-dasharray=".2 11"/>
          </g>
          <path d="m124 5 2.7 7 7.3 2.5-7.3 2.5-2.7 7-2.7-7-7.3-2.5 7.3-2.5Z" fill="#ffc249"/>
          <path d="m48 6 2 5 5 2-5 2-2 5-2-5-5-2 5-2Z" fill="#f58fbe"/>
          <path d="m121 40 2 6 6 2-6 2-2 6-2-6-6-2 6-2Z" fill="#82cde8"/>
        </svg>
        <button class="icon-button" id="close" type="button" aria-label="关闭种马搜索器">${ICONS.close}</button>
      </header>
      <nav class="tool-tabs" role="tablist" aria-label="工具选择">
        <button id="seed-tab" type="button" role="tab" aria-selected="true" aria-controls="body">${ICONS.flag}种马搜索</button>
        <button id="hints-tab" type="button" role="tab" aria-selected="false" aria-controls="hints-panel" tabindex="-1">${ICONS.cards}技能查找</button>
      </nav>
      <div class="panel-body" id="body" role="tabpanel" aria-labelledby="seed-tab">
        <div id="seed-controls"></div>
        <div id="seed-results"></div>
      </div>
      <iframe id="hints-panel" title="技能查找" role="tabpanel" aria-labelledby="hints-tab" hidden></iframe>
      <footer class="action-bar"><div class="status" id="status" aria-live="polite"></div>
        <div class="search-actions">
          <button class="primary" id="search-button" type="button">${ICONS.search}<span id="search-label">开始寻找合适种马</span></button>
          <button class="primary" id="stop-button" type="button" hidden>${ICONS.stop}停止搜索并保留结果</button>
        </div>
      </footer>
    </div>
  `;

    shadow.append(template.content);
    Object.assign(elements, {
      scrim: shadow.getElementById("scrim"),
      panel: shadow.getElementById("panel"),
      close: shadow.getElementById("close"),
      body: shadow.getElementById("body"),
      controls: shadow.getElementById("seed-controls"),
      results: shadow.getElementById("seed-results"),
      status: shadow.getElementById("status"),
      searchButton: shadow.getElementById("search-button"),
      searchLabel: shadow.getElementById("search-label"),
      stopButton: shadow.getElementById("stop-button")
    });
    elements.close.addEventListener("click", () => setOpen(false));
    elements.scrim.addEventListener("click", () => setOpen(false));
    elements.searchButton.addEventListener("click", searchCandidates);
    elements.stopButton.addEventListener("click", () => state.searchController?.abort());
    elements.results.addEventListener("click", handleResultClick);
    elements.results.addEventListener("focusin", event => {
      const card = event.target.closest(".result-card");
      if (card && !card.nextElementSibling) appendResultCards(card);
    });
    const toolTabs = [shadow.getElementById("seed-tab"), shadow.getElementById("hints-tab")];
    const hintsPanel = shadow.getElementById("hints-panel");
    const hintsUrl = chrome.runtime.getURL("hint-finder/index.html");
    const actionBar = shadow.querySelector(".action-bar");
    function activateTool(index) {
      toolTabs.forEach((tab,i) => {tab.setAttribute("aria-selected",String(i===index));tab.tabIndex=i===index?0:-1;});
      if (index === 1 && !elements.body.hidden) lastSeedScroll = elements.body.scrollTop;
      elements.body.hidden = index===1;
      actionBar.hidden = index===1;
      hintsPanel.hidden = index!==1;
      if (index === 0) refreshSeedTab();
      if(index===1 && !hintsPanel.hasAttribute("src")) hintsPanel.src=hintsUrl;
    }
    toolTabs.forEach((tab,index) => {
      tab.addEventListener("click",()=>activateTool(index));
      tab.addEventListener("keydown",event=>{
        if(!["ArrowLeft","ArrowRight","Home","End"].includes(event.key))return;
        event.preventDefault();
        const next=event.key==="Home"?0:event.key==="End"?1:1-index;
        activateTool(next);toolTabs[next].focus();
      });
    });
    window.addEventListener("message",event=>{
      if(event.source!==hintsPanel.contentWindow || event.origin!==new URL(hintsUrl).origin)return;
      if(event.data?.type==="uma-hints-close")setOpen(false);
      if(event.data?.type==="uma-hints-focus-tab")toolTabs[1].focus();
      if(event.data?.type==="uma-hints-focus-close")elements.close.focus();
    });
  }

  let closedPanelTimer = null;
  let lastSeedScroll = 0;
  let restoreSeedScroll = false;

  // Keep the lightweight search state. A long-closed panel need not retain
  // thousands of result nodes, image elements or the optional OCR index.
  function releaseClosedPanel() {
    closedPanelTimer = null;
    if (state.open) return;
    state.factorIndex = null;
    elements.cardObserver?.disconnect();
    if (!renderedResults?.length) return;
    if (!elements.body.hidden) lastSeedScroll = elements.body.scrollTop;
    restoreSeedScroll = renderedResults === state.results;
    elements.results.replaceChildren();
    renderedResults = null;
  }

  function setOpen(open) {
    const firstOpen = !elements.panel;
    if (firstOpen) {
      if (!open) return;
      mountPanel();
    }
    clearTimeout(closedPanelTimer);
    closedPanelTimer = null;
    state.open = Boolean(open);
    elements.panel.classList.toggle("open", state.open);
    elements.scrim.classList.toggle("open", state.open);
    elements.panel.setAttribute("aria-hidden", String(!state.open));
    if (state.open) elements.panel.removeAttribute("inert");
    else elements.panel.setAttribute("inert", "");
    elements.launcher.hidden = state.open;
    if (state.open) {
      refreshSeedTab();
      if (firstOpen) void initialize();
      setTimeout(() => { if (state.open) elements.panel.focus({ preventScroll:true }); }, 0);
    } else {
      if (recognitionTimer !== null) {
        cancelRecognition();
        controlsDirty = true;
      }
      clearTimeout(cooldownRenderTimer);
      cooldownRenderTimer = null;
      if (state.factorIndex || renderedResults?.length) {
        closedPanelTimer = setTimeout(releaseClosedPanel, CLOSED_PANEL_RETENTION_MS);
      }
      elements.launcher.focus();
    }
  }

  elements.launcher.addEventListener("click", () => setOpen(true));
  shadow.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && state.open) setOpen(false);
    if (event.key === "Tab" && state.open) {
      const focusable = [...elements.panel.querySelectorAll("button:not([disabled]),input:not([disabled]),select:not([disabled]),iframe,[tabindex]:not([tabindex='-1'])")]
        .filter((element) => !element.hidden && element.getClientRects().length);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && (shadow.activeElement === first || shadow.activeElement === elements.panel)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && shadow.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  });

  function filteredRoles(query = state.roleQuery) {
    const normalized = String(query || "").trim().toLocaleLowerCase("zh-CN");
    return state.roles
      .filter((role) => state.roleRarity === "all" || role.rarity === Number(state.roleRarity))
      .filter((role) => !normalized || role.name.toLocaleLowerCase("zh-CN").includes(normalized));
  }

  function renderRoleCatalog(query = state.roleQuery) {
    const matches = filteredRoles(query);
    const pageCount = Math.max(1, Math.ceil(matches.length / ROLE_PAGE_SIZE));
    state.rolePage = Math.min(Math.max(1, state.rolePage), pageCount);
    const start = (state.rolePage - 1) * ROLE_PAGE_SIZE;
    const visible = matches.slice(start, start + ROLE_PAGE_SIZE);
    const items = visible.length
      ? visible.map((role) => {
        const cardId = String(role.card_id);
        const selected = state.selectedRoleIds.has(cardId);
        const rarity = role.rarity > 0 ? "★".repeat(role.rarity) : "未标星";
        const parts = role.name.match(/^[【［\[](.+?)[】］\]](.+)$/u);
        const name = parts?.[2] || role.name;
        return `<button class="role-option ${selected ? "selected" : ""}" type="button" data-role-id="${escapeHtml(cardId)}" aria-pressed="${selected}" title="${escapeHtml(role.name)} · ${rarity}">
          ${role.icon_url
            ? `<img class="role-image" src="${escapeHtml(role.icon_url)}" alt="" loading="lazy" draggable="false">`
            : `<span class="role-image role-image-fallback" aria-hidden="true">${escapeHtml(name.slice(0, 1))}</span>`}
          <span class="role-caption">
            <span class="role-option-name">${escapeHtml(name)}</span>
            ${parts ? `<span class="role-costume">${escapeHtml(parts[1])}</span>` : ""}
            <span class="role-rarity" aria-label="${role.rarity} 星">${rarity}</span>
          </span>
          ${selected ? `<span class="role-check">${ICONS.check}</span>` : ""}
        </button>`;
      }).join("")
      : '<div class="selected-empty" style="grid-column:1/-1">没有找到符合条件的角色。</div>';
    return `<div class="role-catalog" id="role-catalog">${items}</div>
      <div class="catalog-pagination" aria-label="角色目录分页" ${pageCount === 1 ? "hidden" : ""}>
        <button class="catalog-page-button" type="button" data-role-page="previous" ${state.rolePage <= 1 ? "disabled" : ""}>${ICONS.up}上一页</button>
        <span class="catalog-page-status" aria-live="polite">${state.rolePage} / ${pageCount}</span>
        <button class="catalog-page-button" type="button" data-role-page="next" ${state.rolePage >= pageCount ? "disabled" : ""}>下一页${ICONS.down}</button>
      </div>`;
  }

  function renderRoleSelector() {
    if (state.rolesCollapsed) {
      return state.roles.filter(role => state.selectedRoleIds.has(String(role.card_id))).map(role => {
        const name = escapeHtml(role.name);
        return `<button type="button" data-role-id="${escapeHtml(role.card_id)}" class="chosen-role" aria-label="取消选择${name}" title="${name}">
          ${role.icon_url ? `<img src="${escapeHtml(role.icon_url)}" alt="" loading="lazy">` : ""}
          <span>${name}</span>${ICONS.close}
        </button>`;
      }).join("");
    }
    return `<div class="role-tools">
      <div class="search-field">${ICONS.search}<input class="search-input" id="role-search" type="search" value="${escapeHtml(state.roleQuery)}" placeholder="搜索角色名称" aria-label="搜索角色名称" autocomplete="off"></div>
      <select class="select" id="role-rarity" aria-label="角色初始星级">
        ${[["all","全部星级"],["3","三星"],["2","二星"],["1","一星"]].map(([id,name]) =>
          `<option value="${id}"${state.roleRarity === id ? " selected" : ""}>${name}</option>`
        ).join("")}
      </select>
    </div>
    <div class="role-catalog-shell" id="role-catalog-shell">${renderRoleCatalog()}</div>`;
  }

  function renderColorOrder() {
    return state.colorOrder.map((colorId, index) => {
      const meta = COLOR_META[colorId];
      const adjacent = COLOR_META[state.colorOrder[index + 1]];
      const swap = adjacent ? `交换${meta.name}和${adjacent.name}` : "";
      return `<div class="priority-slot">
        <div class="priority-item" role="group" tabindex="0" data-color="${colorId}"
          aria-label="${meta.name}，第 ${index + 1} 位，拖动或按左右方向键调整" title="${meta.description} · 拖动或按左右方向键调整"
          style="--factor-color:${meta.color};--factor-soft:${meta.soft}">
          <span class="rank-number">${index + 1}</span>
          <span class="color-label">${meta.name[0]}<span class="priority-suffix">因子</span></span>
        </div>
        ${swap ? `<button type="button" class="swap-priority" data-swap="${index}" aria-label="${swap}" title="${swap}">${ICONS.swap}</button>` : ""}
      </div>`;
    }).join("");
  }

  function tierLabel(tier) {
    return tier === ranking.REQUIRED_TIER ? "必需" : ["高", "中", "低"][tier - 1];
  }

  function factorChipContent(factor, invalidStars = false) {
    const { minStars, minSelfStars } = factor;
    const name = factor.virtualGold ? `${factor.name} → ${factor.lowerSkillName}` : factor.name;
    const threshold = invalidStars ? "· 星级待修正" : `${minStars}★${minSelfStars ? `(本体${minSelfStars})` : ""}`;
    return `<span>${escapeHtml(name)} ${threshold}</span>`;
  }

  function renderFactorEditor(item) {
    if (!item) return "";
    const key = ranking.factorKey(item.type, item.num);
    const meta = factorVisualMeta(item);
    const tier = item.tier;
    const tierOptions = [1, 2, 3, ranking.REQUIRED_TIER];
    return `<div class="selected-card" id="factor-editor" role="group" aria-label="调整${escapeHtml(item.name)}"
      style="--factor-color:${meta.color};--factor-soft:${meta.soft}">
      <strong class="editing-name">${escapeHtml(item.name)}</strong>
      <label class="compact-factor-field total-star-field">家系至少
        <select class="star-select" data-total-star-key="${escapeHtml(key)}" aria-label="${escapeHtml(item.name)}最低家系合计星数">
          ${Array.from({ length: ranking.MAX_FACTOR_STARS }, (_, index) => index + 1).map((stars) => `<option value="${stars}" ${stars === ranking.clampFactorStars(item.minStars) ? "selected" : ""}>${stars}★</option>`).join("")}
        </select>
      </label>
      <label class="compact-factor-field self-star-field">本体至少
        <select class="star-select" data-self-star-key="${escapeHtml(key)}" aria-label="${escapeHtml(item.name)}最低本体星数" title="0★ 表示本体无要求">
          ${Array.from({ length: ranking.MAX_SELF_STARS + 1 }, (_, stars) => `<option value="${stars}" ${stars === 0 ? 'aria-label="0★ · 本体无要求"' : ""} ${stars === ranking.clampSelfStars(item.minSelfStars) ? "selected" : ""}>${stars}★</option>`).join("")}
        </select>
      </label>
      <label class="tier-field">优先级
        <select class="tier-select" data-tier-key="${escapeHtml(key)}" aria-label="${escapeHtml(item.name)}优先级">
          ${tierOptions.map((value) => `<option value="${value}" ${value === tier ? "selected" : ""}>${tierLabel(value)}</option>`).join("")}
        </select>
      </label>
      <button class="selected-remove" type="button" data-remove-factor="${escapeHtml(key)}" aria-label="删除${escapeHtml(item.name)}" title="移除因子">${ICONS.close}移除</button>
    </div>`;
  }

  function renderTierBlocks(chips, includeEmpty = false) {
    const groups = new Map([ranking.REQUIRED_TIER, 1, 2, 3].map(tier => [tier, []]));
    for (const { tier, html } of chips) groups.get(tier).push(html);
    return [...groups].map(([tier, items]) => {
      if (!items.length && !includeEmpty) return "";
      const name = tier === ranking.REQUIRED_TIER ? "必需" : tierLabel(tier) + "优先级";
      const count = items.length ? `<span class="tier-count">${items.length}</span>` : "";
      return `<div class="tier-block${items.length ? "" : " vacant"}" data-factor-tier="${tier}"
          role="group" aria-label="${name}，${items.length} 项">
        <div class="tier-label" aria-hidden="true"><span class="tier-caption">${name}${count}</span></div>
        ${items.length ? `<div class="tier-items">${items.join("")}</div>` : ""}
      </div>`;
    }).join("");
  }

  function renderSelectedFactors() {
    // Keep the original selection order for searches. Sort only the chips inside each group.
    const chips = [...state.selected.entries()].sort(([, a], [, b]) =>
      state.colorOrder.indexOf(a.colorId) - state.colorOrder.indexOf(b.colorId)
    ).map(([key, item]) => {
      const meta = factorVisualMeta(item);
      const info = `${item.name} · ${selectedFactorSubtitle(item)} · 家系至少 ${item.minStars}★ · 本体至少 ${item.minSelfStars}★ · ${tierLabel(item.tier)}`;
      const html = `<button type="button" draggable="true" class="picked-factor" data-edit-factor="${escapeHtml(key)}"
        aria-pressed="${state.editingFactor === key}" aria-label="${escapeHtml(info)}" title="${escapeHtml(info)} · 点击编辑，拖动可改优先级"
        style="--factor-color:${meta.color};--factor-soft:${meta.soft}">${factorChipContent(item)}</button>`;
      return { tier:item.tier, html };
    });
    return `<div class="picked-heading">
      <b>已选 ${chips.length} 项</b>
      ${chips.length ? `<span>点击编辑，拖到其他框可改优先级</span>
        <button class="reset-factors" id="reset-factors" type="button">${ICONS.reset}重置因子</button>` : '<span>选择因子后可调整星级和优先级</span>'}
    </div>
    ${chips.length ? `<div class="picked-list" id="picked-list">${renderTierBlocks(chips, true)}</div>
    ${renderFactorEditor(state.selected.get(state.editingFactor))}` : ""}
    ${renderRecognitionNotice()}`;
  }

  function normalizeCatalogSearch(value) {
    return String(value || "").normalize("NFKC").trim().toLocaleLowerCase("zh-CN");
  }

  function filteredCatalogFactors(query = state.factorQuery) {
    const normalized = normalizeCatalogSearch(query);
    return state.factors
      .filter((factor) => factor.colorId === state.activeColor)
      .filter((factor) => state.activeColor !== "white" || factor.subtype === state.activeSubtype)
      .filter((factor) => {
        if (!normalized || normalizeCatalogSearch(factor.name).includes(normalized)) return true;
        return (state.factorSearchAliases.get(factor.name) || []).some((alias) => alias.includes(normalized));
      });
  }

  function renderSubtypeTabs() {
    if (state.activeColor !== "white") return "";
    const options = Object.entries(WHITE_SUBTYPE_META).map(([id, item]) => ({ id, ...item }));
    return `<div class="subtype-tabs" role="tablist" aria-label="白因子子分类">${options.map((option) => {
      const count = state.factors.filter((factor) => factor.colorId === "white" && factor.subtype === option.id).length;
      return `<button type="button" role="tab" aria-selected="${state.activeSubtype === option.id}" class="subtype-tab ${state.activeSubtype === option.id ? "active" : ""}" data-subtype="${option.id}" style="--factor-color:${option.color};--factor-soft:${option.soft}">${option.name} ${count}</button>`;
    }).join("")}</div>`;
  }

  function renderFactorCatalog(query = state.factorQuery) {
    const matches = filteredCatalogFactors(query);
    const visible = matches.slice(0, state.catalogLimit);
    const items = visible.length
      ? visible.map((factor) => {
        const key = ranking.factorKey(factor.type, factor.num);
        const selectedItem = state.selected.get(key);
        const selected = Boolean(selectedItem && catalogFactorKey(selectedItem) === catalogFactorKey(factor));
        const equivalent = Boolean(selectedItem && !selected);
        const catalogKey = catalogFactorKey(factor);
        const mapping = factor.virtualGold ? ` → ${factor.lowerSkillName}` : "";
        return `<button class="factor-option ${factor.virtualGold ? "gold-skill" : ""} ${selected ? "selected" : ""}" type="button" ${selected ? `data-selected-factor="${escapeHtml(key)}"` : `data-add-factor="${escapeHtml(catalogKey)}"`} aria-pressed="${selected}" title="${escapeHtml(factor.name)}${escapeHtml(mapping)} · ${selected ? "再次点击取消选择" : equivalent ? "点击改用此名称显示" : escapeHtml(factor.subtype)}">
          <span class="factor-option-name">${escapeHtml(factor.name)}</span>
          ${selected || factor.virtualGold || equivalent ? `<span class="factor-option-state">${selected ? ICONS.check : factor.virtualGold ? "金技能" : "同一下位"}</span>` : ""}
          ${factor.virtualGold ? `<span class="factor-option-mapping">对应因子：${escapeHtml(factor.lowerSkillName)}</span>` : ""}
        </button>`;
      }).join("")
      : '<div class="selected-empty" style="grid-column:1/-1">没有找到符合条件的因子。</div>';
    return `<div class="factor-catalog" id="factor-catalog" aria-label="可选因子，显示 ${visible.length} / ${matches.length}">${items}</div>
      ${visible.length < matches.length ? `<button class="catalog-more" id="catalog-more" type="button">再显示 ${Math.min(60, matches.length - visible.length)} 项</button>` : ""}`;
  }

  function recognitionMessage(value) {
    if (typeof value === "string") return value;
    return String(value?.message || value?.text || value?.code || "识别时出现未知问题");
  }

  function recognitionMatchLabel(kind) {
    if (kind === "alias") return "安全简称匹配";
    if (kind === "traditional") return "繁中名称映射";
    if (kind === "traditional-fuzzy") return "繁中名称容错";
    if (kind === "traditional-fuzzy-multi") return "繁中长名称多字容错";
    if (kind === "prefix") return "唯一简称补全";
    if (kind === "fuzzy") return "一字容错纠正";
    if (kind === "fuzzy-multi") return "长名称多字容错";
    return "目录名称匹配";
  }

  function recognitionItemKey(item) {
    const factor = item?.factor || item;
    return factor?.type === undefined || factor?.num === undefined
      ? ""
      : ranking.factorKey(factor.type, factor.num);
  }

  function mergeRecognitionItems(extraItems = []) {
    const merged = new Map();
    const source = [
      ...state.recognitionBatches.flatMap((batch) => batch.resolved || []),
      ...(Array.isArray(extraItems) ? extraItems : [])
    ];
    for (const item of source) {
      const key = recognitionItemKey(item);
      if (!key) continue;
      const current = merged.get(key);
      if (!current) {
        merged.set(key, { ...item, factor: { ...(item.factor || item) } });
        continue;
      }
      current.explicitTier = recognizer.mergeGuideTiers(current.explicitTier, item.explicitTier);
      if (item.explicitTotal) {
        current.minStars = current.explicitTotal
          ? Math.max(current.minStars, item.minStars)
          : item.minStars;
        current.explicitTotal = true;
      }
      if (item.explicitSelf) {
        current.minSelfStars = current.explicitSelf
          ? Math.max(current.minSelfStars, item.minSelfStars)
          : item.minSelfStars;
        current.explicitSelf = true;
      }
    }
    return [...merged.values()];
  }

  function planRecognition(items) {
    const added = items.filter(item => !state.selected.has(recognitionItemKey(item)));
    const labelled = items.some(item => item.explicitTier != null);
    const sequential = labelled ? [] : recognizer.planSequentialSkillTiers(added);
    const tierByKey = new Map(added.map((item, i) => [
      recognitionItemKey(item), item.explicitTier ?? (state.useGuideOrder ? sequential[i] : null) ?? 1
    ]));
    return {
      tierByKey, labelled,
      canUseOrder:sequential.some(tier => tier != null),
      retained:items.length - added.length,
      unlabelled:added.filter(item => item.explicitTier == null).length
    };
  }

  function renderGuidePriorities(plan) {
    if (plan.canUseOrder) {
      const help = state.useGuideOrder ? "前 10 项高，第 11–20 项中，其余低" : "新增技能都设为高";
      return `<div class="guide-order">
        <label class="toggle"><input id="use-guide-order" type="checkbox" aria-describedby="guide-order-help" ${state.useGuideOrder ? "checked" : ""}>按技能顺序分档</label>
        <span id="guide-order-help">${help}</span>
      </div>`;
    }
    if (!plan.labelled) return "";
    const notes = ["按攻略标注分档"];
    if (plan.unlabelled) notes.push("未标注的新项设为高");
    if (plan.retained) notes.push(`${plan.retained} 项沿用已选优先级`);
    return `<p class="helper">${notes.join("，")}。</p>`;
  }

  function recognizedSelection(item, tierByKey) {
    const key = recognitionItemKey(item);
    const current = state.selected.get(key);
    return {
      ...(item.factor || item),
      tier: current ? ranking.clampTier(current.tier, 1, true) : tierByKey.get(key) ?? 1,
      minStars: item.explicitTotal ? ranking.clampFactorStars(item.minStars) : current?.minStars ?? 1,
      minSelfStars: item.explicitSelf
        ? ranking.clampSelfStars(item.minSelfStars)
        : current?.minSelfStars ?? ranking.DEFAULT_SELF_STARS
    };
  }

  function renderRecognitionItem(item, tierByKey, invalidStars) {
    const next = recognizedSelection(item, tierByKey);
    const meta = factorVisualMeta(next);
    const info = `${item.sourceText || next.name} · ${recognitionMatchLabel(item.matchKind)} · ${selectedFactorSubtitle(next)} · ${tierLabel(next.tier)}优先级`;
    const html = `<span class="picked-factor preview${invalidStars ? " invalid" : ""}"
      style="--factor-color:${meta.color};--factor-soft:${meta.soft}" title="${escapeHtml(info)}">
      ${factorChipContent(next, invalidStars)}
    </span>`;
    return { tier:next.tier, html };
  }

  function compactRecognitionText(value, maxLength = 24) {
    const text = String(value || "").replace(/\s+/g, " ").trim();
    return text.length > maxLength ? `${text.slice(0, maxLength)}…` : text;
  }

  function recognitionExamples(items, getText, limit = 3) {
    const examples = [];
    for (const item of items) {
      const text = compactRecognitionText(getText(item));
      if (text && !examples.includes(text)) examples.push(text);
      if (examples.length >= limit) break;
    }
    const remaining = Math.max(0, items.length - examples.length);
    return `${examples.join("、")}${remaining ? `，另 ${remaining} 处` : ""}`;
  }

  function renderRecognitionProblems(ambiguous, unknown, errors) {
    const total = ambiguous.length + unknown.length + errors.length;
    if (!total) return "";
    const lines = [];
    if (ambiguous.length) {
      const examples = recognitionExamples(ambiguous, (item) => {
        const source = item.sourceText || item.text || "未命名片段";
        const candidates = (item.candidates || [])
          .map((candidate) => candidate?.factor?.name || candidate?.name)
          .filter(Boolean)
          .slice(0, 2);
        return `“${source}”${candidates.length ? ` → ${candidates.join(" / ")}` : ""}`;
      });
      lines.push(`<p><b>歧义 ${ambiguous.length} 处：</b>${escapeHtml(examples)}。请补全正式名称。</p>`);
    }
    if (unknown.length) {
      const examples = recognitionExamples(unknown, (item) => typeof item === "string" ? item : item?.sourceText || item?.text || item?.normalized);
      const hint = unknown.some(item => /[○◎+]/.test(item.normalized))
        ? "请核对技能名和 ○、◎、+ 标记。" : "请检查名称或分隔符。";
      lines.push(`<p><b>未识别 ${unknown.length} 处：</b>${escapeHtml(examples)}。${hint}</p>`);
    }
    const choices = errors.filter(error => error.code === "factor-choice");
    if (choices.length) {
      const examples = recognitionExamples(choices, item => item.sourceText);
      lines.push(`<p><b>备选方案</b>${escapeHtml(examples)}</p>`);
      for (const message of new Set(choices.map(recognitionMessage))) lines.push(`<p>${escapeHtml(message)}</p>`);
    }
    const invalid = errors.filter(error => error.code !== "factor-choice");
    if (invalid.length) {
      const examples = recognitionExamples(invalid, error => recognitionMessage(error).replace(/。$/, ""));
      lines.push(`<p><b>星级或格式错误 ${invalid.length} 处：</b>${escapeHtml(examples)}。</p>`);
    }
    return `<div class="recognition-issue-summary error" id="recognition-problems" role="alert" tabindex="-1"><b>需要修改 ${total} 处，修正后才能导入</b>${lines.join("")}</div>`;
  }

  function renderRecognitionNotice() {
    if (!state.recognitionNotice) return "";
    const kind = state.recognitionNotice.kind === "error" ? "error" : "success";
    const undoLabel = state.importUndo?.kind === "reset" ? "撤销本次重置" : "撤销本次导入";
    return `<div class="recognition-notice ${kind}" id="recognition-notice" role="status">
      <span>${escapeHtml(state.recognitionNotice.message)}</span>
      ${state.importUndo ? `<button class="undo-import" id="undo-factor-import" type="button">${undoLabel}</button>` : ""}
    </div>`;
  }

  function currentRecognitionReady() {
    const result = state.recognition;
    return Boolean(result?.canApply && result.resolved?.length && !result.errors?.length &&
      !result.ambiguous?.length && !result.unknown?.length);
  }

  function renderGuideStyles(result) {
    if (!result?.styles?.length) return "";
    const options = result.hasCommon ? ["", ...result.styles] : result.styles;
    return `<div class="guide-styles" role="group" aria-label="攻略适用跑法">
      <span>${result.hasCommon ? "通用技能已包含" : "选择跑法"}</span>
      ${options.map(style => `<button type="button" data-guide-style="${escapeHtml(style)}" aria-pressed="${style === (result.style ?? "")}">${escapeHtml(style || "仅通用")}</button>`).join("")}
    </div>`;
  }

  function renderRecognitionPreview() {
    const result = state.recognition;
    const hasText = Boolean(state.quickFactorText.trim());
    const staged = state.recognitionBatches.length;
    const items = mergeRecognitionItems(result?.resolved);
    const batches = result ? [...state.recognitionBatches, result] : state.recognitionBatches;
    const canApply = items.length && (!hasText || currentRecognitionReady());
    const partial = batches.some(batch => batch.warnings?.some(w => w.code === "table-required"));
    const applyButton = `<button class="recognition-apply" id="apply-pending-recognition" type="button" ${canApply ? "" : "disabled"}>${partial ? "导入已识别" : "导入"}${items.length ? ` ${items.length} 项` : ""}</button>`;
    if (!hasText && !staged) {
      return `<div class="recognition-preview">
        <div class="recognition-summary"><button type="button" id="fill-example">填入示例</button></div>
        ${applyButton}
      </div>`;
    }
    const plan = planRecognition(items);
    const summary = hasText && !result ? "正在识别…"
      : staged && hasText ? `共 ${staged + 1} 段 · ${items.length} 项`
      : staged ? `已暂存 ${staged} 段 · ${items.length} 项`
      : `识别到 ${items.length} 项`;
    const problems = renderRecognitionProblems(result?.ambiguous || [], result?.unknown || [], result?.errors || []);
    // A bad threshold can belong to a lower skill merged into a staged gold skill.
    const invalidStarKeys = new Set((result?.errors || [])
      .filter(error => error.field === "minStars" || error.field === "minSelfStars")
      .map(recognitionItemKey));
    const empty = result && !result.resolved?.length && (!result.styles?.length || result.style);
    const chips = items.map(item =>
      renderRecognitionItem(item, plan.tierByKey, invalidStarKeys.has(recognitionItemKey(item))));
    return `<div class="recognition-summary">
      <strong>${summary}</strong>
      ${staged ? '<button type="button" id="clear-pending-recognition">清空草稿</button>' : ""}
      ${currentRecognitionReady() ? '<button type="button" id="stage-factor-recognition">追加一段</button>' : ""}
    </div>
    ${renderGuideStyles(result)}
    ${renderGuidePriorities(plan)}
    ${problems || (empty ? '<p class="recognition-issue-summary error" role="alert">本段没有可导入的因子，请核对名称或换一段攻略。</p>' : "")}
    <div class="recognition-preview">
      <div class="recognition-preview-list" aria-label="待导入因子">${renderTierBlocks(chips)}</div>
      ${applyButton}
    </div>`;
  }

  function renderQuickRecognizer() {
    const ready = Boolean(recognizer?.buildCatalogIndex && state.factors.length);
    return `<div class="quick-recognizer">
      <textarea class="recognizer-textarea" id="bulk-factor-input" rows="2" aria-label="攻略文本" placeholder="例如：${GUIDE_EXAMPLE}" ${ready ? "" : "disabled"}>${escapeHtml(state.quickFactorText)}</textarea>
      <div id="recognition-feedback" aria-live="polite">${ready ? renderRecognitionPreview() : "因子识别暂不可用，请返回手选。"}</div>
    </div>`;
  }

  function renderConfigurator() {
    const meta = activeFactorVisualMeta();
    const activeWhiteSubtype = state.activeColor === "white" ? WHITE_SUBTYPE_META[state.activeSubtype] : null;
    const searchLabel = activeWhiteSubtype ? `白因子·${activeWhiteSubtype.name}` : meta.name;
    const searchExamples = activeWhiteSubtype?.examples || meta.examples;
    return `
      <div class="factor-tabs" role="tablist" aria-label="因子颜色">${state.colorOrder.map((colorId) => {
        const tabMeta = COLOR_META[colorId];
        return `<button type="button" role="tab" aria-selected="${state.activeColor === colorId}" class="factor-tab ${state.activeColor === colorId ? "active" : ""}" data-tab="${colorId}" style="--factor-color:${tabMeta.color};--factor-soft:${tabMeta.soft}">
          <span class="tab-dot" aria-hidden="true"></span><span class="color-label">${tabMeta.name}</span>
        </button>`;
      }).join("")}</div>
      <div style="--factor-color:${meta.color};--factor-soft:${meta.soft}">
        ${renderSubtypeTabs()}
        <div class="search-field">${ICONS.search}<input class="search-input" id="factor-search" type="search" value="${escapeHtml(state.factorQuery)}" placeholder="搜索${searchLabel}，如${searchExamples}" aria-label="搜索${searchLabel}，示例：${searchExamples}" autocomplete="off" ${state.loadingFactors ? "disabled" : ""}></div>
        <div class="catalog-shell" id="catalog-shell">${renderFactorCatalog()}</div>
      </div>`;
  }

  function renderResultFactors(item, index, id) {
    const required = f => f.tier === ranking.REQUIRED_TIER;
    const collapsible = f => f.colorId === "green" || f.colorId === "white";
    const requestedKeys = new Set(item.matches.map(m => ranking.factorKey(m.type, m.num)));
    const others = ranking.summarizeCandidateFactors(item.candidate)
      .filter(f => !requestedKeys.has(ranking.factorKey(f.type, f.num)))
      .sort((a, b) => a.type - b.type || a.name.localeCompare(b.name, "zh-CN"));

    function factorName(f) {
      return f.virtualGold ? `${f.name} → ${f.lowerSkillName}` : f.name;
    }

    function requiredLabel(content) {
      return `<b class="required-tag">必需</b><span class="required-name">${content}</span>`;
    }

    function chip(factor, selected) {
      const meta = factorVisualMeta(factor);
      const name = selected ? factorName(factor)
        : state.factorCatalogNames.get(ranking.factorKey(factor.type, factor.num)) || factor.name;
      const isRequired = selected && required(factor);
      const gaps = [];
      if (selected && !factor.meetsTotalThreshold) gaps.push(`家系差${factor.minStars - factor.stars}★`);
      if (selected && !factor.meetsSelfThreshold) gaps.push(`本体差${factor.minSelfStars - factor.selfStars}★`);
      const info = `${isRequired ? "必需" : selected ? "已选" : meta.name} · ${name} · 家系 ${factor.stars}★ · 本体 ${factor.selfStars}★`;
      const self = factor.selfStars || (selected && factor.minSelfStars) ? `(本体${factor.selfStars})` : "";
      const content = `${escapeHtml(name)} ${factor.stars}★${self}${gaps.length ? `<strong>${gaps.join(" · ")}</strong>` : ""}`;
      const kind = selected ? "selected-factor" : collapsible(factor) ? "other-factor extra-factor" : "other-factor";
      const classes = `${kind}${isRequired ? " required-factor" : ""}${gaps.length ? " shortfall" : ""}`;
      return `<span class="match-chip ${classes}" style="--factor-color:${meta.color};--factor-soft:${meta.soft}" title="${escapeHtml(info)}">${isRequired ? requiredLabel(content) : content}</span>`;
    }

    // Keep blue/red and all requested factors above the divider. Both
    // sections use the same color order, with gold scenarios next to white.
    const pinned = [];
    const primary = { blue: [], red: [], green: [], scenario: [], white: [] };
    const extras = { green: [], scenario: [], white: [] };
    const groupKey = f => f.subtype === "剧本" ? "scenario" : f.colorId;
    for (const f of item.matches) {
      const group = required(f) ? pinned : primary[groupKey(f)];
      group.push(chip(f, true));
    }
    const missing = [];
    for (const f of item.misses) {
      const name = escapeHtml(factorName(f));
      if (required(f)) {
        const meta = factorVisualMeta(f);
        pinned.push(`<span class="missing-chip required-factor" style="--factor-color:${meta.color};--factor-soft:${meta.soft}">${requiredLabel(name + " · 未找到")}</span>`);
      } else {
        missing.push(`<span class="missing-chip">${name}</span>`);
      }
    }
    // If only one of the white subgroups has selections, show it first.
    const whiteGroups = primary.white.length && !primary.scenario.length
      ? ["white", "scenario"] : ["scenario", "white"];
    for (const f of others) {
      const section = collapsible(f) ? extras : primary;
      section[groupKey(f)].push(chip(f, false));
    }
    const order = state.resultContext.colorOrder.flatMap(color => color === "white" ? whiteGroups : color);
    const byColor = section => order.map(key => section[key]?.join("")).join("");
    const main = pinned.join("") + byColor(primary);
    const extra = byColor(extras);
    const missingTitle = missing.length < item.misses.length ? "其他缺项" : "未找到的目标因子";
    const expanded = !state.resultContext.collapsedIds.has(id);
    return `${main ? `<div class="factor-chip-list primary-factors">${main}</div>` : ""}
      ${missing.length ? `<h4 class="missing-title">${missingTitle} · ${missing.length}</h4><div class="factor-chip-list">${missing.join("")}</div>` : ""}
      ${extra ? `<button type="button" class="detail-toggle" aria-expanded="${expanded}" aria-controls="extras-${index}"><span class="detail-title">其他因子</span><span class="detail-action">${expanded ? "收起" : "展开"}</span>${ICONS.down}</button>
        <div class="factor-chip-list result-details" id="extras-${index}"${expanded ? "" : " hidden"}>${extra}</div>` : ""}`;
  }

  function renderResults(count = state.results.length) {
    if (!state.results.length) return "";
    return `
      <section class="section" id="results-section">
        <div class="results-heading"><h2>推荐列表</h2>${state.resultContext?.live ? "" : `<span class="result-count">共 ${state.resultTotal} 位候选</span>`}</div>
        ${state.resultContext?.partial ? '<p class="status error">搜索中断，仅展示已取得的部分结果。</p>' : ""}
        <p id="results-stale" class="status" hidden>搜索条件已变更，以下仍为上次结果。</p>
        <div class="result-list">${renderResultCards(0, count)}</div>
      </section>`;
  }

  function renderResultCards(start, end) {
    const { requiredRequestedCount, requestedCount } = state.results[0];
    const onlyRequired = requiredRequestedCount > 0 && requiredRequestedCount === requestedCount;
    const scoreLabel = onlyRequired ? "必需达标率" : requiredRequestedCount ? "偏好分" : "综合匹配";
    return state.results.slice(start, end).map((item, offset) => {
      const index = start + offset;
      const candidate = item.candidate;
      const hero = candidate.hero_card || {};
      const id = String(candidate.role_id || "未知");
      const image = hero.icon_url || "";
      const displayName = String(hero.name || hero.card_name || "").trim()
        || (image && state.roles.find(role => role.icon_url === image)?.name) || "本体";
      const parentImages = [hero.icon_url_f || "", hero.icon_url_m || ""];
      const requiredOK = item.requiredSatisfiedCount === item.requiredRequestedCount;
      return `<article class="result-card" data-index="${index}">
        <div class="result-banner">
          <span class="rank-bib" aria-label="第 ${index + 1} 名">${index + 1}</span>
          <span class="result-id">ID ${escapeHtml(id)}</span>
          <button class="copy-button" type="button" data-copy-id="${escapeHtml(id)}">${ICONS.copy}复制 ID</button>
        </div>
        <div class="result-top">
          <div class="hero-family">
            ${image ? `<img class="hero-image" src="${escapeHtml(image)}" alt="${escapeHtml(displayName)}头像" loading="lazy">` : '<div class="hero-image" aria-hidden="true"></div>'}
            <div class="parent-images">${parentImages.map((parentImage, parentIndex) => parentImage
              ? `<img class="parent-image" src="${escapeHtml(parentImage)}" alt="父辈${parentIndex + 1}头像" loading="lazy">`
              : '<div class="parent-image" aria-hidden="true"></div>'
            ).join("")}</div>
          </div>
          <div class="result-identity">
            <div class="result-name">${escapeHtml(displayName)} <span>${Number(hero.win_race_count || 0)} 胜</span></div>
            <div class="result-meta">
              ${requiredRequestedCount ? `<b class="required-status ${requiredOK ? "met" : "unmet"}">必需达标 ${item.requiredSatisfiedCount}/${requiredRequestedCount}</b>` : ""}
              ${onlyRequired ? "" : `<span>总达标 ${item.satisfiedCount}/${requestedCount}</span>`}
            </div>
          </div>
          <div class="score"><div class="score-value">${item.score.toFixed(1)}${onlyRequired ? "%" : ""}</div><div class="score-label">${scoreLabel}</div></div>
        </div>
        ${renderResultFactors(item, index, id)}
      </article>`;
    }).join("");
  }

  function handleResultClick(event) {
    const toggle = event.target.closest(".detail-toggle");
    if (!toggle) return copyResultId(event);
    const card = toggle.closest(".result-card");
    const id = String(state.results[Number(card.dataset.index)].candidate.role_id);
    const details = card.querySelector(".result-details");
    details.hidden = !details.hidden;
    toggle.setAttribute("aria-expanded", String(!details.hidden));
    toggle.querySelector(".detail-action").textContent = details.hidden ? "展开" : "收起";
    // A live update can move this friend to a different rank.
    if (details.hidden) state.resultContext.collapsedIds.add(id);
    else state.resultContext.collapsedIds.delete(id);
  }

  // Edits to the form do not change the results of the previous search.
  let renderedResults = null;
  let controlsDirty = true;

  function appendResultCards(card) {
    const list = card.parentElement;
    if (!list || !elements.results.contains(card) || list.lastElementChild !== card ||
        renderedResults !== state.results || elements.cardCount >= state.results.length) return;
    elements.cardObserver?.disconnect();
    const end = Math.min(elements.cardCount + CARD_BATCH_SIZE, state.results.length);
    list.insertAdjacentHTML("beforeend", renderResultCards(elements.cardCount, end));
    elements.cardCount = end;
    if (end < state.results.length) elements.cardObserver?.observe(list.lastElementChild);
  }

  function refreshResults() {
    if (renderedResults === state.results) return;
    elements.cardObserver?.disconnect();
    // Retain the extent already browsed during a live refresh or a reopen.
    // A fresh search clears the list first, resetting the initial batch.
    const total = state.results.length;
    elements.cardCount = typeof IntersectionObserver === "undefined" ? total :
      Math.min(total, Math.max(CARD_BATCH_SIZE, elements.cardCount || 0));
    elements.results.innerHTML = renderResults(elements.cardCount);
    renderedResults = state.results;
    if (elements.cardCount < total) {
      elements.cardObserver ??= new IntersectionObserver(entries => {
        for (const entry of entries) if (entry.isIntersecting) appendResultCards(entry.target);
      }, { root: elements.body, rootMargin: "0px 0px 1000px 0px" });
      elements.cardObserver.observe(elements.results.querySelector(".result-list").lastElementChild);
    }
    if (restoreSeedScroll) {
      elements.body.scrollTop = lastSeedScroll;
      restoreSeedScroll = false;
    }
  }

  function refreshSeedTab() {
    if (!state.open || elements.body.hidden) return;
    if (controlsDirty) {
      renderControls();
      controlsDirty = false;
    }
    refreshResults();
    updateActionBar();
  }

  function render() {
    controlsDirty = true;
    refreshSeedTab();
  }

  function qualityHelp() {
    return state.highQuality
      ? `高质量搜索固定每组 ${ranking.MAX_SEARCH_DEPTH} 页，会补查关键组合和靠后的因子，耗时更长。搜索中可随时停止并保留结果。`
      : `普通搜索每组最多 ${state.depth} 页。开启高质量搜索会切换到 ${ranking.MAX_SEARCH_DEPTH} 页，关闭后恢复当前页数。`;
  }

  function renderControls() {
    const roleCount = state.selectedRoleIds.size;
    const roleAction = state.rolesCollapsed ? "展开角色目录" : "收起角色目录";
    const showRules = shadow.getElementById("factor-rules")?.open;
    elements.controls.inert = state.loadingRoles || state.loadingFactors;
    elements.controls.innerHTML = `
      <section class="section">
        <div class="section-head">
          <h2>选择角色</h2>
          <div class="selected-role-summary">
            <span aria-live="polite" title="可多选，留空搜索全部">${roleCount ? `已选 ${roleCount} 位` : "不限角色"}</span>
            ${roleCount ? '<button class="clear-roles" id="clear-roles" type="button" aria-label="清空角色">清空</button>' : ""}
            <button type="button" id="role-toggle" aria-controls="role-area" aria-expanded="${!state.rolesCollapsed}" title="${roleAction}" aria-label="${roleAction}">${state.rolesCollapsed ? ICONS.down : ICONS.up}</button>
          </div>
        </div>
        <div id="role-area" class="${state.rolesCollapsed ? "chosen-roles" : ""}">${state.loadingRoles ? '<div class="loading-line" aria-label="正在加载角色目录"></div>' : renderRoleSelector()}</div>
      </section>
      <section class="section">
        <div class="section-head"><h2>颜色优先级</h2>
          <span class="sort-note" title="数字越小越优先。同分时按此顺序比较。">拖动排序或点双箭头交换</span>
        </div>
        <div class="priority-list" id="priority-list" role="group" aria-label="颜色优先级，从左至右依次降低">${renderColorOrder()}</div>
      </section>
      <section class="section factor-section">
        <div class="section-head">
          <h2>因子与星级</h2>
          <button type="button" class="toggle-guide" id="toggle-guide">${state.guideOpen ? ICONS.back + "返回手选" : ICONS.clipboard + "粘贴攻略"}</button>
        </div>
        ${state.loadingFactors ? '<div class="loading-line" aria-label="正在加载因子目录"></div>'
          : state.guideOpen ? renderQuickRecognizer() : renderConfigurator()}
        <div id="selected-factors">${renderSelectedFactors()}</div>
        <details class="rules" id="factor-rules" ${showRules ? "open" : ""}>
          <summary>星级与评分规则</summary>
          <p class="helper">新因子默认家系 1★、本体 0★。本体 0★ 表示本体可以没有该因子。四类因子均可设为“必需”，未达双门槛时不算合格。排序先比必需达标数，再比偏好分。</p>
          <p class="helper">普通因子星级不足时仍可获得部分分数。达标后，绿因子优先本体携带，白因子优先覆盖更多同档目标。</p>
          <p class="helper">全部白因子合计最多占 1.5 分，包含未选项。翘尾巴等 7 项泛用技能在这部分权重更高。目标较多时上限会降低。只选必需时，达标率不受影响。</p>
        </details>
      </section>
      <section class="section">
        <div class="section-head"><h2>搜索范围</h2></div>
        <div class="settings">
          <label class="scope-select">每组候选页数<select class="select" id="depth" aria-describedby="quality-help" ${state.highQuality ? "disabled" : ""}>${renderDepthOptions(effectiveDepth())}</select></label>
          <label class="scope-select">最低胜场<input id="min-wins" type="number" inputmode="numeric" min="0" step="1" placeholder="不限" value="${state.minWinRaceCount || ""}" title="留空或填 0 表示不限"></label>
          <label class="toggle"><input id="high-quality" type="checkbox" aria-describedby="quality-help" ${state.highQuality ? "checked" : ""}>高质量搜索</label>
          <label class="toggle"><input id="filter-full" type="checkbox" ${state.filterFull ? "checked" : ""}>过滤关注人数已满</label>
        </div>
        <p class="helper" id="quality-help" role="status">${qualityHelp()}</p>
      </section>`;
    bindRenderedEvents();
  }

  function updateActionBar() {
    const winError = shadow.getElementById("min-wins")?.validationMessage;
    const stale = state.resultContext && (winError || state.resultContext.signature !== JSON.stringify(preferenceDocument()));
    const notice = shadow.getElementById("results-stale");
    if (notice) notice.hidden = !stale;
    elements.status.textContent = winError || (stale && state.statusKind !== "error"
      ? "条件已变更，请重新搜索以更新结果。" : state.status);
    elements.status.className = `status ${winError ? "error" : state.statusKind}`;
    const remainingCooldown = cooldownSeconds();
    elements.searchButton.disabled = state.busy
      || Boolean(winError)
      || state.loadingFactors
      || state.loadingRoles
      || !state.selected.size
      || remainingCooldown > 0;
    elements.searchLabel.textContent = state.busy
      ? "正在汇总并评分…"
      : remainingCooldown > 0 ? `请稍候 ${remainingCooldown} 秒` : "开始寻找合适种马";
    elements.searchButton.hidden = state.busy;
    elements.stopButton.hidden = !state.busy;
    scheduleCooldownRender();
  }

  function moveColor(from, to) {
    const source = state.colorOrder[from];
    const target = state.colorOrder[to];
    if (!source || !target || source === target) return;
    // Dropping on either half of a color always lands at its numbered position.
    state.colorOrder = ranking.reorderColor(state.colorOrder, source, target, from < to ? "after" : "before");
    savePreferences();
    render();
    shadow.querySelector(`.priority-item[data-color="${source}"]`)?.focus({ preventScroll:true });
  }

  function bindPriorityDrag(list) {
    const items = [...list.querySelectorAll(".priority-item")];
    let drag = null;

    list.addEventListener("click", (event) => {
      const swap = event.target.closest("[data-swap]");
      if (!swap) return;
      const index = Number(swap.dataset.swap);
      moveColor(index, index + 1);
      shadow.querySelector(`[data-swap="${index}"]`)?.focus({ preventScroll:true });
    });
    list.addEventListener("keydown", (event) => {
      const from = items.indexOf(event.target);
      if (from < 0 || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
      event.preventDefault();
      moveColor(from, from + (event.key === "ArrowLeft" ? -1 : 1));
    });
    function destination(event) {
      const rect = list.getBoundingClientRect();
      if (event.clientY < rect.top - 16 || event.clientY > rect.bottom + 16 ||
          event.clientX < rect.left - 16 || event.clientX > rect.right + 16) return -1;
      const distances = items.map(item => {
        const box = item.getBoundingClientRect();
        return Math.abs(event.clientX - box.left - box.width / 2);
      });
      return distances.indexOf(Math.min(...distances));
    }
    function finishDrag(event) {
      if (drag?.pointer !== event.pointerId) return;
      const { from, moved } = drag;
      drag = null;
      items.forEach(item => item.classList.remove("dragging", "destination"));
      if (moved && event.type === "pointerup") moveColor(from, destination(event));
    }
    list.addEventListener("pointerdown", (event) => {
      const from = items.indexOf(event.target.closest(".priority-item"));
      if (from < 0 || event.button !== 0 || !event.isPrimary) return;
      drag = { from, pointer:event.pointerId, start:event.clientX, moved:false };
      list.setPointerCapture(event.pointerId);
    });
    list.addEventListener("pointermove", (event) => {
      if (drag?.pointer !== event.pointerId) return;
      if (!drag.moved && Math.abs(event.clientX - drag.start) < 4) return;
      drag.moved = true;
      const to = destination(event);
      items[drag.from].classList.add("dragging");
      items.forEach((item, index) => item.classList.toggle("destination", index === to && index !== drag.from));
    });
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) list.addEventListener(type, finishDrag);
  }

  function updateFactorCatalog(query) {
    state.factorQuery = String(query || "");
    const shell = shadow.getElementById("catalog-shell");
    if (!shell) return;
    shell.innerHTML = renderFactorCatalog(state.factorQuery);
  }

  function updateRoleCatalog(query) {
    state.roleQuery = String(query || "");
    const shell = shadow.getElementById("role-catalog-shell");
    if (!shell) return;
    shell.innerHTML = renderRoleCatalog(state.roleQuery);
  }

  function cloneSelectedMap(source = state.selected) {
    return new Map([...source.entries()].map(([key, value]) => [key, { ...value }]));
  }

  function invalidateFactorImportUndo() {
    if (!state.importUndo && !state.recognitionNotice) return;
    state.importUndo = null;
    state.recognitionNotice = null;
    shadow.getElementById("recognition-notice")?.remove();
  }

  function refreshRecognitionPreview() {
    const feedback = shadow.getElementById("recognition-feedback");
    if (feedback) feedback.innerHTML = renderRecognitionPreview();
  }

  function cancelRecognition() {
    clearTimeout(recognitionTimer);
    recognitionTimer = null;
  }

  function recognizeQuickFactorText(style = state.recognition?.style) {
    cancelRecognition();
    if (!state.quickFactorText.trim()) return;
    try {
      // Only build the text index when the player first uses the guide.
      state.factorIndex ??= recognizer.buildCatalogIndex(state.factors, {
        aliases: traditionalNameMap?.buildAliases?.(state.factors) || []
      });
      state.recognition = recognizer.recognizeFactorText(state.quickFactorText, state.factorIndex, { style });
    } catch (error) {
      state.recognition = { canApply:false, errors:[error instanceof Error ? error.message : String(error)] };
    }
    refreshRecognitionPreview();
  }

  function updateGuideText(text, composing = false) {
    cancelRecognition();
    if (!state.importUndo && state.recognitionNotice) invalidateFactorImportUndo();
    state.quickFactorText = text;
    // Invalidate an earlier paste immediately, before the next preview is ready.
    state.recognition = null;
    refreshRecognitionPreview();
    if (text.trim() && !composing) recognitionTimer = setTimeout(recognizeQuickFactorText, 180);
  }

  function stageRecognizedFactors() {
    if (!currentRecognitionReady()) return;
    const { resolved, warnings } = state.recognition;
    state.recognitionBatches.push({ resolved, warnings });
    const input = shadow.getElementById("bulk-factor-input");
    input.value = "";
    updateGuideText("");
    input.focus();
  }

  function clearPendingRecognition() {
    state.recognitionBatches = [];
    state.useGuideOrder = true;
    const input = shadow.getElementById("bulk-factor-input");
    input.value = "";
    updateGuideText("");
    input.focus();
  }

  function applyPendingRecognizedFactors() {
    if (state.quickFactorText.trim() && !currentRecognitionReady()) return;
    const resolved = mergeRecognitionItems(state.recognition?.resolved);
    if (!resolved.length) return;
    const before = cloneSelectedMap();
    const { tierByKey } = planRecognition(resolved);
    let added = 0;
    let updated = 0;
    let unchanged = 0;
    for (const item of resolved) {
      const key = recognitionItemKey(item);
      const current = state.selected.get(key);
      const next = recognizedSelection(item, tierByKey);
      if (!current) added += 1;
      else if (
        current.minStars !== next.minStars ||
        current.minSelfStars !== next.minSelfStars ||
        current.tier !== next.tier
      ) updated += 1;
      else unchanged += 1;
      state.selected.set(key, next);
    }
    const changed = added + updated;
    state.importUndo = changed ? { kind: "import", selected: before } : null;
    const batchCount = state.recognitionBatches.length + (state.recognition ? 1 : 0);
    state.recognitionBatches = [];
    state.useGuideOrder = true;
    state.recognition = null;
    state.quickFactorText = "";
    state.guideOpen = false;
    state.editingFactor = null;
    state.recognitionNotice = {
      kind: "success",
      message: `已导入 ${batchCount > 1 ? batchCount + " 段共 " : ""}${resolved.length} 项，新增 ${added}、更新 ${updated}${unchanged ? `、保持 ${unchanged}` : ""}。`
    };
    savePreferences();
    render();
    shadow.getElementById("selected-factors")?.scrollIntoView({ block:"nearest" });
    shadow.getElementById("undo-factor-import")?.focus({ preventScroll:true });
  }

  function undoRecognizedFactorImport() {
    if (!state.importUndo?.selected) return;
    const undo = state.importUndo;
    const undoKind = undo.kind;
    state.selected = cloneSelectedMap(undo.selected);
    state.editingFactor = null;
    if (undoKind === "reset") {
      state.results = Array.isArray(undo.results) ? undo.results : [];
      state.resultContext = undo.resultContext;
      state.resultTotal = undo.resultTotal ?? state.results.length;
      state.status = undo.status || "已恢复重置前的因子选择。";
      state.statusKind = undo.statusKind || "neutral";
    }
    state.importUndo = null;
    state.recognitionNotice = {
      kind: "success",
      message: undoKind === "reset" ? "已恢复重置前的因子选择。" : "已撤销上一次攻略导入。"
    };
    savePreferences();
    render();
    setTimeout(() => shadow.getElementById(state.guideOpen ? "bulk-factor-input" : "factor-search")?.focus({ preventScroll:true }), 0);
  }

  function resetSelectedFactors() {
    const pendingCount = mergeRecognitionItems().length;
    const hasRecognition = Boolean(state.recognition || state.quickFactorText.trim());
    if (!state.selected.size && !pendingCount && !hasRecognition) return;
    const before = cloneSelectedMap();
    const clearedCount = state.selected.size;
    const undo = clearedCount ? {
      kind: "reset",
      selected: before,
      results: state.results,
      resultContext: state.resultContext,
      resultTotal: state.resultTotal,
      status: state.status,
      statusKind: state.statusKind
    } : null;
    cancelRecognition();
    state.editingFactor = null;
    state.selected.clear();
    state.results = [];
    state.resultContext = null;
    state.resultTotal = 0;
    state.recognition = null;
    state.recognitionBatches = [];
    state.useGuideOrder = true;
    state.quickFactorText = "";
    state.importUndo = undo;
    state.recognitionNotice = {
      kind: "success",
      message: `已重置 ${clearedCount} 个已选因子${pendingCount ? `及 ${pendingCount} 个待导入因子` : ""}。角色、颜色顺序和搜索范围保持不变。`
    };
    state.statusKind = "neutral";
    state.status = state.catalogStatus || "";
    savePreferences();
    render();
    setTimeout(() => shadow.getElementById(undo ? "undo-factor-import" : "bulk-factor-input")?.focus(), 0);
  }

  function bindSelectedFactors(container) {
    let draggedKey = null;
    function refresh(focusSelector) {
      const scroll = new Map();
      for (const list of container.querySelectorAll(".tier-items")) {
        if (list.scrollTop) scroll.set(list.parentElement.dataset.factorTier, list.scrollTop);
      }
      container.innerHTML = renderSelectedFactors();
      for (const list of container.querySelectorAll(".tier-items")) {
        list.scrollTop = scroll.get(list.parentElement.dataset.factorTier) || 0;
      }
      if (focusSelector) container.querySelector(focusSelector)?.focus({ preventScroll:true });
    }
    function editFactor(key, field, value, focusSelector) {
      const item = state.selected.get(key);
      if (!item || item[field] === value) return;
      invalidateFactorImportUndo();
      item[field] = value;
      savePreferences();
      refresh(focusSelector);
      if (field === "tier") {
        // Reveal the moved chip without scrolling the editor off the panel.
        const chip = container.querySelector(`[data-edit-factor="${CSS.escape(key)}"]`);
        if (chip) {
          const list = chip.parentElement;
          const bottom = chip.offsetTop + chip.offsetHeight;
          if (chip.offsetTop < list.scrollTop) list.scrollTop = chip.offsetTop;
          else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
        }
      }
      if (state.guideOpen) refreshRecognitionPreview();
    }
    container.addEventListener("click", (event) => {
      const button = event.target.closest("button");
      if (!button) return;
      if (button.id === "undo-factor-import") return undoRecognizedFactorImport();
      if (button.id === "reset-factors") return resetSelectedFactors();
      const { editFactor:key, removeFactor } = button.dataset;
      if (key) {
        state.editingFactor = state.editingFactor === key ? null : key;
        refresh(`[data-edit-factor="${CSS.escape(key)}"]`);
        shadow.getElementById("factor-editor")?.scrollIntoView({ block:"nearest" });
      } else if (state.selected.has(removeFactor)) {
        invalidateFactorImportUndo();
        state.selected.delete(removeFactor);
        state.editingFactor = null;
        const scroll = shadow.getElementById("factor-catalog")?.scrollTop || 0;
        updateFactorCatalog(state.factorQuery);
        const catalog = shadow.getElementById("factor-catalog");
        if (catalog) catalog.scrollTop = scroll;
        savePreferences();
        refresh("[data-edit-factor]");
        refreshRecognitionPreview();
        updateActionBar();
      }
    });
    container.addEventListener("change", ({ target }) => {
      const { totalStarKey, selfStarKey, tierKey } = target.dataset;
      if (totalStarKey) editFactor(totalStarKey, "minStars", ranking.clampFactorStars(target.value), "[data-total-star-key]");
      if (selfStarKey) editFactor(selfStarKey, "minSelfStars", ranking.clampSelfStars(target.value), "[data-self-star-key]");
      if (tierKey) editFactor(tierKey, "tier", ranking.clampTier(target.value, 1, true), "[data-tier-key]");
    });

    function clearDrag() {
      draggedKey = null;
      container.querySelector(".dragging")?.classList.remove("dragging");
      container.querySelector(".factor-drop-active")?.classList.remove("factor-drop-active");
    }
    container.addEventListener("dragstart", (event) => {
      const chip = event.target.closest("[data-edit-factor]");
      if (!chip) return;
      draggedKey = chip.dataset.editFactor;
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", draggedKey);
      chip.classList.add("dragging");
    });
    container.addEventListener("dragend", clearDrag);
    container.addEventListener("dragleave", (event) => {
      const block = event.target.closest("[data-factor-tier]");
      if (block && !block.contains(event.relatedTarget)) block.classList.remove("factor-drop-active");
    });
    container.addEventListener("dragover", (event) => {
      if (!draggedKey) return;
      const target = event.target.closest("[data-factor-tier]");
      container.querySelector(".factor-drop-active")?.classList.remove("factor-drop-active");
      if (!target) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      target.classList.add("factor-drop-active");
    });
    container.addEventListener("drop", (event) => {
      const target = event.target.closest("[data-factor-tier]");
      if (!draggedKey || !target) return;
      event.preventDefault();
      const key = draggedKey;
      clearDrag();
      editFactor(key, "tier", ranking.clampTier(target.dataset.factorTier, 1, true));
    });
  }

  function bindGuideInput(input) {
    input.addEventListener("input", (event) => updateGuideText(input.value, event.isComposing));
    input.addEventListener("compositionend", () => updateGuideText(input.value));
    input.addEventListener("keydown", (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key === "Enter" && !event.isComposing) {
        event.preventDefault();
        recognizeQuickFactorText();
      }
    });
    const feedback = shadow.getElementById("recognition-feedback");
    feedback.addEventListener("change", event => {
      if (event.target.id !== "use-guide-order") return;
      state.useGuideOrder = event.target.checked;
      const list = feedback.querySelector(".recognition-preview-list");
      const scroll = list.scrollTop;
      refreshRecognitionPreview();
      feedback.querySelector(".recognition-preview-list").scrollTop = scroll;
      shadow.getElementById("use-guide-order")?.focus({ preventScroll:true });
    });
    feedback.addEventListener("click", (event) => {
      const button = event.target.closest("button");
      if (!button || button.disabled) return;
      const style = button.dataset?.guideStyle;
      if (style !== undefined && state.recognition?.styles?.length &&
          (style === "" || state.recognition.styles.includes(style))) {
        recognizeQuickFactorText(style);
        feedback.querySelector('[data-guide-style][aria-pressed="true"]')?.focus?.({ preventScroll:true });
        return;
      }
      if (button.id === "fill-example") {
        input.value = GUIDE_EXAMPLE;
        updateGuideText(input.value);
        input.focus();
      }
      if (button.id === "stage-factor-recognition") stageRecognizedFactors();
      if (button.id === "clear-pending-recognition") clearPendingRecognition();
      if (button.id === "apply-pending-recognition") applyPendingRecognizedFactors();
    });
    if (!state.recognition && input.value.trim()) updateGuideText(input.value);
  }

  function bindMinWins(input) {
    input.addEventListener("input", () => {
      // A partially typed number such as "-" also has an empty value in Chromium.
      const wins = input.validity.badInput ? null : ranking.clampMinWinRaceCount(input.value, null);
      input.setCustomValidity(wins === null ? "最低胜场请填 0 或正整数，留空表示不限。" : "");
      if (wins !== null && state.minWinRaceCount !== wins) {
        state.minWinRaceCount = wins;
        savePersistentPreferences();
      }
      updateActionBar();
    });
    input.addEventListener("blur", () => {
      if (input.validity.valid) input.value = state.minWinRaceCount || "";
    });
  }

  function bindRenderedEvents() {
    shadow.getElementById("toggle-guide").addEventListener("click", () => {
      cancelRecognition();
      state.guideOpen = !state.guideOpen;
      state.editingFactor = null;
      render();
      shadow.getElementById(state.guideOpen ? "bulk-factor-input" : "factor-search")?.focus({ preventScroll:true });
    });
    const bulkInput = shadow.getElementById("bulk-factor-input");
    if (bulkInput && !bulkInput.disabled) bindGuideInput(bulkInput);
    bindPriorityDrag(shadow.getElementById("priority-list"));
    bindSelectedFactors(shadow.getElementById("selected-factors"));

    shadow.getElementById("role-toggle").addEventListener("click", () => {
      state.rolesCollapsed = !state.rolesCollapsed;
      render();
      shadow.getElementById("role-toggle").focus({ preventScroll:true });
    });
    shadow.getElementById("role-rarity")?.addEventListener("change", (event) => {
      state.roleRarity = event.target.value;
      state.rolePage = 1;
      updateRoleCatalog(state.roleQuery);
    });
    const roleSearch = shadow.getElementById("role-search");
    roleSearch?.addEventListener("input", () => {
      state.rolePage = 1;
      updateRoleCatalog(roleSearch.value);
    });
    const roleCatalogShell = shadow.getElementById("role-area");
    roleCatalogShell?.addEventListener("click", (event) => {
      const pageButton = event.target.closest("[data-role-page]");
      if (pageButton) {
        const requestedDirection = pageButton.dataset.rolePage;
        state.rolePage += requestedDirection === "next" ? 1 : -1;
        updateRoleCatalog(state.roleQuery);
        const preferred = shadow.querySelector(`[data-role-page="${requestedDirection}"]`);
        const fallbackDirection = requestedDirection === "next" ? "previous" : "next";
        const focusTarget = preferred && !preferred.disabled
          ? preferred
          : shadow.querySelector(`[data-role-page="${fallbackDirection}"]`);
        focusTarget?.focus();
        return;
      }
      const roleOption = event.target.closest("[data-role-id]");
      if (!roleOption) return;
      const cardId = roleOption.dataset.roleId;
      if (state.selectedRoleIds.has(cardId)) state.selectedRoleIds.delete(cardId);
      else state.selectedRoleIds.add(cardId);
      savePreferences();
      render();
      const focusTarget = state.rolesCollapsed ? shadow.getElementById("role-toggle")
        : shadow.querySelector(`[data-role-id="${CSS.escape(cardId)}"]`);
      focusTarget?.focus({ preventScroll:true });
    });
    shadow.getElementById("clear-roles")?.addEventListener("click", () => {
      state.selectedRoleIds.clear();
      savePreferences();
      render();
      shadow.getElementById(state.rolesCollapsed ? "role-toggle" : "role-search")?.focus({ preventScroll:true });
    });
    shadow.querySelectorAll(".factor-tab").forEach((button) => button.addEventListener("click", () => {
      state.activeColor = button.dataset.tab;
      state.factorQuery = "";
      state.catalogLimit = 60;
      render();
    }));
    shadow.querySelectorAll(".subtype-tab").forEach((button) => button.addEventListener("click", () => {
      state.activeSubtype = button.dataset.subtype;
      state.factorQuery = "";
      state.catalogLimit = 60;
      render();
      shadow.getElementById("factor-search")?.focus();
    }));
    const searchInput = shadow.getElementById("factor-search");
    searchInput?.addEventListener("input", () => {
      state.catalogLimit = 60;
      updateFactorCatalog(searchInput.value);
    });
    const catalogShell = shadow.getElementById("catalog-shell");
    catalogShell?.addEventListener("click", (event) => {
      if (event.target.closest("#catalog-more")) {
        state.catalogLimit += 60;
        updateFactorCatalog(state.factorQuery);
        return;
      }
      const scroll = shadow.getElementById("factor-catalog")?.scrollTop || 0;
      function refreshSelection() {
        state.editingFactor = null;
        savePreferences();
        render();
        shadow.getElementById("factor-catalog").scrollTop = scroll;
        const nextSearch = shadow.getElementById("factor-search");
        nextSearch.focus({preventScroll:true});
        nextSearch.setSelectionRange(nextSearch.value.length, nextSearch.value.length);
      }
      const selectedKey = event.target.closest("[data-selected-factor]")?.dataset.selectedFactor;
      if (selectedKey) {
        invalidateFactorImportUndo();
        state.selected.delete(selectedKey);
        refreshSelection();
        return;
      }
      const key = event.target.closest("[data-add-factor]")?.dataset.addFactor;
      const factor = state.factors.find((item) => catalogFactorKey(item) === key);
      if (!factor) return;
      invalidateFactorImportUndo();
      const targetKey = ranking.factorKey(factor.type, factor.num);
      const previous = state.selected.get(targetKey);
      state.selected.set(targetKey, {
        ...factor,
        tier: previous?.tier ?? 1,
        minStars: previous?.minStars ?? 1,
        minSelfStars: previous?.minSelfStars ?? ranking.DEFAULT_SELF_STARS
      });
      refreshSelection();
    });
    const depth = shadow.getElementById("depth");
    depth.addEventListener("change", () => {
      state.depth = clampDepth(depth.value);
      shadow.getElementById("quality-help").textContent = qualityHelp();
      savePreferences();
    });
    bindMinWins(shadow.getElementById("min-wins"));
    shadow.getElementById("high-quality")?.addEventListener("change", (event) => {
      state.highQuality = event.target.checked;
      depth.disabled = state.highQuality;
      depth.value = String(effectiveDepth());
      shadow.getElementById("quality-help").textContent = qualityHelp();
      savePreferences();
    });
    shadow.getElementById("filter-full")?.addEventListener("change", (event) => {
      state.filterFull = event.target.checked;
      savePreferences();
    });
  }

  async function copyResultId(event) {
    const button = event.target.closest("[data-copy-id]");
    if (!button) return;
    try {
      await navigator.clipboard.writeText(button.dataset.copyId);
    } catch (_) {
      const input = document.createElement("textarea");
      input.value = button.dataset.copyId;
      document.body.appendChild(input);
      input.select();
      document.execCommand("copy");
      input.remove();
    }
    button.innerHTML = `${ICONS.check}已复制`;
  }

  function responseRecords(response, factorPool) {
    const records = Array.isArray(response?.data?.records) ? response.data.records : [];
    if (!factorPool) return records;
    // The bridge sends read-only, five-field factors. Keep each card's order
    // and duplicates, but share identical entries across fresh pages. The
    // lookup lives only for this run, never beyond the page cache's lifetime.
    for (const record of records) {
      const factors = record?.hero_card?.factors;
      if (!Array.isArray(factors)) continue;
      for (let i = 0; i < factors.length; i++) {
        const f = factors[i];
        if (f?.num == null) continue;
        const variants = factorPool.get(f.num);
        if (!variants) {
          factorPool.set(f.num, [f]);
          continue;
        }
        const existing = variants.find(other => other.type === f.type && other.rarity === f.rarity &&
          other.total_rarity === f.total_rarity && other.name === f.name);
        if (existing) factors[i] = existing;
        else if (variants.length < 40) variants.push(f);
      }
    }
    return records;
  }

  function apiError(response) {
    if (response?.code === -101) return new Error("请先在吗哩吗哩页面登录 B 站账号，再开始搜索。");
    return new Error(response?.message || `接口返回错误码 ${String(response?.code)}`);
  }

  async function searchCandidates() {
    if (state.busy || !state.selected.size || shadow.getElementById("min-wins")?.validationMessage) return;
    if (!searchGuard) {
      state.statusKind = "error";
      state.status = "访问保护模块未加载，请重新加载扩展后刷新页面。";
      render();
      return;
    }
    const initialCooldown = cooldownSeconds();
    if (initialCooldown > 0) {
      state.statusKind = "neutral";
      state.status = `为避免接口访问过快，请等待 ${initialCooldown} 秒后再搜索。`;
      render();
      return;
    }
    const preferences = preferenceDocument();
    const signature = JSON.stringify(preferences);
    const winScope = preferences.minWinRaceCount > 0 ? `至少 ${preferences.minWinRaceCount} 胜` : "";
    state.results = [];
    state.resultContext = null;
    state.resultTotal = 0;
    const context = {
      signature, depth: preferences.depth, highQuality: preferences.highQuality, minWinRaceCount: preferences.minWinRaceCount,
      colorOrder: preferences.colorOrder, collapsedIds: new Set()
    };
    const controller = new AbortController();
    state.searchController = controller;
    state.busy = true;
    state.statusKind = "neutral";
    state.status = "正在准备候选查询…";
    refreshSeedTab();
    const candidates = new Map();
    const scores = new Map();
    const factorPool = new Map();
    const scorer = ranking.createSearchScorer(preferences);
    function visibleResults(limit) {
      const previousCards = new Map(state.results.map(item => [item.candidate, item]));
      return ranking.topScores(scores.values(), preferences, limit)
        .map(item => previousCards.get(item.candidate) || scorer.details(item.candidate));
    }
    let eligibleCount = 0;
    let firstEligibleShown = false;
    let lastPaint = 0;
    let scrolled = false;
    function showResults() {
      refreshSeedTab();
      if (scrolled || !state.results.length || signature !== JSON.stringify(preferenceDocument())) return;
      const section = shadow.getElementById("results-section");
      if (!section || elements.body.hidden || !state.open) return;
      scrolled = true;
      // Rects include the responsive CSS scale, while scrollTop uses layout pixels.
      const scale = Number(host.dataset.windowScale) || 1;
      const top = elements.body.scrollTop + (section.getBoundingClientRect().top - elements.body.getBoundingClientRect().top) / scale;
      elements.body.scrollTo({
        top: Math.max(0, top - 14),
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth"
      });
    }
    function eligible(item) {
      return item?.requiredRequestedCount > 0 && item.requiredSatisfiedCount === item.requiredRequestedCount;
    }
    function preview(batch, step, cached) {
      for (const candidate of batch.records) {
        const id = String(candidate?.role_id ?? "");
        if (!id || candidates.get(id) !== candidate) continue;
        if (eligible(scores.get(id))) eligibleCount--;
        const item = scorer.summary(candidate);
        if (item.matchedCount) scores.set(id, item);
        else scores.delete(id);
        if (eligible(item)) eligibleCount++;
      }
      // Cached pages replay in a single burst, so paint them together.
      if (cached || !scores.size || !state.open || elements.body.hidden) return;
      const now = Date.now();
      if (lastPaint && now - lastPaint < 1800 && (!eligibleCount || firstEligibleShown)) return;
      const next = visibleResults(CARD_BATCH_SIZE);
      lastPaint = now;
      if (next.length === state.results.length && next.every((item, i) => item.candidate === state.results[i].candidate)) return;
      state.results = next;
      state.resultTotal = scores.size;
      state.resultContext = { ...context, live: true };
      firstEligibleShown ||= eligibleCount > 0;
      showResults();
    }
    let cacheHits = 0;
    let partial = false;
    let stopped = false;
    let expired = false;
    let discovery;
    try {
      searchGuard.beginBatch();
      discovery = await ranking.discoverCandidates(preferences, candidates, async (plan, page, step, budget) => {
        controller.signal.throwIfAborted();
        const payload = {
          filters: plan.filters,
          cardIds: preferences.cardIds,
          pageNum: page,
          pageSize: ranking.SEARCH_PAGE_SIZE,
          filterFollowReachLimit: preferences.filterFull
        };
        if (preferences.minWinRaceCount > 0) payload.minWinRaceCount = preferences.minWinRaceCount;
        const { value, cached, fetchedAt } = await searchGuard.request(payload, () => {
          const hits = scores.size ? ` · 命中 ${scores.size} 位` : "";
          const required = scores.values().next().value?.requiredRequestedCount ? ` · 必需全达标 ${eligibleCount} 位` : "";
          state.status = `正在搜索“${plan.label}” · 第 ${step} 页（最多 ${budget} 页）${winScope ? " · " + winScope : ""}${hits}${required}`;
          updateActionBar();
          return bridgeRequest("SEARCH_PAGE", payload, controller.signal);
        }, controller.signal);
        if (value?.code !== 0) {
          if (value?.code === -101) {
            expired = true;
            candidates.clear();
            scores.clear();
            searchGuard.clearCache();
          }
          throw apiError(value);
        }
        if (cached) cacheHits++;
        return { records: responseRecords(value, cached ? null : factorPool), hasNext: Boolean(value.data?.has_next_page), cached, fetchedAt };
      }, preview, scorer);
    } catch (error) {
      stopped = controller.signal.aborted && !error?.riskControl && !expired;
      partial = !stopped;
      if (partial) {
        state.statusKind = "error";
        state.status = error?.riskControl
          ? "接口提示访问过于频繁，本页搜索已暂停 60 秒，请稍后再试。"
          : error instanceof Error ? error.message : String(error);
      }
    } finally {
      searchGuard.endBatch();
    }

    try {
      state.resultTotal = scores.size;
      state.results = visibleResults(RESULT_LIMIT);
      state.resultContext = { ...context, partial, stopped };
      if (stopped) {
        state.status = `已停止搜索，保留 ${state.resultTotal} 位候选。`;
      } else if (!partial) {
        state.statusKind = scores.size ? "success" : "neutral";
        const summary = [`命中 ${scores.size} 位候选`, `${preferences.highQuality ? "高质量" : "普通"} · 每组 ${preferences.depth} 页`];
        if (winScope) summary.push(winScope);
        if (state.results[0]?.requiredRequestedCount) {
          summary.push(`必需全部达标 ${eligibleCount} 位`);
        }
        if (discovery.focusAdded > 0) summary.push(`补查新增 ${discovery.focusAdded} 位满足关键条件的候选`);
        if (discovery.focusAdded === 0) {
          summary.push(discovery.restored ? "补查未新增达标候选，已继续单因子翻页" : "补查未新增达标候选");
        }
        if (discovery.extraPages) summary.push(`高质量搜索加查 ${discovery.extraPages} 页，新增 ${discovery.qualityAdded} 位候选`);
        if (cacheHits) summary.push(`复用 ${cacheHits} 页缓存后重新评分`);
        state.status = scores.size ? summary.join(" · ")
          : winScope ? `未找到${winScope}且命中所选因子的候选，可降低最低胜场或调整因子。`
          : "本次候选中没有命中所选因子，请调整条件或增加搜索页数。";
      }
      showResults();
    } finally {
      if (preferences.desiredFactors.length >= MANY_FACTOR_COOLDOWN_THRESHOLD) {
        searchGuard.finishSearch();
      }
      state.busy = false;
      state.searchController = null;
      updateActionBar();
    }
  }

  function clampNumber(value, minimum, maximum) {
    return Math.min(maximum, Math.max(minimum, value));
  }

  function updateResponsivePanelLayout() {
    const availableWidth = Math.max(1, Number(window.screen?.availWidth) || window.outerWidth || window.innerWidth);
    const outerWidth = Math.max(1, Number(window.outerWidth) || window.innerWidth);
    const viewportWidth = Math.max(1, Number(window.visualViewport?.width) || window.innerWidth);
    const viewportHeight = Math.max(1, Number(window.visualViewport?.height) || window.innerHeight);
    const screenRatio = clampNumber(outerWidth / availableWidth, 0.5, 1);
    const progress = (screenRatio - 0.5) / 0.5;
    const visualWidth = Math.min(viewportWidth * 0.68, 960, 380 + 580 * progress ** 1.35);
    const scale = 0.92 + 0.16 * progress ** 1.5;
    host.style.setProperty("--panel-scale", scale.toFixed(4));
    host.style.setProperty("--panel-layout-width", `${(visualWidth / scale).toFixed(2)}px`);
    host.style.setProperty("--panel-layout-height", `${(viewportHeight / scale).toFixed(2)}px`);
    host.dataset.windowScale = scale.toFixed(4);
  }

  let responsiveLayoutFrame = null;
  function scheduleResponsivePanelLayout() {
    if (responsiveLayoutFrame !== null) cancelAnimationFrame(responsiveLayoutFrame);
    responsiveLayoutFrame = requestAnimationFrame(() => {
      responsiveLayoutFrame = null;
      updateResponsivePanelLayout();
    });
  }

  updateResponsivePanelLayout();
  window.addEventListener("resize", scheduleResponsivePanelLayout, { passive: true });
  window.visualViewport?.addEventListener("resize", scheduleResponsivePanelLayout, { passive: true });

  async function initialize() {
    try {
      const [factorResponse, roleResponse] = await Promise.all([
        bridgeRequest("GET_FACTORS"),
        bridgeRequest("GET_HERO_CARDS"),
        loadPreferences()
      ]);
      if (factorResponse?.code !== 0) throw apiError(factorResponse);
      if (roleResponse?.code !== 0) throw apiError(roleResponse);
      const liveFactors = ranking.flattenFactorResponse(factorResponse.data);
      if (!goldSkillMap?.extendFactorCatalog) throw new Error("金技能映射模块未加载，请重新加载扩展后刷新页面。");
      state.factors = goldSkillMap.extendFactorCatalog(liveFactors);
      state.factorCatalogNames = new Map(liveFactors.map((factor) => [
        ranking.factorKey(factor.type, factor.num),
        factor.name
      ]));
      state.roles = ranking.flattenHeroCardResponse(roleResponse.data);
      if (!state.factors.length) throw new Error("因子目录为空，请刷新页面重试。");
      if (!state.roles.length) throw new Error("角色目录为空，请刷新页面重试。");
      const traditionalAliases = traditionalNameMap?.buildAliases?.(state.factors) || [];
      state.factorSearchAliases = new Map();
      for (const item of traditionalAliases) {
        const aliases = state.factorSearchAliases.get(item.target) || [];
        aliases.push(normalizeCatalogSearch(item.alias));
        state.factorSearchAliases.set(item.target, aliases);
      }
      const liveRoleIds = new Set(state.roles.map((role) => String(role.card_id)));
      state.selectedRoleIds = new Set(
        [...state.selectedRoleIds].filter((cardId) => liveRoleIds.has(cardId))
      );
      // Rehydrate persisted records against the current live catalog.
      for (const [key, selected] of state.selected.entries()) {
        const current = state.factors.find((factor) =>
          ranking.factorKey(factor.type, factor.num) === key
          && Boolean(factor.virtualGold) === Boolean(selected.virtualGold)
          && (!selected.virtualGold || factor.goldSkillName === selected.goldSkillName)
        ) || liveFactors.find((factor) => ranking.factorKey(factor.type, factor.num) === key);
        if (current) state.selected.set(key, {
          ...current,
          tier: selected.tier,
          minStars: ranking.clampFactorStars(selected.minStars),
          minSelfStars: ranking.clampSelfStars(selected.minSelfStars)
        });
        else state.selected.delete(key);
      }
      state.loadingFactors = false;
      state.loadingRoles = false;
      const goldCount = state.factors.filter((factor) => factor.virtualGold).length;
      state.catalogStatus = `${state.roles.length} 个角色　·　${liveFactors.length} 个因子　·　${goldCount} 个金技能`;
      state.status = state.catalogStatus;
      savePreferences();
    } catch (error) {
      state.loadingFactors = false;
      state.loadingRoles = false;
      state.statusKind = "error";
      state.status = error instanceof Error ? error.message : String(error);
    }
    render();
  }
})();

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
    grip: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01"/></svg>',
    up: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 15 6-6 6 6"/></svg>',
    down: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>',
    search: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/></svg>',
    copy: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="11" height="11" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>',
    scan: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 4H6a2 2 0 0 0-2 2v2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M8 9h8M8 13h8M8 17h5"/></svg>'
  };

  const ROLE_PAGE_SIZE = 6;
  const RESULT_LIMIT = 80;
  const CLOSED_PANEL_RETENTION_MS = 5 * 60_000;

  const state = {
    open: false,
    loadingFactors: true,
    loadingRoles: true,
    busy: false,
    roleQuery: "",
    roleRarity: "all",
    rolePage: 1,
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
    smartRecognitionEnabled: false,
    quickFactorText: "",
    recognition: null,
    recognitionBatches: [],
    recognitionNotice: null,
    importUndo: null,
    depth: 2,
    filterFull: true,
    forceRefresh: false,
    status: "正在读取简中因子目录…",
    statusKind: "neutral",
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

  function bridgeRequest(action, payload = {}) {
    const requestId = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(requestId);
        reject(new Error("请求超时；请刷新吗哩吗哩页面后重试"));
      }, 30000);
      pending.set(requestId, { resolve, reject, timer });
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
    return Math.min(5, Math.max(2, Number(value) || 2));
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
      depth: state.depth,
      filterFull: state.filterFull
    };
  }

  function persistentPreferenceDocument() {
    return {
      colorOrder: [...state.colorOrder],
      depth: state.depth,
      filterFull: state.filterFull
    };
  }

  function sessionPreferenceDocument() {
    return {
      cardIds: [...state.selectedRoleIds],
      desiredFactors: [...state.selected.values()].map((item) => ({ ...item }))
    };
  }

  function savePreferences() {
    void chrome.storage.local
      .set({ [STORAGE_KEY]: persistentPreferenceDocument() })
      .catch(() => {});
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
    state.selectedRoleIds = new Set(
      (Array.isArray(session.cardIds) ? session.cardIds : [])
        .filter((cardId) => cardId !== null && cardId !== undefined)
        .map(String)
    );
    state.depth = clampDepth(stored.depth);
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
      .priority-list { display:grid; gap:8px; margin:0; padding:0; list-style:none; }
      .priority-item { position:relative; min-height:58px; display:grid; grid-template-columns:36px minmax(0,1fr) 44px 44px; align-items:center; gap:6px; border:1px solid var(--line); border-left:5px solid var(--factor-color); border-radius:14px; padding:6px 6px 6px 8px; background:var(--factor-soft); user-select:none; }
      .priority-item.dragging { opacity:.55; }
      .priority-item.drop-before::before,.priority-item.drop-after::after { content:""; position:absolute; z-index:2; left:4px; right:4px; height:4px; border-radius:99px; background:var(--brand); box-shadow:0 0 0 3px #fff; pointer-events:none; }
      .priority-item.drop-before::before { top:-7px; }
      .priority-item.drop-after::after { bottom:-7px; }
      .rank-number { width:32px; height:32px; display:grid; place-items:center; border-radius:10px; color:#fff; background:var(--factor-color); font-weight:800; font-variant-numeric:tabular-nums; }
      .factor-title { font-weight:750; }
      .factor-description { overflow:hidden; color:var(--muted); font-size:12px; white-space:nowrap; text-overflow:ellipsis; }
      .grip { display:inline-flex; align-items:center; gap:7px; }
      .grip svg { color:var(--muted); }
      .role-tools { display:grid; gap:8px; }
      .role-tabs { display:grid; grid-template-columns:repeat(4,1fr); gap:6px; }
      .role-tab { min-height:44px; border:1px solid var(--line); border-radius:11px; color:var(--muted); background:#fff; font-size:12px; font-weight:700; }
      .role-tab.active { color:var(--brand-dark); border-color:var(--brand); background:#e9f7ef; }
      .role-catalog-shell { margin-top:8px; overflow:hidden; border:1px solid var(--line); border-radius:14px; background:#fff; }
      .role-catalog { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:6px; padding:6px; }
      .role-option { min-height:60px; display:grid; grid-template-columns:44px minmax(0,1fr); align-items:center; gap:8px; border:1px solid transparent; border-radius:11px; padding:6px; color:var(--ink); background:#fff; text-align:left; }
      .role-option:hover { border-color:var(--brand); background:#f0faf4; }
      .role-option.selected { color:var(--brand-dark); border-color:var(--brand); background:#e9f7ef; box-shadow:inset 0 0 0 1px var(--brand); }
      .role-image { width:44px; height:44px; object-fit:cover; border:1px solid var(--line); border-radius:10px; background:#eef2ed; }
      .role-image-fallback { display:grid; place-items:center; color:var(--muted); font-weight:800; }
      .role-option-name { overflow:hidden; font-size:12px; font-weight:750; line-height:1.35; display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; }
      .role-rarity { margin-top:3px; color:#9a6700; font-size:10px; font-weight:800; letter-spacing:.04em; }
      .catalog-pagination { min-height:52px; display:grid; grid-template-columns:minmax(88px,1fr) auto minmax(88px,1fr); align-items:center; gap:8px; padding:6px; border-top:1px solid var(--line); background:#fafcfb; }
      .catalog-page-button { min-height:44px; border:1px solid var(--line); border-radius:10px; color:var(--brand-dark); background:#fff; font-size:12px; font-weight:750; }
      .catalog-page-button:hover:not(:disabled) { border-color:var(--brand); background:#e9f7ef; }
      .catalog-page-button:disabled { cursor:not-allowed; color:#98a29c; background:#f1f4f2; }
      .catalog-page-status { min-width:64px; color:var(--muted); font-size:11px; font-weight:750; text-align:center; font-variant-numeric:tabular-nums; white-space:nowrap; }
      .selected-role-summary { min-height:36px; display:flex; align-items:center; justify-content:space-between; gap:8px; margin-top:8px; border-radius:11px; padding:6px 9px; color:var(--muted); background:var(--surface-2); font-size:11px; }
      .clear-roles { min-height:44px; flex:0 0 auto; border:0; border-radius:10px; padding:0 12px; color:var(--brand-dark); background:#e9f7ef; font-size:12px; font-weight:750; }
      .section-head-actions { display:flex; flex:0 0 auto; flex-wrap:wrap; align-items:center; justify-content:flex-end; gap:7px; }
      .reset-factors { min-height:44px; border:1px solid #e7b9b4; border-radius:10px; padding:0 11px; color:var(--danger); background:#fff7f6; font-size:12px; font-weight:800; }
      .reset-factors:hover { border-color:var(--danger); background:#fff0ee; }
      .selection-method { margin-bottom:12px; border:1px solid var(--line); border-radius:14px; padding:8px 10px; background:#fafcfb; }
      .smart-recognition-option { min-height:44px; display:flex; align-items:center; gap:9px; color:var(--ink); font-size:13px; font-weight:800; cursor:pointer; }
      .smart-recognition-option input { width:20px; height:20px; flex:0 0 auto; accent-color:var(--brand); }
      .selection-method:focus-within { border-color:var(--brand); box-shadow:0 0 0 3px #12834d1a; }
      .selection-method-note { margin:0 0 3px 29px; color:var(--muted); font-size:11px; line-height:1.45; }
      .smart-recognition-panel { margin-bottom:12px; }
      .smart-recognition-panel .quick-recognizer { margin-bottom:0; }
      .quick-recognizer { margin-bottom:12px; border:1px solid #cfe3d6; border-radius:14px; padding:12px; background:#f6fbf8; }
      .recognizer-head { display:flex; align-items:flex-start; justify-content:space-between; gap:12px; }
      .recognizer-label { display:block; color:var(--ink); font-size:13px; font-weight:800; }
      .recognizer-helper { margin:3px 0 0; color:var(--muted); font-size:11px; line-height:1.5; }
      .recognizer-kicker { flex:0 0 auto; border-radius:999px; padding:3px 7px; color:var(--brand-dark); background:#e4f4ea; font-size:10px; font-weight:750; }
      .recognizer-textarea { width:100%; min-height:92px; margin-top:9px; resize:vertical; border:1px solid var(--line); border-radius:11px; padding:10px 11px; color:var(--ink); background:#fff; font-size:13px; line-height:1.55; }
      .recognizer-textarea::placeholder { color:#89958e; }
      .recognizer-actions { display:flex; align-items:center; justify-content:space-between; gap:8px; margin-top:8px; }
      .recognizer-hint { color:var(--muted); font-size:10px; line-height:1.4; }
      .recognizer-button,.recognition-apply,.recognition-cancel,.undo-import { min-height:44px; border-radius:11px; padding:0 13px; font-size:12px; font-weight:800; }
      .recognizer-button { flex:0 0 auto; display:inline-flex; align-items:center; gap:7px; border:1px solid var(--brand); color:var(--brand-dark); background:#fff; }
      .recognizer-button:hover { background:#e9f7ef; }
      .recognizer-button:disabled { cursor:not-allowed; opacity:.48; }
      .recognizer-button svg { width:18px; height:18px; }
      .recognition-feedback { display:grid; gap:8px; margin-top:10px; }
      .recognition-draft { display:grid; gap:8px; margin-top:10px; border:1px solid #b9ddc8; border-radius:12px; padding:9px; background:#f7fcf9; }
      .recognition-details { color:var(--ink); font-size:11px; }
      .recognition-details summary { min-height:36px; display:flex; align-items:center; cursor:pointer; color:var(--brand-dark); font-weight:800; }
      .recognition-details[open] summary { margin-bottom:6px; }
      .recognition-summary { display:flex; align-items:center; justify-content:space-between; gap:8px; border-radius:10px; padding:8px 9px; color:var(--brand-dark); background:#e9f7ef; font-size:11px; font-weight:750; }
      .recognition-tier-note { border-radius:10px; padding:8px 9px; color:#31523f; background:#edf7f1; font-size:11px; line-height:1.5; }
      .recognition-list { display:grid; gap:5px; }
      .recognition-preview-list { max-height:min(288px,42dvh); overflow:auto; border:1px solid var(--line); border-radius:11px; padding:5px; background:#fff; overscroll-behavior:contain; }
      .recognition-item { min-height:52px; display:grid; grid-template-columns:minmax(0,1fr) auto; align-items:center; gap:10px; border:1px solid var(--line); border-left:4px solid var(--factor-color); border-radius:10px; padding:7px 9px; background:var(--factor-soft); }
      .recognition-name { overflow:hidden; font-size:13px; font-weight:800; line-height:1.35; white-space:nowrap; text-overflow:ellipsis; }
      .recognition-kind { margin-top:3px; color:var(--muted); font-size:11px; line-height:1.35; }
      .recognition-stars { display:flex; flex-wrap:wrap; justify-content:flex-end; gap:4px; color:var(--ink); font-size:11px; font-weight:800; text-align:right; }
      .recognition-stars span { border-radius:999px; padding:3px 6px; background:#ffffffb8; white-space:nowrap; }
      .recognition-issue-summary { border-radius:10px; padding:8px 9px; color:#6f4f00; background:#fff6d8; font-size:11px; line-height:1.45; }
      .recognition-issue-summary.error { color:var(--danger); background:#fff0ee; }
      .recognition-issue-summary b { display:block; margin-bottom:3px; }
      .recognition-issue-summary p { margin:2px 0 0; overflow-wrap:anywhere; }
      .recognition-issue { border-radius:10px; padding:8px 9px; color:#6f4f00; background:#fff6d8; font-size:11px; line-height:1.5; }
      .recognition-issue.error { color:var(--danger); background:#fff0ee; }
      .recognition-issue b { display:block; margin-bottom:2px; }
      .recognition-preview-actions { display:flex; justify-content:flex-end; gap:7px; }
      .recognition-apply { border:0; color:#fff; background:var(--brand); }
      .recognition-apply:disabled { cursor:not-allowed; opacity:.48; }
      .recognition-cancel { border:1px solid var(--line); color:var(--muted); background:#fff; }
      .recognition-notice { min-height:44px; display:flex; align-items:center; justify-content:space-between; gap:8px; margin-top:9px; border-radius:10px; padding:7px 9px; color:var(--brand-dark); background:#e9f7ef; font-size:11px; line-height:1.45; }
      .recognition-notice.error { color:var(--danger); background:#fff0ee; }
      .undo-import { flex:0 0 auto; border:1px solid currentColor; color:inherit; background:#fff; }
      .factor-tabs { display:grid; grid-template-columns:repeat(4,1fr); gap:6px; margin-bottom:12px; }
      .factor-tab { min-height:44px; padding:6px; border:1px solid var(--line); border-radius:12px; color:var(--muted); background:#fff; font-weight:650; }
      .factor-tab.active { color:var(--factor-color); border-color:var(--factor-color); background:var(--factor-soft); }
      .search-field { position:relative; }
      .search-field svg { position:absolute; left:13px; top:12px; color:var(--muted); }
      .search-input { width:100%; min-height:46px; border:1px solid var(--line); border-radius:13px; padding:10px 12px 10px 42px; color:var(--ink); background:#fff; }
      .subtype-tabs { display:flex; flex-wrap:wrap; gap:6px; margin:8px 0; }
      .subtype-tab { min-height:44px; border:1px solid var(--line); border-radius:999px; padding:0 13px; color:var(--muted); background:#fff; font-size:12px; font-weight:700; }
      .subtype-tab:hover,.subtype-tab.active { color:var(--factor-color); border-color:var(--factor-color); background:var(--factor-soft); }
      .catalog-shell { margin:8px 0 14px; overflow:hidden; border:1px solid var(--line); border-radius:14px; background:#fff; }
      .catalog-head { min-height:40px; display:flex; align-items:center; justify-content:space-between; gap:8px; padding:7px 10px; border-bottom:1px solid var(--line); color:var(--muted); font-size:11px; }
      .factor-catalog { max-height:clamp(220px,34dvh,400px); overflow:auto; display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:5px; padding:6px; overscroll-behavior:contain; }
      .factor-option { min-height:52px; display:flex; align-items:flex-start; justify-content:space-between; gap:7px; border:1px solid transparent; border-radius:10px; padding:8px 10px; color:var(--ink); background:#fff; text-align:left; }
      .factor-option:hover { border-color:var(--factor-color); background:var(--factor-soft); }
      .factor-option.selected { color:var(--factor-color); border-color:var(--factor-color); background:var(--factor-soft); }
      .factor-option.gold-skill { border-color:#d7a72f; background:linear-gradient(135deg,#fffdf3,#fff5c8); }
      .factor-option.gold-skill:hover,.factor-option.gold-skill.selected { border-color:#b98200; background:linear-gradient(135deg,#fff8d8,#ffe99a); }
      .factor-option-name { min-width:0; overflow:visible; font-size:12px; font-weight:650; line-height:1.4; white-space:normal; overflow-wrap:anywhere; text-overflow:clip; }
      .factor-option-state { flex:0 0 auto; color:var(--factor-color); font-size:10px; font-weight:800; }
      .factor-option.gold-skill { grid-template-columns:minmax(0,1fr) auto; grid-template-areas:"name badge" "mapping mapping"; align-items:center; }
      .gold-skill .factor-option-name { grid-area:name; overflow:visible; white-space:normal; line-height:1.35; text-overflow:clip; }
      .gold-skill .factor-option-state { grid-area:badge; align-self:start; }
      .factor-option-mapping { grid-area:mapping; min-width:0; margin-top:2px; overflow:hidden; color:#806000; font-size:10px; font-weight:650; line-height:1.35; white-space:normal; overflow-wrap:anywhere; }
      .catalog-more { min-height:44px; width:100%; border:0; border-top:1px solid var(--line); color:var(--factor-color); background:var(--factor-soft); font-size:12px; font-weight:750; }
      .badge { flex:0 0 auto; border-radius:999px; padding:3px 8px; color:var(--factor-color); background:var(--factor-soft); font-size:11px; font-weight:700; }
      .selected-empty { padding:18px 10px; color:var(--muted); text-align:center; font-size:13px; }
      .tier-block { margin-top:10px; overflow:hidden; border:1px dashed color-mix(in srgb,var(--factor-color) 48%,var(--line)); border-radius:14px; background:color-mix(in srgb,var(--factor-soft) 48%,white); transition:border-color 160ms ease-out,background 160ms ease-out,box-shadow 160ms ease-out; }
      .tier-block.factor-drop-active { border-style:solid; border-color:var(--factor-color); background:var(--factor-soft); box-shadow:inset 0 0 0 2px color-mix(in srgb,var(--factor-color) 24%,transparent); }
      .tier-block.required-tier { border-style:solid; border-width:2px; }
      .tier-block.required-tier .tier-label { background:color-mix(in srgb,var(--factor-soft) 72%,white); }
      .tier-block.required-tier .tier-label b { font-size:14px; }
      .tier-label { min-height:40px; display:flex; align-items:center; gap:8px; padding:7px 10px; border-bottom:1px solid color-mix(in srgb,var(--factor-color) 18%,var(--line)); color:var(--muted); font-size:12px; font-weight:700; }
      .tier-label b { color:var(--factor-color); font-size:13px; }
      .tier-help { margin-left:auto; font-size:10px; font-weight:600; }
      .tier-dot { width:8px; height:8px; border-radius:50%; background:var(--factor-color); opacity:var(--tier-opacity); }
      .selected-list { min-height:68px; display:grid; align-content:start; gap:6px; padding:6px; }
      .tier-empty { min-height:54px; display:grid; place-items:center; color:var(--muted); font-size:11px; text-align:center; }
      .selected-card { display:grid; grid-template-columns:32px minmax(60px,1fr) 56px 56px 52px; grid-template-areas:"actions identity total self tier"; align-items:center; gap:7px; min-height:72px; padding:6px 7px; border:1px solid var(--line); border-left:4px solid var(--factor-color); border-radius:11px; background:#fff; cursor:grab; }
      .selected-card:active { cursor:grabbing; }
      .selected-card.dragging { opacity:.5; }
      .factor-card-actions { grid-area:actions; display:grid; justify-items:center; gap:2px; }
      .factor-drag-handle { width:28px; height:30px; display:grid; place-items:center; color:var(--muted); }
      .selected-remove { width:30px; height:30px; display:grid; place-items:center; border:1px solid #f2c9c9; border-radius:8px; color:var(--danger); background:#fff7f7; cursor:pointer; }
      .selected-remove:hover { border-color:var(--danger); background:#ffeded; }
      .selected-remove svg { width:15px; height:15px; }
      .selected-identity { grid-area:identity; min-width:0; }
      .selected-name { overflow:hidden; font-size:12px; font-weight:700; white-space:nowrap; text-overflow:ellipsis; }
      .selected-subtype { margin-top:2px; color:var(--muted); font-size:10px; }
      .compact-factor-field { min-width:0; display:grid; gap:2px; color:var(--muted); font-size:10px; font-weight:700; text-align:center; }
      .total-star-field { grid-area:total; }
      .self-star-field { grid-area:self; }
      .star-select { min-height:44px; width:100%; border:1px solid var(--line); border-radius:8px; padding:0 4px; color:var(--ink); background:#fff; font-size:11px; font-weight:750; }
      .tier-field { grid-area:tier; display:grid; gap:3px; color:var(--muted); font-size:10px; font-weight:700; }
      .tier-select { min-height:44px; width:100%; border:1px solid var(--line); border-radius:8px; padding:0 4px; color:var(--factor-color); background:#fff; font-size:11px; font-weight:800; }
      .factor-option,.role-option,.tier-select,.star-select { touch-action:manipulation; }
      .settings { display:grid; grid-template-columns:1fr 1fr; gap:10px; }
      .field-label { display:block; color:var(--muted); font-size:12px; font-weight:650; }
      .select { width:100%; min-height:44px; margin-top:5px; border:1px solid var(--line); border-radius:11px; padding:0 10px; color:var(--ink); background:#fff; }
      .toggle { min-height:44px; display:flex; align-items:center; gap:9px; margin-top:5px; }
      .toggle input { width:20px; height:20px; accent-color:var(--brand); }
      .action-bar { position:absolute; z-index:2; left:0; right:0; bottom:0; display:grid; gap:8px; padding:12px 14px max(12px,env(safe-area-inset-bottom)); border-top:1px solid var(--line); background:#fffffff2; backdrop-filter:blur(12px); }
      .primary { min-height:50px; border:0; border-radius:14px; color:#fff; background:linear-gradient(135deg,var(--brand),var(--brand-dark)); font-weight:800; box-shadow:0 7px 16px #0c74452b; }
      .primary:disabled { cursor:not-allowed; opacity:.5; box-shadow:none; }
      .status { min-height:20px; color:var(--muted); font-size:12px; text-align:center; }
      .status.error { color:var(--danger); }
      .status.success { color:var(--brand-dark); }
      .results-head { display:flex; align-items:flex-end; justify-content:space-between; gap:12px; margin-bottom:10px; }
      .result-count { color:var(--muted); font-size:12px; }
      .result-list { display:grid; gap:10px; }
      .result-card { overflow:hidden; border:1px solid var(--line); border-radius:16px; background:#fff; }
      .result-top { display:grid; grid-template-columns:127px minmax(0,1fr) auto; align-items:center; gap:10px; padding:12px; }
      .hero-family { width:127px; height:88px; display:grid; grid-template-columns:80px 42px; align-items:center; gap:5px; }
      .hero-image { width:80px; height:80px; object-fit:cover; border:1px solid var(--line); border-radius:18px; background:#eef2ed; }
      .parent-images { height:88px; display:grid; grid-template-rows:repeat(2,42px); gap:4px; }
      .parent-image { width:42px; height:42px; object-fit:cover; border:1px solid var(--line); border-radius:11px; background:#eef2ed; }
      .result-name { overflow:hidden; font-weight:800; white-space:nowrap; text-overflow:ellipsis; }
      .result-meta { margin-top:4px; color:var(--muted); font-size:12px; font-variant-numeric:tabular-nums; }
      .score { min-width:66px; text-align:right; }
      .score-value { color:var(--brand-dark); font-size:24px; font-weight:850; font-variant-numeric:tabular-nums; line-height:1; }
      .score-label { margin-top:3px; color:var(--muted); font-size:10px; }
      .score-track { height:6px; margin:0 12px; overflow:hidden; border-radius:99px; background:#e9eee9; }
      .score-fill { height:100%; border-radius:inherit; background:linear-gradient(90deg,#51b87a,#0c7445); }
      .breakdown { display:grid; grid-template-columns:repeat(4,1fr); gap:5px; padding:10px 12px 6px; }
      .breakdown-item { min-width:0; border-radius:9px; padding:6px 5px; background:var(--factor-soft); color:var(--factor-color); text-align:center; }
      .breakdown-item b { display:block; font-size:13px; font-variant-numeric:tabular-nums; }
      .breakdown-item span { font-size:10px; }
      .match-list { display:grid; gap:8px; padding:4px 12px 10px; }
      .result-factor-group { display:grid; gap:5px; }
      .result-factor-label { display:flex; align-items:center; gap:6px; color:var(--muted); font-size:10px; }
      .result-factor-label b { color:var(--ink); font-size:11px; }
      .factor-chip-list { display:flex; flex-wrap:wrap; gap:5px; }
      .match-chip { border-radius:999px; padding:4px 8px; color:var(--factor-color); background:var(--factor-soft); font-size:11px; font-weight:650; }
      .match-chip.selected-factor { box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--factor-color) 42%,transparent); font-weight:750; }
      .match-chip.other-factor { color:color-mix(in srgb,var(--factor-color) 78%,#526158); background:color-mix(in srgb,var(--factor-soft) 72%,#f3f5f3); }
      .match-chip.shortfall { border:1px dashed var(--factor-color); background:#fff; }
      .result-actions { display:flex; align-items:center; justify-content:space-between; gap:8px; padding:8px 10px 10px; border-top:1px solid #edf0ed; }
      .copy-button { min-height:44px; flex:0 0 auto; display:inline-flex; align-items:center; gap:7px; border:1px solid var(--line); border-radius:11px; padding:0 12px; color:var(--brand-dark); background:#fff; font-weight:700; white-space:nowrap; }
      .scope-note { min-width:0; color:var(--muted); font-size:11px; }
      .loading-line { height:3px; overflow:hidden; border-radius:99px; background:#dfe8e1; }
      .loading-line::after { content:""; display:block; width:38%; height:100%; background:var(--brand); animation:loading 1s ease-in-out infinite alternate; }
      @keyframes loading { from { transform:translateX(-20%); } to { transform:translateX(190%); } }
      h1 { font-size:var(--fs-title); } h2 { font-size:var(--fs-lg); }
      .score-value { font-size:var(--fs-score); }
      .brand-credit,.role-rarity,.recognizer-kicker,.recognizer-hint,.recognition-kind,.factor-option-state,.factor-option-mapping,.tier-help,.selected-subtype,.compact-factor-field,.tier-field,.score-label,.breakdown-item span,.result-factor-label { font-size:var(--fs-xs); }
      .catalog-page-status,.selected-role-summary,.selection-method-note,.recognizer-helper,.recognition-details,.recognition-summary,.recognition-tier-note,.recognition-stars,.recognition-issue-summary,.recognition-issue,.recognition-notice,.catalog-head,.tier-empty,.star-select,.tier-select,.result-factor-label b,.match-chip,.scope-note { font-size:var(--fs-sm); }
      .subtitle,.helper,.factor-description,.role-tab,.role-option-name,.catalog-page-button,.clear-roles,.reset-factors,.recognizer-button,.recognition-apply,.recognition-cancel,.undo-import,.subtype-tab,.factor-option-name,.tier-label,.selected-name,.field-label,.status,.result-count,.result-meta { font-size:var(--fs-md); }
      .smart-recognition-option,.recognizer-label,.recognition-name,.selected-empty,.tier-label b,.breakdown-item b { font-size:clamp(13px,calc(12px + .16vw),15px); }
      @container optimizer-panel (min-width:560px) { .factor-catalog { grid-template-columns:repeat(3,minmax(0,1fr)); } .panel-body { padding-inline:18px; } }
      @container optimizer-panel (min-width:680px) { .panel-body { padding-inline:20px; } .section { padding:18px; } .selected-card { min-height:70px; } }
      @container optimizer-panel (max-width:459px) { .panel-header { padding-inline:12px; } .brand-mark { width:38px; height:38px; } .title-wrap { gap:9px; } .section { border-radius:16px; } .panel-body { padding-inline:10px; } .settings { grid-template-columns:1fr; } .factor-catalog { grid-template-columns:1fr; } .role-option { grid-template-columns:40px minmax(0,1fr); } .role-image { width:40px; height:40px; } .recognizer-head { display:block; } .recognizer-kicker { display:inline-block; margin-top:6px; } .recognizer-textarea { font-size:16px; } .recognizer-actions { align-items:stretch; flex-direction:column; } .recognizer-button { justify-content:center; } .recognition-item { align-items:start; grid-template-columns:1fr; } .recognition-stars { justify-content:flex-start; text-align:left; } .recognition-preview-actions { display:grid; grid-template-columns:1fr 1fr; } }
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
.panel-header .icon-button{background:#ffffffc9;color:#4e5c81;border:1px solid #dce3f6;width:36px;height:36px;border-radius:50%}
.panel-header .icon-button:hover{background:#fff;color:var(--brand)}
.tool-tabs{display:flex;flex:0 0 auto;gap:8px;padding:7px 14px 11px;background:#fff;border-bottom:1px solid #dde3f4;box-shadow:0 2px 7px #27377008}
.tool-tabs button,.catalog-page-button{display:flex;justify-content:center;align-items:center;gap:8px}
.tool-tabs button{flex:1;min-height:42px;border:0;border-radius:11px;background:#f0f3fb;color:#516184;font-size:15px;font-weight:750}
.tool-tabs button:hover{background:#e5ecff;color:var(--brand-dark)}
.tool-tabs button[aria-selected=true],.primary{color:#fff;background:linear-gradient(115deg,transparent 78%,#fff1 78% 81%,transparent 81% 83%,#fff1 83% 88%,transparent 88%),linear-gradient(110deg,#3061e8,#5343d8);box-shadow:0 3px 8px #3547d02b}
.panel-body{flex:1;padding:14px 14px 18px;counter-reset:stage;scrollbar-width:thin;scrollbar-color:#c3cee5 transparent}
.section{padding:14px;border-radius:16px;box-shadow:0 3px 11px #4b48850b}
.section-head{align-items:center;gap:8px;margin-bottom:10px;counter-increment:stage}
.section-head h2{display:flex;align-items:center;gap:9px;white-space:nowrap;font-size:16px}
.section-head h2:before{content:counter(stage,decimal-leading-zero);display:grid;place-items:center;height:22px;min-width:30px;transform:skewX(-9deg);border-radius:5px;background:#e8eeff;color:#354fcb;font:900 14px/1 system-ui,sans-serif;font-variant-numeric:tabular-nums}
.selected-role-summary,.sort-note{color:var(--muted);font-size:12px}
.selected-role-summary{min-width:0;min-height:26px;margin:0;padding:0;background:none;gap:5px}
.selected-role-summary>span,.role-option-name,.role-costume{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.clear-roles,.reset-factors{min-height:28px;padding:0 9px;border-radius:8px;font-size:12px}
.clear-roles,.section-head .badge{background:#eaf0ff;color:var(--brand-dark)}
.clear-roles:hover{background:#dce6ff}
.search-input{min-height:42px;border-radius:11px;border-color:#d4dcee;background:#fafbff;padding:8px 12px 8px 40px;font-size:14px}
.search-input::placeholder,.recognizer-textarea::placeholder{color:#697795}
.search-input:focus{background:#fff}
.search-field svg{left:12px;top:50%;transform:translateY(-50%);width:18px;height:18px;pointer-events:none}
.role-tabs{gap:2px;border-radius:10px;background:#eef2fa;padding:3px}
.role-tab{display:flex;align-items:center;justify-content:center;gap:5px;padding:0 3px;min-height:32px;background:transparent;border:0;border-radius:8px;color:#526081;font-size:13px}
.role-tab span{font-size:11px;font-weight:600;font-variant-numeric:tabular-nums}
.role-tab:hover{color:var(--brand-dark);background:#ffffff80}
.role-tab.active{color:var(--brand-dark);background:#fff;box-shadow:0 1px 4px #1d34691b}
.role-catalog-shell{margin:0;border:0;overflow:visible}
.role-catalog{gap:7px;padding:0}
.role-option{position:relative;grid-template-columns:48px minmax(0,1fr);gap:9px;min-height:64px;padding:6px;border-color:#e2e7f3;background:#fcfdff;transition:background-color .15s,border-color .15s}
.role-option:hover{background:#f3f6ff;border-color:#9fb2ed}
.role-option.selected{color:var(--brand-dark);border-color:var(--brand);background:#edf2ff;box-shadow:inset 0 0 0 .5px var(--brand)}
.role-image,.hero-image,.parent-image{background:#f0f3fc;border-color:#e0e4f0}
.role-image{width:48px;height:48px}
.role-caption{display:grid;min-width:0;gap:2px}
.role-option-name{display:block;font-size:14px;font-weight:750}
.role-costume{font-size:11px;line-height:1.3;color:var(--muted)}
.role-rarity{margin:0;color:#b27400;font-size:11px;letter-spacing:.09em;line-height:1.1}
.role-check{position:absolute;right:4px;bottom:4px;display:grid;place-items:center;color:#fff;background:var(--brand);border-radius:50%;width:17px;height:17px}
.role-check svg,.factor-option-state svg{width:14px;height:14px;stroke-width:2.7}
.catalog-pagination{min-height:38px;border:0;background:none;margin-top:9px;padding:0}
.catalog-page-button{min-height:38px;border-color:#d1dcff;color:var(--brand-dark);background:#f0f4ff;font-size:13px}
.catalog-page-button svg{width:16px;height:16px;transform:rotate(-90deg)}
.catalog-page-button:hover:not(:disabled){background:#e1e9ff;border-color:#97aef9}
.catalog-page-button:disabled{border-color:#e6e9f1;background:#f7f8fc;color:#838eab}
.catalog-page-status{font-size:13px}
.priority-item{cursor:grab}
.priority-item button:disabled{cursor:default;opacity:.32}
.rules{margin:-3px 0 8px;font-size:12px;color:var(--muted)}
.rules summary{width:fit-content;cursor:pointer;line-height:26px}
.rules summary:hover{color:var(--brand-dark)}
.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.selection-method{background:#f6f8ff;padding:0 12px;border-radius:11px}
.selection-method:focus-within{border-color:#9aaeee;box-shadow:0 0 0 3px #315cff12}
.smart-recognition-option svg{color:var(--brand)}
.smart-recognition-option input{appearance:none;width:38px;height:22px;border-radius:30px;background:#75809c;margin:0 0 0 auto;cursor:pointer;transition:background-color .15s}
.smart-recognition-option input:before{content:"";display:block;width:16px;height:16px;margin:3px;border-radius:50%;background:#fff;transition:transform .15s}
.smart-recognition-option input:checked{background:var(--brand)}
.smart-recognition-option input:checked:before{transform:translateX(16px)}
@media(forced-colors:active){.smart-recognition-option input{appearance:auto}.smart-recognition-option input:before{display:none}}
.quick-recognizer,.recognition-draft{background:#f9faff;border-color:#dbe3f7}
.recognizer-kicker,.recognition-notice,.recognition-summary,.recognizer-button:hover{background:#edf1ff;color:var(--brand-dark)}
.catalog-head{background:#f8faff}
.factor-option{min-height:42px;align-items:center}
.factor-option.gold-skill{display:grid;row-gap:3px}
.factor-option-state{display:inline-flex;align-items:center;gap:3px}
.factor-option.selected .factor-option-state{color:var(--ink)}
.tier-block{background:color-mix(in srgb,var(--factor-soft) 35%,white)}
.vacant .tier-label{min-height:36px;border-bottom:none}
.selected-empty{padding:9px 6px;font-size:13px}
.action-bar{position:relative;flex:none;padding:8px 14px max(12px,env(safe-area-inset-bottom));gap:6px;background:#fff;border-color:#dfe3f2;box-shadow:0 -4px 16px #444e850c}
.status{font-size:13px;line-height:1.5;min-height:20px}
.primary{min-height:46px;font-size:16px;letter-spacing:.04em;border-radius:12px}
.primary:hover:not(:disabled){filter:brightness(1.06)}
.primary:disabled{box-shadow:none}
.result-card{border-color:#e2e3ee;box-shadow:0 3px 12px #4b488509}
.score-value{color:#327c49}
.score-fill{background:linear-gradient(90deg,#9ccd73,#55a962)}
.result-actions{background:#fdfdff}
@container optimizer-panel (min-width:720px){.role-catalog{grid-template-columns:repeat(3,minmax(0,1fr))}}
@container optimizer-panel (max-width:440px){
  .panel-body{padding:10px}.section{padding:12px}
  .tool-tabs{padding-inline:10px}.race-mark{width:102px;right:50px}
  .role-option{grid-template-columns:40px minmax(0,1fr);gap:6px;padding:5px}
  .role-image{width:40px;height:40px}.role-option-name{font-size:13px}
  .section-head h2{gap:6px;font-size:15px}
  .sort-note,.selected-role-summary{font-size:11px}
}
@container optimizer-panel (max-width:360px){
  .race-mark{display:none}.role-tab{gap:3px;font-size:12px}
  .role-option{grid-template-columns:34px minmax(0,1fr);gap:4px}
  .role-image{width:34px;height:34px}.role-option-name{font-size:12px}
  .section-head-actions{gap:4px;flex-shrink:1}
}
@media (max-height:700px){.panel-header{padding-block:7px}.tool-tabs{padding-block:5px}.action-bar{padding-block:6px;gap:3px}.primary{min-height:40px}}
.factor-drag-handle{display:none}
.selected-remove svg{width:21px;height:21px;stroke-width:2}
.factor-card-actions{display:flex;align-items:center;justify-content:center;gap:0;align-self:center}
.selected-remove{padding:0;margin:0;appearance:none;display:flex;align-items:center;justify-content:center;line-height:1;flex-shrink:0}
.selected-remove svg{display:block;flex:0 0 21px}
.priority-list{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
.priority-item{min-height:46px;grid-template-columns:24px minmax(0,1fr) 24px 24px;gap:4px;padding:5px 6px;border-left-width:3px;border-radius:10px}
.priority-item .rank-number{width:24px;height:24px;border-radius:7px;font-size:12px}
.priority-item .factor-title{font-size:12px;white-space:nowrap}.priority-item .factor-description,.priority-item .grip svg{display:none}
.priority-item .grip{gap:0}.priority-item .icon-button{width:24px;height:32px;padding:0;border-radius:6px}
.priority-item .icon-button svg{width:16px;height:16px;transform:rotate(-90deg)}
.priority-item.drop-before:before,.priority-item.drop-after:after{top:4px;bottom:4px;height:auto;width:3px;right:auto}
.priority-item.drop-before:before{left:-6px}.priority-item.drop-after:after{left:auto;right:-6px}
@container optimizer-panel (min-width:720px){.priority-list{grid-template-columns:repeat(4,minmax(0,1fr))}}
@container optimizer-panel (max-width:359px){.priority-item{grid-template-columns:22px minmax(0,1fr) 20px 20px;gap:2px;padding-inline:4px}.priority-item .icon-button{width:20px}.priority-item .rank-number{width:22px;height:22px}.priority-item .factor-title{font-size:11px}}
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
      <footer class="action-bar"><div class="status" id="status" aria-live="polite"></div><button class="primary" id="search-button" type="button">开始寻找合适种马</button></footer>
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
      searchButton: shadow.getElementById("search-button")
    });
    elements.close.addEventListener("click", () => setOpen(false));
    elements.scrim.addEventListener("click", () => setOpen(false));
    elements.searchButton.addEventListener("click", searchCandidates);
    elements.results.addEventListener("click", copyResultId);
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
          ${role.icon_url ? `<img class="role-image" src="${escapeHtml(role.icon_url)}" alt="" loading="lazy">` : `<span class="role-image role-image-fallback" aria-hidden="true">${escapeHtml(name.slice(0, 1))}</span>`}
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
    const rarityOptions = [
      { id: "all", name: "全部" },
      { id: "3", name: "三星" },
      { id: "2", name: "二星" },
      { id: "1", name: "一星" }
    ];
    return `<div class="role-tools">
      <div class="search-field">${ICONS.search}<input class="search-input" id="role-search" type="search" value="${escapeHtml(state.roleQuery)}" placeholder="搜索角色名称" aria-label="搜索角色名称" autocomplete="off"></div>
      <div class="role-tabs" role="tablist" aria-label="角色初始星级">${rarityOptions.map((option) => {
        const active = state.roleRarity === option.id;
        const count = option.id === "all" ? state.roles.length : state.roles.filter((role) => role.rarity === Number(option.id)).length;
        return `<button class="role-tab ${active ? "active" : ""}" type="button" role="tab" aria-selected="${active}" data-role-rarity="${option.id}">${option.name}<span>${count}</span></button>`;
      }).join("")}</div>
      <div class="role-catalog-shell" id="role-catalog-shell">${renderRoleCatalog()}</div>
    </div>`;
  }

  function renderColorOrder() {
    return state.colorOrder.map((colorId, index) => {
      const meta = COLOR_META[colorId];
      return `
        <li class="priority-item" draggable="true" tabindex="0" data-color="${colorId}" aria-label="${meta.name}，当前第 ${index + 1} 位，可拖动排序" style="--factor-color:${meta.color};--factor-soft:${meta.soft}">
          <span class="rank-number">${index + 1}</span>
          <div><div class="factor-title"><span class="grip">${ICONS.grip}${meta.name}</span></div><div class="factor-description">${meta.description}</div></div>
          <button class="icon-button order-up" type="button" data-color="${colorId}" aria-label="提高${meta.name}优先级" ${index === 0 ? "disabled" : ""}>${ICONS.up}</button>
          <button class="icon-button order-down" type="button" data-color="${colorId}" aria-label="降低${meta.name}优先级" ${index === state.colorOrder.length - 1 ? "disabled" : ""}>${ICONS.down}</button>
        </li>`;
    }).join("");
  }

  function renderSelectedForColor(colorId) {
    const selected = [...state.selected.values()]
      .filter((item) => item.colorId === colorId);
    if (!selected.length) return '<div class="selected-empty">从上方选择因子后，可设置星级与优先级。</div>';
    const tiers = [1, 2, 3, ranking.REQUIRED_TIER];
    return tiers.map((tier) => {
      const entries = selected.filter((item) => Number(item.tier) === tier);
      const required = tier === ranking.REQUIRED_TIER;
      const tierName = required ? "必须双门槛达标" : "优先级";
      const tierLabel = required ? "必需" : ["高", "中", "低"][tier - 1];
      const tierOptions = [1, 2, 3, ranking.REQUIRED_TIER];
      return `
        <div class="tier-block ${required ? "required-tier" : ""} ${entries.length ? "" : "vacant"}" data-factor-tier="${tier}">
          <div class="tier-label"><span class="tier-dot" style="--tier-opacity:${required ? 1 : 1 - (tier - 1) * .28}"></span><b>${tierLabel}</b>${tierName}<span class="tier-help">拖动因子到此处</span></div>
          ${entries.length ? `<div class="selected-list">${entries.map((item) => {
            const key = ranking.factorKey(item.type, item.num);
            const itemMeta = factorVisualMeta(item);
            return `<div class="selected-card" role="group" draggable="true" tabindex="0" data-key="${escapeHtml(key)}" aria-label="${escapeHtml(item.name)}，当前${required ? "必需" : `${tierLabel}优先级`}，可拖动到其他优先级" style="--factor-color:${itemMeta.color};--factor-soft:${itemMeta.soft}">
              <div class="factor-card-actions">
                <span class="factor-drag-handle" aria-hidden="true">${ICONS.grip}</span>
                <button class="selected-remove" type="button" data-remove-factor="${escapeHtml(key)}" aria-label="删除${escapeHtml(item.name)}" title="删除该因子">${ICONS.close}</button>
              </div>
              <div class="selected-identity"><div class="selected-name" title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</div><div class="selected-subtype">${escapeHtml(selectedFactorSubtitle(item))}</div></div>
              <label class="compact-factor-field total-star-field">家系至少
                <select class="star-select" data-total-star-key="${escapeHtml(key)}" aria-label="${escapeHtml(item.name)}最低家系合计星数">
                  ${Array.from({ length: ranking.MAX_FACTOR_STARS }, (_, index) => index + 1).map((stars) => `<option value="${stars}" ${stars === ranking.clampFactorStars(item.minStars) ? "selected" : ""}>${stars}★</option>`).join("")}
                </select>
              </label>
              <label class="compact-factor-field self-star-field">本体至少
                <select class="star-select" data-self-star-key="${escapeHtml(key)}" aria-label="${escapeHtml(item.name)}最低本体星数">
                  ${Array.from({ length: ranking.MAX_SELF_STARS + 1 }, (_, stars) => stars).map((stars) => `<option value="${stars}" ${stars === ranking.clampSelfStars(item.minSelfStars) ? "selected" : ""}>${stars}★${stars === 0 ? " · 本体无要求" : ""}</option>`).join("")}
                </select>
              </label>
              <label class="tier-field">优先级
                <select class="tier-select" data-tier-key="${escapeHtml(key)}" aria-label="${escapeHtml(item.name)}优先级">
                  ${tierOptions.map((value) => `<option value="${value}" ${value === tier ? "selected" : ""}>${value === ranking.REQUIRED_TIER ? "必需" : ["高", "中", "低"][value - 1]}</option>`).join("")}
                </select>
              </label>
            </div>`;
          }).join("")}</div>` : ""}
        </div>`;
    }).join("");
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
          <span class="factor-option-state">${selected ? ICONS.check : factor.virtualGold ? "金技能" : equivalent ? "同一下位" : escapeHtml(factor.subtype)}</span>
          ${factor.virtualGold ? `<span class="factor-option-mapping">对应因子：${escapeHtml(factor.lowerSkillName)}</span>` : ""}
        </button>`;
      }).join("")
      : '<div class="selected-empty" style="grid-column:1/-1">没有找到符合条件的因子。</div>';
    return `<div class="catalog-head"><span>可选因子</span><span>显示 ${visible.length} / ${matches.length}</span></div>
      <div class="factor-catalog" id="factor-catalog">${items}</div>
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

  function plannedRecognitionTiers(items) {
    const newItems = items.filter((item) => !state.selected.has(recognitionItemKey(item)));
    const planned = recognizer?.planSequentialSkillTiers?.(newItems) || [];
    return new Map(newItems.map((item, index) => [recognitionItemKey(item), planned[index] ?? 1]));
  }

  function newRecognitionSkillCount(items) {
    return items.filter((item) => {
      const factor = item.factor || item;
      return Number(factor?.type) === 4 && !state.selected.has(recognitionItemKey(item));
    }).length;
  }

  function renderRecognitionItem(item, tierByKey) {
    const factor = item.factor || item;
    const key = recognitionItemKey(item);
    const meta = factorVisualMeta(factor);
    const current = key ? state.selected.get(key) : null;
    const totalStars = item.explicitTotal ? item.minStars : current?.minStars ?? 1;
    const selfStars = item.explicitSelf ? item.minSelfStars : current?.minSelfStars ?? ranking.DEFAULT_SELF_STARS;
    const totalNote = item.explicitTotal ? "" : current ? " 保留当前" : " 默认";
    const selfNote = item.explicitSelf ? "" : current ? " 保留当前" : " 默认";
    const plannedTier = current
      ? ranking.clampTier(current.tier, 1, true)
      : tierByKey.get(key) ?? 1;
    const tierNote = current ? " 保留当前" : " 本轮预排";
    return `<div class="recognition-item" style="--factor-color:${meta.color};--factor-soft:${meta.soft}" title="${escapeHtml(item.sourceText || factor.name)}">
      <div><div class="recognition-name">${escapeHtml(factor.name)}</div><div class="recognition-kind">${escapeHtml(selectedFactorSubtitle(factor))} · ${recognitionMatchLabel(item.matchKind)}</div></div>
      <div class="recognition-stars"><span>家 ${totalStars}★${totalNote}</span><span>本 ${selfStars}★${selfNote}</span><span>${plannedTier === ranking.REQUIRED_TIER ? "必需" : ["高", "中", "低"][plannedTier - 1]}${tierNote}</span></div>
    </div>`;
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
      lines.push(`<p><b>未识别 ${unknown.length} 处：</b>${escapeHtml(examples)}。请检查名称或分隔符。</p>`);
    }
    if (errors.length) {
      const examples = recognitionExamples(errors, recognitionMessage);
      lines.push(`<p><b>星级或格式错误 ${errors.length} 处：</b>${escapeHtml(examples)}。</p>`);
    }
    return `<div class="recognition-issue-summary error" id="recognition-problems" role="alert" tabindex="-1"><b>需要修改 ${total} 处，修正后才能加入</b>${lines.join("")}</div>`;
  }

  function renderRecognitionAutoSummary(warnings) {
    if (!warnings.length) return "";
    const ignored = warnings.filter((item) => String(item?.code || "").startsWith("ignored-"));
    const duplicates = warnings.filter((item) => item?.code === "duplicate-factor");
    const other = warnings.filter((item) => !String(item?.code || "").startsWith("ignored-") && item?.code !== "duplicate-factor");
    const parts = [];
    if (ignored.length) {
      const ignoredText = [...new Set(ignored
        .map((item) => String(item?.text || "").replace(/\s+/g, " ").trim())
        .filter(Boolean))];
      parts.push(`<p>忽略 ${ignored.length} 处无效文字</p><p>${escapeHtml(ignoredText.join("、") || "未提供原文")}</p>`);
    }
    if (duplicates.length) parts.push(`<p>合并 ${duplicates.length} 个重复因子。</p>`);
    if (other.length) parts.push(`<p>${other.length} 条其他提示：${escapeHtml(recognitionExamples(other, recognitionMessage))}。</p>`);
    return `<div class="recognition-issue-summary">${parts.join("")}</div>`;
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

  function renderRecognitionPreview() {
    const result = state.recognition;
    if (!result) return "";
    const resolved = Array.isArray(result.resolved) ? result.resolved : [];
    const ambiguous = Array.isArray(result.ambiguous) ? result.ambiguous : [];
    const unknown = Array.isArray(result.unknown) ? result.unknown : [];
    const warnings = Array.isArray(result.warnings) ? result.warnings : [];
    const errors = Array.isArray(result.errors) ? result.errors : [];
    const cumulative = mergeRecognitionItems(resolved);
    const tierByKey = plannedRecognitionTiers(cumulative);
    const skillCount = newRecognitionSkillCount(cumulative);
    const items = resolved.map((item) => renderRecognitionItem(item, tierByKey)).join("");
    const problemSummary = renderRecognitionProblems(ambiguous, unknown, errors);
    const autoSummary = renderRecognitionAutoSummary(warnings);
    const problemCount = ambiguous.length + unknown.length + errors.length;
    const canApply = Boolean(result.canApply && resolved.length && !errors.length);
    return `<div class="recognition-feedback" id="recognition-feedback" aria-live="polite">
      <div class="recognition-summary"><span>识别 ${resolved.length} 项</span><span>需修改 ${problemCount} · 自动处理 ${warnings.length}</span></div>
      <div class="recognition-tier-note"><b>加入后的累计预排：</b>${skillCount >= 20 ? "前 10 项高，第 11–20 项中，第 21 项以后低" : `共 ${skillCount} 个新增技能，尚不足 20 个，本轮均为高`}；已有因子的手动优先级保持不变。</div>
      ${items ? `<div class="recognition-list recognition-preview-list" aria-label="识别结果，共 ${resolved.length} 项">${items}</div>` : '<div class="recognition-issue error" role="alert"><b>没有识别到可用因子</b>请补充更完整的因子名称后重试。</div>'}
      ${problemSummary}${autoSummary}
      <div class="recognition-preview-actions">
        <button class="recognition-cancel" id="cancel-factor-recognition" type="button">返回修改</button>
        <button class="recognition-apply" id="stage-factor-recognition" type="button" ${canApply ? "" : "disabled"}>加入待导入 · ${resolved.length} 项</button>
      </div>
    </div>`;
  }

  function renderPendingRecognition() {
    const items = mergeRecognitionItems();
    if (!items.length) return "";
    const tierByKey = plannedRecognitionTiers(items);
    const skillCount = newRecognitionSkillCount(items);
    return `<div class="recognition-draft" id="recognition-draft" aria-live="polite">
      <div class="recognition-summary"><span>待导入 ${state.recognitionBatches.length} 段 · ${items.length} 项</span><span>新增技能 ${skillCount} 项</span></div>
      <div class="recognition-tier-note"><b>本轮累计优先级：</b>${skillCount >= 20 ? "前 10 项高，第 11–20 项中，第 21 项以后低" : "技能不足 20 个，全部为高"}；重复因子已合并。</div>
      <details class="recognition-details"><summary>查看累计清单</summary><div class="recognition-list">${items.map((item) => renderRecognitionItem(item, tierByKey)).join("")}</div></details>
      <div class="recognition-preview-actions">
        <button class="recognition-cancel" id="clear-pending-recognition" type="button">清空待导入</button>
        <button class="recognition-apply" id="apply-pending-recognition" type="button">应用全部 ${items.length} 项</button>
      </div>
    </div>`;
  }

  function renderQuickRecognizer() {
    const ready = Boolean(recognizer?.buildCatalogIndex && state.factors.length);
    const disabled = !ready || !state.quickFactorText.trim();
    return `<div class="quick-recognizer">
      <div class="recognizer-head"><div><label class="recognizer-label" for="bulk-factor-input">一键识别因子文本</label><p class="recognizer-helper" id="bulk-factor-help">可分多段识别并累计到待导入清单，确认后一次应用。</p></div><span class="recognizer-kicker">${ready ? "本地解析" : "尚未就绪"}</span></div>
      <textarea class="recognizer-textarea" id="bulk-factor-input" aria-describedby="bulk-factor-help" placeholder="例如：毅力9本体3，英里9本体3，心头一击，位置感打基础点燃青春智，URA剧本" ${ready ? "" : "disabled"}>${escapeHtml(state.quickFactorText)}</textarea>
      <div class="recognizer-actions"><span class="recognizer-hint">未写星级的新因子默认家系 1★、本体 0★；识别至少 20 个技能时会按原文顺序自动分为高 / 中 / 低。</span><button class="recognizer-button" id="recognize-factor-text" type="button" ${disabled ? "disabled" : ""}>${ICONS.scan}识别并预览</button></div>
      ${renderPendingRecognition()}
      ${renderRecognitionPreview()}
    </div>`;
  }

  function renderSelectionMethod() {
    return `<div class="selection-method">
      <label class="smart-recognition-option">${ICONS.scan}<span>智能识别攻略文本</span>
        <input id="smart-recognition-toggle" type="checkbox" aria-controls="smart-recognition-panel" aria-describedby="recognition-mode-help" ${state.smartRecognitionEnabled ? "checked" : ""}>
      </label>
      <p id="recognition-mode-help" class="sr-only">勾选后可粘贴攻略或 OCR 文本，不勾选时从下方目录逐项选择。</p>
    </div>
    ${renderRecognitionNotice()}
    ${state.smartRecognitionEnabled ? `<div class="smart-recognition-panel" id="smart-recognition-panel">${renderQuickRecognizer()}</div>` : ""}`;
  }

  function renderConfigurator() {
    const meta = activeFactorVisualMeta();
    const activeWhiteSubtype = state.activeColor === "white" ? WHITE_SUBTYPE_META[state.activeSubtype] : null;
    const searchLabel = activeWhiteSubtype ? `白因子·${activeWhiteSubtype.name}` : meta.name;
    const searchExamples = activeWhiteSubtype?.examples || meta.examples;
    return `
      ${renderSelectionMethod()}
      <div class="factor-tabs" role="tablist" aria-label="因子颜色">${state.colorOrder.map((colorId) => {
        const tabMeta = COLOR_META[colorId];
        return `<button type="button" role="tab" aria-selected="${state.activeColor === colorId}" class="factor-tab ${state.activeColor === colorId ? "active" : ""}" data-tab="${colorId}" style="--factor-color:${tabMeta.color};--factor-soft:${tabMeta.soft}">${tabMeta.name.replace("因子", "")}</button>`;
      }).join("")}</div>
      <div style="--factor-color:${meta.color};--factor-soft:${meta.soft}">
        ${renderSubtypeTabs()}
        <div class="search-field">${ICONS.search}<input class="search-input" id="factor-search" type="search" value="${escapeHtml(state.factorQuery)}" placeholder="搜索${searchLabel}，如${searchExamples}" aria-label="搜索${searchLabel}，示例：${searchExamples}" autocomplete="off" ${state.loadingFactors ? "disabled" : ""}></div>
        <div class="catalog-shell" id="catalog-shell">${renderFactorCatalog()}</div>
        ${renderSelectedForColor(state.activeColor)}
      </div>`;
  }

  function renderBreakdown(item) {
    return state.colorOrder.map((colorId) => {
      const value = item.breakdown[colorId];
      if (!value) return "";
      const meta = COLOR_META[colorId];
      return `<div class="breakdown-item" style="--factor-color:${meta.color};--factor-soft:${meta.soft}"><b>${value.score.toFixed(1)}</b><span>${meta.name.replace("因子", "")} 达标 ${value.satisfied}/${value.requested}</span></div>`;
    }).join("");
  }

  function renderResultFactors(item) {
    const requestedKeys = new Set(
      item.matches.map((match) => ranking.factorKey(match.type, match.num))
    );
    const requestedBlueRed = [];
    const requestedOther = [];
    for (const match of item.matches) {
      const matchMeta = factorVisualMeta(match);
      const matchName = match.virtualGold ? `${match.name} → ${match.lowerSkillName}` : match.name;
      const chip = `<span class="match-chip selected-factor ${match.meetsThreshold ? "" : "shortfall"}" style="--factor-color:${matchMeta.color};--factor-soft:${matchMeta.soft}">${match.tier === ranking.REQUIRED_TIER ? "必需 · " : ""}${escapeHtml(matchName)} · 家系 ${match.stars}★ · 本体 ${match.selfStars}★${match.meetsThreshold ? "" : " · 未达标"}</span>`;
      if (match.colorId === "blue" || match.colorId === "red") requestedBlueRed.push(chip);
      else requestedOther.push(chip);
    }

    const typeOrder = new Map([1, 2, 3, 4, 5, 6].map((type, index) => [type, index]));
    const unrequested = ranking.summarizeCandidateFactors(item.candidate)
      .filter((factor) => !requestedKeys.has(ranking.factorKey(factor.type, factor.num)))
      .sort((left, right) =>
        (typeOrder.get(left.type) ?? 99) - (typeOrder.get(right.type) ?? 99)
        || left.name.localeCompare(right.name, "zh-CN")
      );
    const renderUnrequestedChip = (factor) => {
      const factorMeta = factorVisualMeta(factor);
      const factorName = state.factorCatalogNames.get(ranking.factorKey(factor.type, factor.num)) || factor.name;
      return `<span class="match-chip other-factor" title="该种马的${factorMeta.name}" style="--factor-color:${factorMeta.color};--factor-soft:${factorMeta.soft}">${escapeHtml(factorName)} · 家系 ${factor.stars}★ · 本体 ${factor.selfStars}★</span>`;
    };
    const unrequestedBlueRed = unrequested
      .filter((factor) => factor.colorId === "blue" || factor.colorId === "red")
      .map(renderUnrequestedChip);
    const additional = unrequested
      .filter((factor) => factor.colorId !== "blue" && factor.colorId !== "red")
      .map(renderUnrequestedChip);
    const primary = [...requestedBlueRed, ...unrequestedBlueRed, ...requestedOther];
    return `${primary.length ? `<div class="result-factor-group primary-factors"><div class="result-factor-label"><b>蓝红及筛选因子</b><span>${primary.length} 项，置顶展示</span></div><div class="factor-chip-list">${primary.join("")}</div></div>` : ""}
      ${additional.length ? `<div class="result-factor-group other-factors"><div class="result-factor-label"><b>该种马其他因子</b><span>${additional.length} 项，全部展示</span></div><div class="factor-chip-list">${additional.join("")}</div></div>` : ""}`;
  }

  function renderResults() {
    if (!state.results.length) return "";
    return `
      <section class="section" id="results-section">
        <div class="results-head"><div><h2>推荐列表</h2><p class="helper">综合分仅用于本次偏好内的相对排序。</p></div><div class="result-count">共 ${state.resultTotal} 位候选</div></div>
        <div class="result-list">${state.results.map((item, index) => {
          const candidate = item.candidate || {};
          const hero = candidate.hero_card || {};
          const id = String(candidate.role_id || "未知");
          const heroName = String(hero.name || hero.card_name || "").trim();
          const displayName = heroName || `ID ${id}`;
          const resultMeta = [
            heroName ? `ID ${id}` : "",
            `${Number(hero.win_race_count || 0)} 胜`,
            `双门槛达标 ${item.satisfiedCount}/${item.requestedCount}`,
            item.requiredRequestedCount ? `必需达标 ${item.requiredSatisfiedCount}/${item.requiredRequestedCount}` : ""
          ].filter(Boolean).join(" · ");
          const image = hero.icon_url || "";
          const parentImages = [hero.icon_url_f || "", hero.icon_url_m || ""];
          const totalShortfallCount = item.matches.filter((match) => !match.meetsTotalThreshold).length;
          const selfShortfallCount = item.matches.filter((match) => !match.meetsSelfThreshold).length;
          return `<article class="result-card">
            <div class="result-top">
              <div class="hero-family">
                ${image ? `<img class="hero-image" src="${escapeHtml(image)}" alt="${escapeHtml(displayName)}头像" loading="lazy">` : '<div class="hero-image" aria-hidden="true"></div>'}
                <div class="parent-images">${parentImages.map((parentImage, parentIndex) => parentImage
                  ? `<img class="parent-image" src="${escapeHtml(parentImage)}" alt="父辈${parentIndex + 1}头像" loading="lazy">`
                  : '<div class="parent-image" aria-hidden="true"></div>'
                ).join("")}</div>
              </div>
              <div><div class="result-name">${escapeHtml(displayName)}</div><div class="result-meta">${escapeHtml(resultMeta)}</div></div>
              <div class="score"><div class="score-value">${item.score.toFixed(1)}</div><div class="score-label">综合匹配</div></div>
            </div>
            <div class="score-track" role="progressbar" aria-label="综合匹配" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${item.score.toFixed(1)}"><div class="score-fill" style="width:${Math.max(0, Math.min(100, item.score))}%"></div></div>
            <div class="breakdown">${renderBreakdown(item)}</div>
            <div class="match-list">${renderResultFactors(item)}</div>
            <div class="result-actions"><span class="scope-note">第 ${index + 1} 名 · 缺少 ${item.misses.length} 项 · 家系不足 ${totalShortfallCount} 项 · 本体不足 ${selfShortfallCount} 项</span><button class="copy-button" type="button" data-copy-id="${escapeHtml(id)}">${ICONS.copy}复制 ID</button></div>
          </article>`;
        }).join("")}</div>
      </section>`;
  }

  // Result arrays are replaced on search/reset/undo. Only color order also
  // affects the displayed breakdown. Editing the form must not recreate cards.
  let renderedResults = null;
  let renderedOrder = "";
  let controlsDirty = true;

  function refreshResults() {
    const order = state.colorOrder.join(",");
    if (renderedResults === state.results && renderedOrder === order) return;
    elements.results.innerHTML = renderResults();
    renderedResults = state.results;
    renderedOrder = order;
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

  function renderControls() {
    const selectedCount = state.selected.size;
    const hasRecognitionWork = Boolean(
      state.recognitionBatches.length || state.recognition || state.quickFactorText.trim()
    );
    const showRules = shadow.getElementById("factor-rules")?.open;
    const selectedNames = state.roles.filter(role => state.selectedRoleIds.has(String(role.card_id))).map(role => role.name);
    elements.controls.inert = state.loadingRoles || state.loadingFactors;
    elements.controls.innerHTML = `
      <section class="section">
        <div class="section-head">
          <h2>选择角色</h2>
          <div class="selected-role-summary">
            ${selectedNames.length ? `<span title="${escapeHtml(selectedNames.join("、"))}">已选 ${selectedNames.length} · ${escapeHtml(selectedNames.slice(0,3).join("、"))}</span>
              <button class="clear-roles" id="clear-roles" type="button" aria-label="清空角色">清空</button>` : "可多选，留空搜索全部"}
          </div>
        </div>
        ${state.loadingRoles ? '<div class="loading-line" aria-label="正在加载角色目录"></div>' : renderRoleSelector()}
      </section>
      <section class="section">
        <div class="section-head"><h2>颜色优先级</h2>
          <span class="sort-note" title="数字越小越优先。同分时按此顺序比较。">拖动或点击箭头排序</span>
        </div>
        <ol class="priority-list" id="priority-list">${renderColorOrder()}</ol>
      </section>
      <section class="section">
        <div class="section-head">
          <h2>因子与星级</h2>
          <div class="section-head-actions"><span class="badge">已选 ${selectedCount} 项</span>${selectedCount || hasRecognitionWork ? '<button class="reset-factors" id="reset-factors" type="button">重置因子</button>' : ""}</div>
        </div>
        <details class="rules" id="factor-rules" ${showRules ? "open" : ""}>
          <summary>星级与评分规则</summary>
          <p class="helper">星级均为最低门槛。本体 0★ 表示本体可以没有该因子。蓝、红因子须同时达到家系和本体门槛才能得分。四类因子均可设为“必需”，未达双门槛时不算合格。</p>
        </details>
        ${state.loadingFactors ? '<div class="loading-line" aria-label="正在加载因子目录"></div>' : renderConfigurator()}
      </section>
      <section class="section">
        <div class="section-head"><h2>搜索范围</h2></div>
        <div class="settings">
          <label class="field-label">每组候选页数<select class="select" id="depth"><option value="2" ${state.depth === 2 ? "selected" : ""}>2 页 · 最多 40 位（推荐）</option><option value="3" ${state.depth === 3 ? "selected" : ""}>3 页 · 最多 60 位</option><option value="4" ${state.depth === 4 ? "selected" : ""}>4 页 · 最多 80 位</option><option value="5" ${state.depth === 5 ? "selected" : ""}>5 页 · 最多 100 位</option></select></label>
          <label class="field-label">可借状态<span class="toggle"><input id="filter-full" type="checkbox" ${state.filterFull ? "checked" : ""}>过滤关注人数已满</span></label>
          <label class="field-label">候选缓存<span class="toggle"><input id="force-refresh" type="checkbox" ${state.forceRefresh ? "checked" : ""}>本次强制刷新</span></label>
        </div>
      </section>`;
    bindRenderedEvents();
  }

  function updateActionBar() {
    elements.status.textContent = state.status;
    elements.status.className = `status ${state.statusKind}`;
    const remainingCooldown = cooldownSeconds();
    elements.searchButton.disabled = state.busy
      || state.loadingFactors
      || state.loadingRoles
      || !state.selected.size
      || remainingCooldown > 0;
    elements.searchButton.textContent = state.busy
      ? "正在汇总并评分…"
      : remainingCooldown > 0 ? `请稍候 ${remainingCooldown} 秒` : "开始寻找合适种马";
    scheduleCooldownRender();
  }

  function moveColor(colorId, delta) {
    const current = state.colorOrder.indexOf(colorId);
    const next = Math.min(state.colorOrder.length - 1, Math.max(0, current + delta));
    if (current === next) return;
    const order = [...state.colorOrder];
    order.splice(current, 1);
    order.splice(next, 0, colorId);
    state.colorOrder = order;
    savePreferences();
    render();
  }

  function bindPriorityDrag(list) {
    let draggedColor = null;
    let dropTarget = null;
    let dropPlacement = "before";

    function clearDropIndicators() {
      list.querySelectorAll(".drop-before,.drop-after").forEach((item) => {
        item.classList.remove("drop-before", "drop-after");
      });
      dropTarget = null;
    }

    function resolveDrop(event) {
      const horizontal = getComputedStyle(list).gridTemplateColumns.trim().split(/\s+/).length > 1;
      if(horizontal) {
        const candidates = [...list.querySelectorAll('.priority-item')].filter(c=>c.dataset.color!==draggedColor);
        let item=event.target.closest('.priority-item');
        if(!item || item.dataset.color===draggedColor) item=candidates.sort((a,b)=>{
          const distance=c=>{const r=c.getBoundingClientRect();return Math.hypot(event.clientX-r.left-r.width/2,event.clientY-r.top-r.height/2)};
          return distance(a)-distance(b);
        })[0];
        if(!item)return null;
        const r=item.getBoundingClientRect();
        return {item,target:item.dataset.color,placement:event.clientX>=r.left+r.width/2?'after':'before'};
      }
      let item = event.target.closest(".priority-item");
      if (!item || item.dataset.color === draggedColor) {
        const candidates = [...list.querySelectorAll(".priority-item")]
          .filter((candidate) => candidate.dataset.color !== draggedColor);
        item = candidates.find((candidate) => event.clientY < candidate.getBoundingClientRect().top + candidate.getBoundingClientRect().height / 2)
          || candidates[candidates.length - 1];
      }
      if (!item) return null;
      const rect = item.getBoundingClientRect();
      return {
        item,
        target: item.dataset.color,
        placement: event.clientY >= rect.top + rect.height / 2 ? "after" : "before"
      };
    }

    list.addEventListener("dragstart", (event) => {
      const item = event.target.closest(".priority-item");
      if (!item) return;
      draggedColor = item.dataset.color;
      item.classList.add("dragging");
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", draggedColor);
    });
    list.addEventListener("dragend", (event) => {
      event.target.closest(".priority-item")?.classList.remove("dragging");
      clearDropIndicators();
      draggedColor = null;
    });
    list.addEventListener("dragover", (event) => {
      if (!draggedColor) return;
      event.preventDefault();
      const resolved = resolveDrop(event);
      clearDropIndicators();
      if (!resolved) return;
      dropTarget = resolved.target;
      dropPlacement = resolved.placement;
      resolved.item.classList.add(resolved.placement === "after" ? "drop-after" : "drop-before");
      event.dataTransfer.dropEffect = "move";
    });
    list.addEventListener("drop", (event) => {
      event.preventDefault();
      const source = draggedColor || event.dataTransfer.getData("text/plain");
      const resolved = dropTarget ? { target: dropTarget, placement: dropPlacement } : resolveDrop(event);
      clearDropIndicators();
      if (!resolved?.target || !source || resolved.target === source) return;
      state.colorOrder = ranking.reorderColor(state.colorOrder, source, resolved.target, resolved.placement);
      savePreferences();
      render();
    });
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
    if (!state.importUndo) return;
    state.importUndo = null;
    state.recognitionNotice = null;
    shadow.getElementById("recognition-notice")?.remove();
  }

  function recognizeQuickFactorText() {
    const input = shadow.getElementById("bulk-factor-input");
    state.quickFactorText = String(input?.value || state.quickFactorText || "");
    if (!state.importUndo) state.recognitionNotice = null;
    if (!recognizer?.buildCatalogIndex || !state.factors.length) {
      state.recognition = null;
      state.recognitionNotice = { kind: "error", message: "因子识别器尚未就绪，请刷新页面后重试。" };
      render();
      return;
    }
    try {
      // Most searches use the manual catalog, so build the OCR index only on first use.
      state.factorIndex ??= recognizer.buildCatalogIndex(state.factors, {
        aliases: traditionalNameMap?.buildAliases?.(state.factors) || []
      });
      state.recognition = recognizer.recognizeFactorText(state.quickFactorText, state.factorIndex);
    } catch (error) {
      state.recognition = null;
      state.recognitionNotice = { kind: "error", message: error instanceof Error ? error.message : String(error) };
    }
    render();
    setTimeout(() => {
      const apply = shadow.getElementById("stage-factor-recognition");
      const target = apply && !apply.disabled
        ? apply
        : shadow.getElementById("recognition-problems") || shadow.getElementById("bulk-factor-input");
      target?.focus();
      shadow.getElementById("recognition-feedback")?.scrollIntoView({ block: "nearest" });
    }, 0);
  }

  function stageRecognizedFactors() {
    const result = state.recognition;
    const resolved = Array.isArray(result?.resolved) ? result.resolved : [];
    if (!result?.canApply || !resolved.length || (result.errors || []).length) return;
    state.recognitionBatches.push({
      resolved: resolved.map((item) => ({ ...item, factor: { ...(item.factor || item) } }))
    });
    state.recognition = null;
    state.quickFactorText = "";
    state.recognitionNotice = {
      kind: "success",
      message: `已加入第 ${state.recognitionBatches.length} 段；可以继续粘贴，或应用全部待导入因子。`
    };
    render();
    setTimeout(() => shadow.getElementById("bulk-factor-input")?.focus(), 0);
  }

  function clearPendingRecognition() {
    const count = mergeRecognitionItems().length;
    state.recognitionBatches = [];
    state.recognition = null;
    state.recognitionNotice = count
      ? { kind: "success", message: `已清空 ${count} 个待导入因子，当前已选因子不受影响。` }
      : null;
    render();
    setTimeout(() => shadow.getElementById("bulk-factor-input")?.focus(), 0);
  }

  function applyPendingRecognizedFactors() {
    const resolved = mergeRecognitionItems();
    if (!resolved.length) return;
    const before = cloneSelectedMap();
    const tierByKey = plannedRecognitionTiers(resolved);
    let added = 0;
    let updated = 0;
    let unchanged = 0;
    for (const item of resolved) {
      const factor = item.factor || item;
      if (factor?.type === undefined || factor?.num === undefined) continue;
      const key = ranking.factorKey(factor.type, factor.num);
      const current = state.selected.get(key);
      const next = {
        ...factor,
        tier: current
          ? ranking.clampTier(current.tier, 1, true)
          : tierByKey.get(key) ?? 1,
        minStars: item.explicitTotal
          ? ranking.clampFactorStars(item.minStars)
          : current ? ranking.clampFactorStars(current.minStars) : 1,
        minSelfStars: item.explicitSelf
          ? ranking.clampSelfStars(item.minSelfStars)
          : current ? ranking.clampSelfStars(current.minSelfStars) : ranking.DEFAULT_SELF_STARS
      };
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
    const batchCount = state.recognitionBatches.length;
    state.recognitionBatches = [];
    state.recognition = null;
    state.quickFactorText = "";
    state.recognitionNotice = {
      kind: "success",
      message: `已应用 ${batchCount} 段共 ${resolved.length} 项：新增 ${added}、更新 ${updated}${unchanged ? `、保持 ${unchanged}` : ""}。`
    };
    savePreferences();
    render();
    setTimeout(() => shadow.getElementById(state.importUndo ? "undo-factor-import" : "bulk-factor-input")?.focus(), 0);
  }

  function undoRecognizedFactorImport() {
    if (!state.importUndo?.selected) return;
    const undo = state.importUndo;
    const undoKind = undo.kind;
    state.selected = cloneSelectedMap(undo.selected);
    if (undoKind === "reset") {
      state.results = Array.isArray(undo.results) ? undo.results : [];
      state.resultTotal = undo.resultTotal ?? state.results.length;
      state.status = undo.status || "已恢复重置前的因子选择。";
      state.statusKind = undo.statusKind || "neutral";
    }
    state.importUndo = null;
    state.recognitionNotice = {
      kind: "success",
      message: undoKind === "reset" ? "已恢复重置前的因子选择。" : "已撤销上一次一键识别导入。"
    };
    savePreferences();
    render();
    setTimeout(() => shadow.getElementById(state.smartRecognitionEnabled ? "bulk-factor-input" : "factor-search")?.focus({ preventScroll:true }), 0);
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
      resultTotal: state.resultTotal,
      status: state.status,
      statusKind: state.statusKind
    } : null;
    state.selected.clear();
    state.results = [];
    state.resultTotal = 0;
    state.recognition = null;
    state.recognitionBatches = [];
    state.quickFactorText = "";
    state.importUndo = undo;
    state.recognitionNotice = {
      kind: "success",
      message: `已重置 ${clearedCount} 个已选因子${pendingCount ? `及 ${pendingCount} 个待导入因子` : ""}；角色、颜色顺序和搜索范围保持不变。`
    };
    state.statusKind = "neutral";
    state.status = clearedCount
      ? "已清空因子选择；可以重新选择或撤销本次重置。"
      : "已清空识别内容，可以重新输入。";
    savePreferences();
    render();
    setTimeout(() => shadow.getElementById(undo ? "undo-factor-import" : "bulk-factor-input")?.focus(), 0);
  }

  function bindFactorTierDrag() {
    const cards = [...shadow.querySelectorAll(".selected-card[draggable='true']")];
    const blocks = [...shadow.querySelectorAll("[data-factor-tier]")];
    let draggedKey = null;

    function clearActiveBlocks() {
      blocks.forEach((block) => block.classList.remove("factor-drop-active"));
    }

    cards.forEach((card) => {
      card.addEventListener("dragstart", (event) => {
        if (event.target.closest("button,input,select")) {
          event.preventDefault();
          return;
        }
        draggedKey = card.dataset.key;
        card.classList.add("dragging");
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", draggedKey);
      });
      card.addEventListener("dragend", () => {
        card.classList.remove("dragging");
        clearActiveBlocks();
        draggedKey = null;
      });
    });

    blocks.forEach((block) => {
      block.addEventListener("dragover", (event) => {
        if (!draggedKey) return;
        event.preventDefault();
        clearActiveBlocks();
        block.classList.add("factor-drop-active");
        event.dataTransfer.dropEffect = "move";
      });
      block.addEventListener("drop", (event) => {
        event.preventDefault();
        const key = draggedKey || event.dataTransfer.getData("text/plain");
        const item = state.selected.get(key);
        clearActiveBlocks();
        if (!item) return;
        const nextTier = ranking.clampTier(block.dataset.factorTier, item.tier, true);
        if (item.tier === nextTier) return;
        invalidateFactorImportUndo();
        item.tier = nextTier;
        state.selected.set(key, item);
        savePreferences();
        render();
      });
    });
  }

  function bindRenderedEvents() {
    shadow.getElementById("smart-recognition-toggle")?.addEventListener("change", (event) => {
      state.smartRecognitionEnabled = event.target.checked;
      render();
      setTimeout(() => shadow.getElementById(state.smartRecognitionEnabled ? "bulk-factor-input" : "smart-recognition-toggle")?.focus(), 0);
    });
    const bulkInput = shadow.getElementById("bulk-factor-input");
    const recognizeButton = shadow.getElementById("recognize-factor-text");
    bulkInput?.addEventListener("input", () => {
      state.quickFactorText = bulkInput.value;
      recognizeButton.disabled = bulkInput.disabled || !bulkInput.value.trim();
      if (state.recognition) {
        state.recognition = null;
        shadow.getElementById("recognition-feedback")?.remove();
      }
      if (state.recognitionNotice?.kind === "error" && !state.importUndo) {
        state.recognitionNotice = null;
        shadow.getElementById("recognition-notice")?.remove();
      }
    });
    bulkInput?.addEventListener("keydown", (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key === "Enter" && !recognizeButton?.disabled) {
        event.preventDefault();
        recognizeQuickFactorText();
      }
    });
    recognizeButton?.addEventListener("click", recognizeQuickFactorText);
    shadow.getElementById("cancel-factor-recognition")?.addEventListener("click", () => {
      state.recognition = null;
      render();
      setTimeout(() => shadow.getElementById("bulk-factor-input")?.focus(), 0);
    });
    shadow.getElementById("stage-factor-recognition")?.addEventListener("click", stageRecognizedFactors);
    shadow.getElementById("clear-pending-recognition")?.addEventListener("click", clearPendingRecognition);
    shadow.getElementById("apply-pending-recognition")?.addEventListener("click", applyPendingRecognizedFactors);
    shadow.getElementById("undo-factor-import")?.addEventListener("click", undoRecognizedFactorImport);
    shadow.getElementById("reset-factors")?.addEventListener("click", resetSelectedFactors);
    const priorityList = shadow.getElementById("priority-list");
    if (priorityList) {
      bindPriorityDrag(priorityList);
      priorityList.querySelectorAll(".order-up").forEach((button) => button.addEventListener("click", () => moveColor(button.dataset.color, -1)));
      priorityList.querySelectorAll(".order-down").forEach((button) => button.addEventListener("click", () => moveColor(button.dataset.color, 1)));
    }
    bindFactorTierDrag();
    shadow.querySelectorAll("[data-role-rarity]").forEach((button) => button.addEventListener("click", () => {
      state.roleRarity = button.dataset.roleRarity;
      state.rolePage = 1;
      render();
      shadow.getElementById("role-search")?.focus();
    }));
    const roleSearch = shadow.getElementById("role-search");
    roleSearch?.addEventListener("input", () => {
      state.rolePage = 1;
      updateRoleCatalog(roleSearch.value);
    });
    const roleCatalogShell = shadow.getElementById("role-catalog-shell");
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
      shadow.querySelector(`[data-role-id="${CSS.escape(cardId)}"]`)?.focus({ preventScroll:true });
    });
    shadow.getElementById("clear-roles")?.addEventListener("click", () => {
      state.selectedRoleIds.clear();
      savePreferences();
      render();
      shadow.getElementById("role-search")?.focus();
    });
    shadow.querySelectorAll(".factor-tab").forEach((button) => button.addEventListener("click", () => {
      state.activeColor = button.dataset.tab;
      state.activeSubtype = button.dataset.tab === "white" ? "剧本" : "all";
      state.factorQuery = "";
      state.catalogLimit = 60;
      render();
    }));
    shadow.querySelectorAll(".subtype-tab").forEach((button) => button.addEventListener("click", () => {
      state.activeSubtype = button.dataset.subtype;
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
    shadow.querySelectorAll("[data-remove-factor]").forEach((button) => button.addEventListener("click", () => {
      const key = button.dataset.removeFactor;
      if (!state.selected.has(key)) return;
      invalidateFactorImportUndo();
      state.selected.delete(key);
      savePreferences();
      render();
    }));
    shadow.querySelectorAll("[data-total-star-key]").forEach((select) => select.addEventListener("change", () => {
      const item = state.selected.get(select.dataset.totalStarKey);
      if (!item) return;
      invalidateFactorImportUndo();
      item.minStars = ranking.clampFactorStars(select.value);
      state.selected.set(select.dataset.totalStarKey, item);
      savePreferences();
    }));
    shadow.querySelectorAll("[data-self-star-key]").forEach((select) => select.addEventListener("change", () => {
      const item = state.selected.get(select.dataset.selfStarKey);
      if (!item) return;
      invalidateFactorImportUndo();
      item.minSelfStars = ranking.clampSelfStars(select.value);
      state.selected.set(select.dataset.selfStarKey, item);
      savePreferences();
    }));
    shadow.querySelectorAll("[data-tier-key]").forEach((select) => select.addEventListener("change", () => {
      const item = state.selected.get(select.dataset.tierKey);
      if (!item) return;
      invalidateFactorImportUndo();
      item.tier = ranking.clampTier(select.value, item.tier, true);
      state.selected.set(select.dataset.tierKey, item);
      savePreferences();
      render();
    }));
    shadow.getElementById("depth")?.addEventListener("change", (event) => {
      state.depth = clampDepth(event.target.value);
      savePreferences();
    });
    shadow.getElementById("filter-full")?.addEventListener("change", (event) => {
      state.filterFull = event.target.checked;
      savePreferences();
    });
    shadow.getElementById("force-refresh")?.addEventListener("change", (event) => {
      state.forceRefresh = event.target.checked;
    });
  }

  async function copyResultId(event) {
    const button = event.target.closest("[data-copy-id]");
    if (!button) return;
    try {
      await navigator.clipboard.writeText(button.dataset.copyId);
      button.textContent = "已复制";
    } catch (_) {
      const input = document.createElement("textarea");
      input.value = button.dataset.copyId;
      document.body.appendChild(input);
      input.select();
      document.execCommand("copy");
      input.remove();
      button.textContent = "已复制";
    }
  }

  function responseRecords(response) {
    return Array.isArray(response?.data?.records) ? response.data.records : [];
  }

  function apiError(response) {
    if (response?.code === -101) return new Error("请先在吗哩吗哩页面登录 B 站账号，再开始搜索。");
    return new Error(response?.message || `接口返回错误码 ${String(response?.code)}`);
  }

  async function searchCandidates() {
    if (state.busy || !state.selected.size) return;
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
    state.busy = true;
    state.results = [];
    state.resultTotal = 0;
    state.statusKind = "neutral";
    const forceRefresh = state.forceRefresh;
    state.forceRefresh = false;
    if (forceRefresh) {
      searchGuard.clearCache();
      shadow.getElementById("force-refresh").checked = false;
    }
    state.status = forceRefresh ? "已清空候选缓存，正在重新查询…" : "正在准备候选查询…";
    refreshSeedTab();
    const preferences = preferenceDocument();
    const plans = ranking.planQueries(preferences, 12);
    const totalSteps = plans.length * state.depth;
    const candidates = new Map();
    let completed = 0;
    let cacheHits = 0;
    try {
      for (const plan of plans) {
        for (let page = 1; page <= state.depth; page += 1) {
          state.status = `正在搜索“${plan.label}” · ${Math.min(completed + 1, totalSteps)}/${totalSteps}`;
          updateActionBar();
          const requestPayload = {
            filters: plan.filters,
            cardIds: preferences.cardIds,
            pageNum: page,
            pageSize: 20,
            filterFollowReachLimit: state.filterFull
          };
          const guarded = await searchGuard.request(
            requestPayload,
            () => bridgeRequest("SEARCH_PAGE", requestPayload)
          );
          const response = guarded.value;
          if (guarded.cached) cacheHits += 1;
          if (response?.code !== 0) throw apiError(response);
          for (const candidate of responseRecords(response)) {
            const id = String(candidate.role_id ?? "");
            if (id) candidates.set(id, candidate);
          }
          completed += 1;
          if (!response?.data?.has_next_page) break;
        }
      }
      // Rank the entire pool, retaining only the cards the sidebar actually displays.
      const ranked = ranking.rankCandidates([...candidates.values()], preferences);
      state.resultTotal = ranked.length;
      state.results = ranked.slice(0, RESULT_LIMIT);
      state.statusKind = "success";
      state.status = state.results.length
        ? cacheHits
          ? `已复用 ${cacheHits} 项候选缓存，并按新的颜色与因子优先级重新评分排序；共合并 ${candidates.size} 位候选。`
          : `已重新查询并合并 ${candidates.size} 位候选，按当前优先级完成评分排序。`
        : "没有找到带有所选因子的候选，请降低条件或增加搜索页数。";
      refreshSeedTab();
      const resultsSection = shadow.getElementById("results-section");
      if (resultsSection) {
        const bodyTop = elements.body.getBoundingClientRect().top;
        const targetTop = resultsSection.getBoundingClientRect().top - bodyTop + elements.body.scrollTop;
        elements.body.scrollTo({
          top: Math.max(0, targetTop - 14),
          behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth"
        });
      }
    } catch (error) {
      state.statusKind = "error";
      state.status = error?.riskControl
        ? "接口提示访问过于频繁，本页搜索已暂停 60 秒，请稍后再试。"
        : error instanceof Error ? error.message : String(error);
    } finally {
      if (preferences.desiredFactors.length >= MANY_FACTOR_COOLDOWN_THRESHOLD) {
        searchGuard.finishSearch();
      }
      state.busy = false;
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
      state.status = `${state.roles.length} 个角色　·　${liveFactors.length} 个因子　·　${goldCount} 个金技能`;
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

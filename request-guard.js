(function initRequestGuard(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.UmaRequestGuard = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function requestGuardFactory() {
  "use strict";

  const DEFAULTS = Object.freeze({
    minimumIntervalMs: 350,
    intervalJitterMs: 150,
    cacheTtlMs: 5 * 60_000,
    resumeWindowMs: 60_000,
    maximumCachedPages: 267, // 14 × 15 ordinary pages + 45 quality + 12 conditional
    searchCooldownMs: 2_000,
    riskCooldownMs: 60_000,
    maximumRetries: 2,
    retryBaseMs: 800
  });

  function wait(milliseconds) {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
  }

  function riskText(value) {
    return /请求.{0,4}(频繁|过快)|访问.{0,4}频繁|操作.{0,4}频繁|风控|稍后再试/i.test(String(value || ""));
  }

  function isRiskResponse(value) {
    const status = Number(value?.status);
    return status === 403
      || status === 429
      || value?.riskControl === true
      || riskText(value?.message)
      || riskText(value?.error);
  }

  function isTransientError(error) {
    const status = Number(error?.status);
    if (isRiskResponse(error)) return false;
    if (status >= 500) return true;
    if (status > 0) return false;
    return /超时|timeout|network|fetch|网络|连接/i.test(String(error?.message || error || ""));
  }

  function cacheKey(payload) {
    return JSON.stringify(payload || {});
  }

  function createSearchRequestGuard(options = {}) {
    const settings = { ...DEFAULTS, ...options };
    const now = options.now || (() => Date.now());
    const sleep = options.sleep || wait;
    const random = options.random || Math.random;
    const cache = new Map();
    let batch = null;
    let generation = 0;
    let expiryTimer = null;
    let lastRequestAt = null;
    let cooldownUntil = 0;

    function remainingCooldownMs() {
      return Math.max(0, cooldownUntil - now());
    }

    function extendCooldown(milliseconds) {
      cooldownUntil = Math.max(cooldownUntil, now() + Math.max(0, Number(milliseconds) || 0));
      return remainingCooldownMs();
    }

    function finishSearch() {
      return extendCooldown(settings.searchCooldownMs);
    }

    function clearCache() {
      generation++;
      batch = null;
      cache.clear();
      cancelExpiry();
    }

    function cancelExpiry() {
      if (expiryTimer !== null) clearTimeout(expiryTimer);
      expiryTimer = null;
    }

    // Eviction order and expiry order can differ. Freeze eligibility at
    // search start, then drop expired entries before applying capacity.
    function pruneCache() {
      const time = now();
      cancelExpiry();
      for (const [key, record] of cache) {
        if (record.expiresAt <= time) cache.delete(key);
      }
      while (cache.size > settings.maximumCachedPages && cache.size) cache.delete(cache.keys().next().value);
      if (!batch && cache.size) {
        let next = Infinity;
        for (const record of cache.values()) next = Math.min(next, record.expiresAt);
        expiryTimer = setTimeout(pruneCache, next - time);
        expiryTimer.unref?.();
      }
    }

    // One serial search reads the pages valid at its start. New responses
    // cannot evict pages the planner has yet to visit. No payload is copied.
    function beginBatch() {
      if (batch) throw new Error("候选搜索尚未结束");
      batch = new Map();
      pruneCache();
    }

    function remember(key, record) {
      const target = batch || cache;
      target.delete(key);
      target.set(key, record);
      if (!batch) pruneCache();
      else if (batch.size > settings.maximumCachedPages) batch.delete(batch.keys().next().value);
    }

    function endBatch() {
      if (!batch) return;
      const resumeUntil = now() + settings.resumeWindowMs;
      for (const [key, record] of batch) {
        // Reusing a page changes its eviction priority, never its lifetime.
        if (cache.get(key) !== record) {
          record.expiresAt = Math.min(record.fetchedAt + 2 * settings.cacheTtlMs,
            Math.max(record.expiresAt, resumeUntil));
        }
        cache.delete(key);
        cache.set(key, record);
      }
      batch = null;
      pruneCache();
    }

    async function delay(ms, signal) {
      if (!signal) return sleep(ms);
      signal.throwIfAborted();
      let abort;
      try {
        await Promise.race([sleep(ms), new Promise((_, reject) => {
          abort = () => reject(signal.reason);
          signal.addEventListener("abort", abort, { once: true });
        })]);
      } finally {
        signal.removeEventListener("abort", abort);
      }
    }

    async function pace(signal) {
      if (lastRequestAt !== null) {
        const targetGap = settings.minimumIntervalMs
          + Math.floor(random() * (settings.intervalJitterMs + 1));
        const remaining = lastRequestAt + targetGap - now();
        if (remaining > 0) await delay(remaining, signal);
      }
      lastRequestAt = now();
    }

    async function request(payload, operation, signal) {
      signal?.throwIfAborted();
      const key = cacheKey(payload);
      const version = generation;
      if (!batch) pruneCache(); // Timers can be throttled in background tabs.
      const record = batch?.get(key) || cache.get(key);
      if (record) {
        if (batch) remember(key, record);
        return { value: record.value, cached: true, fetchedAt: record.fetchedAt };
      }

      for (let attempt = 0; attempt <= settings.maximumRetries; attempt += 1) {
        await pace(signal);
        signal?.throwIfAborted();
        try {
          const value = await operation();
          if (isRiskResponse(value)) {
            extendCooldown(settings.riskCooldownMs);
            const error = new Error(value?.message || "接口提示访问过于频繁，请稍后再试。");
            error.riskControl = true;
            throw error;
          }
          const fetchedAt = now();
          if (value?.code === 0 && version === generation) {
            remember(key, { value, fetchedAt, expiresAt: fetchedAt + settings.cacheTtlMs });
          }
          return { value, cached: false, fetchedAt };
        } catch (error) {
          if (isRiskResponse(error)) {
            extendCooldown(settings.riskCooldownMs);
            error.riskControl = true;
            throw error;
          }
          if (attempt >= settings.maximumRetries || !isTransientError(error)) throw error;
          const backoff = settings.retryBaseMs * (2 ** attempt)
            + Math.floor(random() * settings.intervalJitterMs);
          await delay(backoff, signal);
        }
      }
      throw new Error("候选请求重试次数已用尽。");
    }

    return {
      settings: { ...settings },
      beginBatch,
      endBatch,
      request,
      finishSearch,
      clearCache,
      extendCooldown,
      remainingCooldownMs,
      cacheSize: () => cache.size
    };
  }

  return { DEFAULTS, cacheKey, isRiskResponse, isTransientError, createSearchRequestGuard };
});

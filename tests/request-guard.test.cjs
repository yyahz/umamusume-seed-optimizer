const test = require("node:test");
const assert = require("node:assert/strict");

const requestGuard = require("../request-guard.js");

function fakeClockOptions(overrides = {}) {
  let clock = 0;
  const delays = [];
  return {
    options: {
      now: () => clock,
      sleep: async (milliseconds) => {
        delays.push(milliseconds);
        clock += milliseconds;
      },
      random: () => 0.5,
      ...overrides
    },
    delays,
    advance(milliseconds) { clock += milliseconds; }
  };
}

test("serializes candidate requests with jittered pacing and caches identical payloads", async () => {
  const clock = fakeClockOptions();
  const guard = requestGuard.createSearchRequestGuard(clock.options);
  let calls = 0;
  const operation = async () => {
    calls += 1;
    return { code: 0, data: { records: [] } };
  };

  const first = await guard.request({ page: 1 }, operation);
  const cached = await guard.request({ page: 1 }, operation);
  const second = await guard.request({ page: 2 }, operation);

  assert.equal(first.cached, false);
  assert.equal(cached.cached, true);
  assert.equal(first.fetchedAt, 0);
  assert.equal(cached.fetchedAt, first.fetchedAt);
  assert.equal(second.cached, false);
  assert.equal(second.fetchedAt, 425);
  assert.equal(calls, 2);
  assert.deepEqual(clock.delays, [425]);
});

test("keeps candidate cache for five minutes and supports an explicit clear", async () => {
  const clock = fakeClockOptions({ minimumIntervalMs: 0, intervalJitterMs: 0 });
  const guard = requestGuard.createSearchRequestGuard(clock.options);
  let calls = 0;
  const operation = async () => ({ code: 0, data: { call: ++calls } });

  await guard.request({ page: 1 }, operation);
  clock.advance(299_999);
  assert.equal((await guard.request({ page: 1 }, operation)).cached, true);
  guard.clearCache();
  assert.equal((await guard.request({ page: 1 }, operation)).cached, false);
  assert.equal(calls, 2);
  assert.equal(requestGuard.DEFAULTS.cacheTtlMs, 300_000);
});

test("one idle cleanup timer expires staggered pages and is cancelled on clear", async (t) => {
  const clock = fakeClockOptions();
  const timers = new Set();
  t.mock.method(globalThis, "setTimeout", (callback, delay) => {
    const timer = { callback, at: clock.options.now() + delay };
    timers.add(timer);
    return timer;
  });
  t.mock.method(globalThis, "clearTimeout", timer => timers.delete(timer));
  function fireAt(time) {
    assert.equal(timers.size, 1);
    const [timer] = timers;
    assert.equal(timer.at, time);
    timers.delete(timer);
    clock.advance(time - clock.options.now());
    timer.callback();
  }

  const guard = requestGuard.createSearchRequestGuard(clock.options);
  const operation = async () => ({ code: 0 });
  await guard.request({ page: 1 }, operation);
  clock.advance(1_000);
  await guard.request({ page: 2 }, operation);
  fireAt(300_000);
  assert.equal(guard.cacheSize(), 1);
  fireAt(301_000);
  assert.equal(guard.cacheSize(), 0);
  assert.equal(timers.size, 0);
  await guard.request({ page: 3 }, operation);
  assert.equal(timers.size, 1);
  guard.clearCache();
  assert.equal(timers.size, 0);
});

test("a new request drops all stale pages even if the browser has delayed the timer", async () => {
  const clock = fakeClockOptions();
  const guard = requestGuard.createSearchRequestGuard(clock.options);
  const operation = async () => ({ code: 0 });
  await guard.request({ page: 1 }, operation);
  await guard.request({ page: 2 }, operation);
  clock.advance(300_000);
  await guard.request({ page: 3 }, operation);
  assert.equal(guard.cacheSize(), 1);
  assert.equal((await guard.request({ page: 1 }, operation)).cached, false);
});

test("candidate cache holds one full 267-page search and evicts the oldest page first", async () => {
  const clock = fakeClockOptions();
  const guard = requestGuard.createSearchRequestGuard(clock.options);
  const operation = async () => ({ code: 0 });
  for (let page = 1; page <= 267; ++page) await guard.request({ page }, operation);
  assert.equal(guard.cacheSize(), 267);
  assert.equal((await guard.request({ page: 1 }, operation)).cached, true);
  await guard.request({ page: 268 }, operation);
  assert.equal(guard.cacheSize(), 267);
  assert.equal((await guard.request({ page: 2 }, operation)).cached, true);
  assert.equal((await guard.request({ page: 1 }, operation)).cached, false);
});

test("retries transient failures with exponential backoff at most twice", async () => {
  const clock = fakeClockOptions({
    minimumIntervalMs: 0,
    intervalJitterMs: 0,
    retryBaseMs: 100,
    random: () => 0
  });
  const guard = requestGuard.createSearchRequestGuard(clock.options);
  let calls = 0;

  const result = await guard.request({ page: 1 }, async () => {
    calls += 1;
    if (calls < 3) {
      const error = new Error("temporary server failure");
      error.status = 503;
      throw error;
    }
    return { code: 0, data: {} };
  });

  assert.equal(result.value.code, 0);
  assert.equal(calls, 3);
  assert.deepEqual(clock.delays, [100, 200]);
});

test("stops immediately and applies a long cooldown on HTTP rate limiting", async () => {
  const clock = fakeClockOptions();
  const guard = requestGuard.createSearchRequestGuard(clock.options);
  let calls = 0;

  await assert.rejects(
    guard.request({ page: 1 }, async () => {
      calls += 1;
      const error = new Error("too many requests");
      error.status = 429;
      throw error;
    }),
    (error) => error.riskControl === true
  );

  assert.equal(calls, 1);
  assert.equal(guard.remainingCooldownMs(), 60_000);
});

test("treats an explicit frequent-access API message as risk control", async () => {
  const clock = fakeClockOptions();
  const guard = requestGuard.createSearchRequestGuard(clock.options);

  await assert.rejects(
    guard.request({ page: 1 }, async () => ({ code: -412, message: "请求过于频繁，请稍后再试" })),
    (error) => error.riskControl === true
  );
  assert.equal(guard.remainingCooldownMs(), 60_000);
});

test("provides a two-second cooldown for explicitly large searches", () => {
  const clock = fakeClockOptions();
  const guard = requestGuard.createSearchRequestGuard(clock.options);

  assert.equal(guard.finishSearch(), 2_000);
  clock.advance(1_250);
  assert.equal(guard.remainingCooldownMs(), 750);
});

test("manual stop interrupts pacing and retry waits without sending the next request", async () => {
  for (const backoff of [true, false]) {
    const controller = new AbortController();
    let waiting;
    const sleeping = new Promise(resolve => { waiting = resolve; });
    const guard = requestGuard.createSearchRequestGuard(fakeClockOptions({
      sleep() { waiting(); return new Promise(() => {}); }
    }).options);
    if (!backoff) await guard.request({}, async () => ({ code: 0 }));
    let attempts = 0;
    const pending = guard.request({ page: 2 }, async () => {
      attempts++;
      throw new Error("Failed to fetch");
    }, controller.signal);
    await sleeping;
    controller.abort();
    await assert.rejects(pending, { name: "AbortError" });
    assert.equal(attempts, Number(backoff));
    assert.equal(guard.remainingCooldownMs(), 0);
  }
});

function searchFixture() {
  const clock = fakeClockOptions({ minimumIntervalMs: 0, intervalJitterMs: 0 });
  const guard = requestGuard.createSearchRequestGuard(clock.options);
  async function search(name, count, latency = 0) {
    const misses = [];
    guard.beginBatch();
    try {
      for (let page = 1; page <= count; page++) {
        await guard.request({ name, page }, async () => {
          clock.advance(latency);
          misses.push(page);
          return { code: 0 };
        });
      }
    } finally {
      guard.endBatch();
    }
    assert.ok(guard.cacheSize() <= 267);
    return misses;
  }
  return { ...clock, guard, search };
}

test("switching searches only refetches displaced pages, even with a full cache", async () => {
  for (const [a, b] of [[239, 28], [239, 29], [239, 61], [239, 120], [267, 1], [267, 266]]) {
    const { search } = searchFixture();
    await search("a", a, 550);
    await search("b", b, 550);
    assert.deepEqual(await search("a", a, 550), Array.from({ length: a + b - 267 }, (_, i) => i + 1));
    assert.deepEqual(await search("a", a), []);
  }
});

test("slow searches allow a brief repeat without renewing old hits", async () => {
  const { search, advance, guard } = searchFixture();
  await search("a", 267, 1200);
  advance(59_999);
  assert.deepEqual(await search("a", 267), []);
  const first = await guard.request({ name: "a", page: 1 }, assert.fail);
  assert.equal(first.fetchedAt, 1200);
  advance(1);
  assert.equal((await search("a", 267)).length, 67);
});

test("a very slow search drops pages over ten minutes old but protects other hits during refill", async () => {
  const { search, guard } = searchFixture();
  await search("a", 267, 2500);
  assert.equal(guard.cacheSize(), 240);
  assert.equal((await search("a", 267, 2500)).length, 27);
  // During the 67.5s refill, older hits crossed their deadlines. They cannot be reused again.
  assert.equal(guard.cacheSize(), 27 + 93);
});

test("a hit promotes its page for eviction but expiry still follows the original fetch", async () => {
  const { search, advance, guard } = searchFixture();
  await search("a", 1);
  advance(1000);
  await search("b", 266);
  await search("a", 1);
  await search("c", 1);
  assert.deepEqual(await search("a", 1), []);
  advance(299_000);
  guard.beginBatch();
  assert.equal(guard.cacheSize(), 266);
  guard.endBatch();
  assert.deepEqual(await search("a", 1), [1]);
});

test("clearing the cache discards old pages, staged pages and late responses", async () => {
  const { search, guard } = searchFixture();
  await search("a", 1);
  guard.beginBatch();
  await guard.request({ page: 2 }, async () => ({ code: 0 }));
  await guard.request({ page: 3 }, async () => {
    guard.clearCache();
    return { code: 0 };
  });
  guard.endBatch();
  assert.equal(guard.cacheSize(), 0);
  assert.deepEqual(await search("a", 1), [1]);
});

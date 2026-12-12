import assert from "node:assert/strict";
import test from "node:test";
import { createWorkQueue } from "../src/work-queue.mjs";

test("full queues reject immediately and transfer the slot in order after failure", async () => {
  const run = createWorkQueue({ concurrency: 1, maxWaiting: 2, maxWaitMs: 1000 });
  const gate = Promise.withResolvers();
  const events = [];
  const busy = () => "busy";
  const first = run(() => gate.promise, busy);
  const second = run(() => { events.push(2); throw new Error("failed"); }, busy);
  const third = run(() => events.push(3), busy);
  assert.equal(await run(() => events.push(4), busy), "busy");
  assert.deepEqual(events, []);
  gate.resolve();
  await first;
  await assert.rejects(second, /failed/u);
  await third;
  assert.deepEqual(events, [2, 3]);
});

test("expired work cannot run later or occupy queue capacity", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const run = createWorkQueue({ concurrency: 1, maxWaiting: 1, maxWaitMs: 3000 });
  const gate = Promise.withResolvers();
  const first = run(() => gate.promise, assert.fail);
  const expired = run(() => assert.fail("expired"), () => "busy");
  t.mock.timers.tick(3000);
  assert.equal(await expired, "busy");
  const current = run(() => "current", assert.fail);
  gate.resolve();
  await first;
  assert.equal(await current, "current");
});

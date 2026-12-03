import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { cachedUrl, createUrlBatcher } from "../lazy-media.js";

it('shares in-flight URLs only within the same resolver identity and revision', async () => {
  const a = () => {}, b = () => {};
  let calls = 0;
  const load = async () => `url-${++calls}`;
  assert.deepEqual(await Promise.all([cachedUrl('file:1', load, a), cachedUrl('file:1', load, a)]), ['url-1', 'url-1']);
  assert.equal(await cachedUrl('file:1', load, b), 'url-2');
  assert.equal(await cachedUrl('file:2', load, a), 'url-3');
});

it('evicts failed and old entries and bounds retained URLs', async () => {
  const scope = {};
  assert.equal(await cachedUrl('failed', () => Promise.reject(Error('offline')), scope), null);
  assert.equal(await cachedUrl('failed', async () => 'recovered', scope), 'recovered');
  await cachedUrl('old', async () => 'old-url', scope);
  for (let i = 0; i < 512; i++) await cachedUrl(`file-${i}`, async () => 'url', scope);
  assert.equal(await cachedUrl('old', async () => 'new-url', scope), 'new-url');
});

it('refreshes a signed URL before its one-hour expiry', async t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const scope = {};
  assert.equal(await cachedUrl('file', async () => 'first', scope), 'first');
  now += 51 * 60 * 1000;
  assert.equal(await cachedUrl('file', async () => 'refreshed', scope), 'refreshed');
});

describe("createUrlBatcher", () => {
  it('shares a lookup after its batch has left and recovers from synchronous throws', async () => {
    let finish;
    let calls = 0;
    const lookup = createUrlBatcher(() => { calls++; return new Promise(resolve => { finish = resolve; }); }, { delay: 1 });
    const first = lookup('a', 'tile');
    await new Promise(resolve => setTimeout(resolve, 10));
    const second = lookup('a', 'tile');
    assert.equal(first, second);
    finish({ a: 'url' });
    assert.deepEqual(await Promise.all([first, second]), ['url', 'url']);
    assert.equal(calls, 1);
    const broken = createUrlBatcher(() => { throw Error('offline'); }, { delay: 1 });
    assert.equal(await broken('a', 'tile'), null);
  });
  it("coalesces lookups of the same tick into one request and dedupes ids", async () => {
    const calls = [];
    const lookup = createUrlBatcher(async (ids, variant) => {
      calls.push({ ids, variant });
      return Object.fromEntries(ids.map((id) => [id, `url-${id}`]));
    }, { delay: 1 });
    const urls = await Promise.all([lookup("a", "tile"), lookup("b", "tile"), lookup("a", "tile"), lookup("c", "card")]);
    assert.deepEqual(urls, ["url-a", "url-b", "url-a", "url-c"]);
    assert.equal(calls.length, 2);
    assert.deepEqual(calls.find((c) => c.variant === "tile").ids, ["a", "b"]);
  });

  it("splits into chunks and resolves null when the request fails", async () => {
    const sizes = [];
    const lookup = createUrlBatcher(async (ids) => {
      sizes.push(ids.length);
      throw new Error("down");
    }, { delay: 1, size: 2 });
    const urls = await Promise.all(["a", "b", "c"].map((id) => lookup(id, "tile")));
    assert.deepEqual(urls, [null, null, null]);
    assert.deepEqual(sizes, [2, 1]);
  });
});

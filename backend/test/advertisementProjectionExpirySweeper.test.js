import test from "node:test";
import assert from "node:assert/strict";
import { runAdvertisementProjectionExpirySweep } from "../src/services/advertisementProjectionExpirySweeper.js";

function createDb(records) {
  const deleted = [];
  return {
    deleted,
    collection(name) {
      return {
        where(field, operator, value) {
          assert.equal(name, "advertisementDeliveryProjections");
          assert.equal(field, "endAt");
          assert.equal(operator, "<=");
          return {
            orderBy(orderField, direction) {
              assert.equal(orderField, "endAt");
              assert.equal(direction, "asc");
              return {
                limit(pageSize) {
                  return {
                    async get() {
                      const docs = [...records.entries()]
                        .filter(([, data]) => data.endAt <= value)
                        .sort((a, b) => a[1].endAt - b[1].endAt)
                        .slice(0, pageSize)
                        .map(([id, data]) => ({ id, ref: { id }, data: () => data }));
                      return { empty: docs.length === 0, size: docs.length, docs };
                    },
                  };
                },
              };
            },
          };
        },
      };
    },
    batch() {
      const refs = [];
      return {
        delete(ref) { refs.push(ref); },
        async commit() {
          for (const ref of refs) {
            records.delete(ref.id);
            deleted.push(ref.id);
          }
        },
      };
    },
  };
}

test("expiry sweep removes only projections at or before the expiry boundary", async () => {
  const now = new Date("2026-12-13T20:00:00.000Z");
  const records = new Map([
    ["past", { endAt: new Date("2026-12-13T19:59:59.000Z") }],
    ["boundary", { endAt: now }],
    ["future", { endAt: new Date("2026-12-13T20:00:01.000Z") }],
  ]);
  const db = createDb(records);

  const result = await runAdvertisementProjectionExpirySweep({ db, now });

  assert.deepEqual(result, { skipped: false, removed: 2, pages: 1 });
  assert.deepEqual(db.deleted.sort(), ["boundary", "past"]);
  assert.equal(records.has("future"), true);
});

test("expiry sweep drains multiple bounded pages without deleting canonical campaigns", async () => {
  const now = new Date("2026-12-13T20:00:00.000Z");
  const records = new Map(Array.from({ length: 5 }, (_, index) => [
    `expired-${index}`,
    { endAt: new Date(now.getTime() - index - 1) },
  ]));
  const db = createDb(records);

  const result = await runAdvertisementProjectionExpirySweep({ db, now, pageSize: 2, maxPages: 5 });

  assert.deepEqual(result, { skipped: false, removed: 5, pages: 3 });
  assert.equal(records.size, 0);
  assert.equal(db.deleted.length, 5);
});

test("expiry sweep respects its page safety cap and leaves remaining work for the next run", async () => {
  const now = new Date("2026-12-13T20:00:00.000Z");
  const records = new Map(Array.from({ length: 5 }, (_, index) => [
    `expired-${index}`,
    { endAt: new Date(now.getTime() - index - 1) },
  ]));
  const result = await runAdvertisementProjectionExpirySweep({ db: createDb(records), now, pageSize: 2, maxPages: 1 });

  assert.deepEqual(result, { skipped: false, removed: 2, pages: 1 });
  assert.equal(records.size, 3);
});

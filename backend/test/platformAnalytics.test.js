import test from "node:test";
import assert from "node:assert/strict";
import { generatePlatformAnalytics } from "../src/services/platformAnalytics.js";

const counts = {
  "users|": 100,
  "users|lastLogin>=": 8,
  "users|premium==true": 20,
  "users|creatorVerified==true": 12,
  "users|creatorEconomy.premiumQualified==true": 7,
  "posts|": 50,
  "posts|type==video": 10,
  "posts|type==story": 15,
  "enterpriseCampaigns|status==active": 2,
  "marketplaceListings|": 35,
  "marketplaceOrders|status==completed": 4,
};
const sums = {
  users: 2500,
  enterpriseCampaigns: 10000,
  marketplaceOrders: 8000,
};

function makeDb() {
  const calls = { count: [], aggregate: [], fullReads: 0 };
  const db = {
    collection(name) {
      const filters = [];
      const query = {
        where(field, operator, value) {
          const next = [...filters, [field, operator, value]];
          return makeQuery(name, next);
        },
        count() {
          return {
            get: async () => {
              calls.count.push({ collection: name, filters: [...filters] });
              const key = `${name}|${filters.map(([field, op, value]) => `${field}${op}${value === true ? "true" : value}`).join(",")}`;
              return { data: () => ({ count: filters.some(([field]) => field === "lastLogin") ? 8 : (counts[key] ?? 0) }) };
            },
          };
        },
        aggregate(fields) {
          return {
            get: async () => {
              calls.aggregate.push({ collection: name, fields });
              return { data: () => ({ total: sums[name] ?? 0 }) };
            },
          };
        },
        get: async () => {
          calls.fullReads += 1;
          throw new Error("Full collection reads are forbidden in analytics.");
        },
      };
      function makeQuery(collectionName, nextFilters) {
        return {
          where(field, operator, value) {
            return makeQuery(collectionName, [...nextFilters, [field, operator, value]]);
          },
          count() {
            return {
              get: async () => {
                calls.count.push({ collection: collectionName, filters: [...nextFilters] });
                const key = `${collectionName}|${nextFilters.map(([field, op, value]) => `${field}${op}${value === true ? "true" : value}`).join(",")}`;
                return { data: () => ({ count: nextFilters.some(([field]) => field === "lastLogin") ? 8 : (counts[key] ?? 0) }) };
              },
            };
          },
          aggregate(fields) {
            return {
              get: async () => {
                calls.aggregate.push({ collection: collectionName, fields });
                return { data: () => ({ total: sums[collectionName] ?? 0 }) };
              },
            };
          },
          get: async () => {
            calls.fullReads += 1;
            throw new Error("Full collection reads are forbidden in analytics.");
          },
        };
      }
      return query;
    },
  };
  return { db, calls };
}

test("platform analytics uses aggregation queries and never downloads collection documents", async () => {
  const { db, calls } = makeDb();
  const now = new Date("2026-12-11T12:00:00.000Z");
  const report = await generatePlatformAnalytics({ db, now });

  assert.equal(calls.fullReads, 0);
  assert.equal(calls.count.length, 11);
  assert.equal(calls.aggregate.length, 3);
  assert.equal(report.totalUsers, 100);
  assert.equal(report.activeUsers, 8);
  assert.equal(report.verifiedCreators, 12);
  assert.equal(report.premiumCreators, 7);
  assert.equal(report.totalPosts, 50);
  assert.equal(report.totalVideos, 10);
  assert.equal(report.totalStories, 15);
  assert.equal(report.averageEngagement, 25);
  assert.equal(report.communityHealth, "Good");
  assert.equal(report.activeEnterpriseCampaigns, 2);
  assert.equal(report.totalEnterpriseCampaignBudget, 10000);
  assert.equal(report.totalMarketplaceListings, 35);
  assert.equal(report.completedMarketplaceOrders, 4);
  assert.equal(report.marketplaceRevenue, 8000);
  assert.equal(report.generatedAt, now);
  assert.equal(Object.hasOwn(report, "averageFollowers"), false);
});

test("platform analytics rejects an invalid timestamp", async () => {
  const { db } = makeDb();
  await assert.rejects(
    generatePlatformAnalytics({ db, now: "not-a-date" }),
    /valid analytics timestamp/
  );
});

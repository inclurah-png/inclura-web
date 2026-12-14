import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { once } from "node:events";
import { createAdvertisementsRouter } from "../src/routes/advertisementsRoutes.js";

function fixture() {
  const preferences = new Map();
  const authService = {
    verifyIdToken: async () => ({ uid: "member-1", email_verified: true, firebase: { sign_in_provider: "password" } }),
    getUser: async () => ({ disabled: false }),
  };
  const db = {
    collection(name) {
      return {
        doc(id) {
          const key = name + "/" + id;
          return {
            async get() {
              if (name === "users") return { exists: true, data: () => ({ status: "active" }) };
              return { exists: preferences.has(key), data: () => preferences.get(key) || {} };
            },
            async set(value, options = {}) {
              preferences.set(key, options.merge ? { ...(preferences.get(key) || {}), ...value } : value);
            },
            collection() { throw new Error("Unexpected nested collection access"); },
          };
        },
      };
    },
  };
  const router = createAdvertisementsRouter({
    authProvider: () => authService,
    firestoreProvider: () => db,
  });
  return { router, preferences };
}

async function withServer(router, callback) {
  const app = express();
  app.use(express.json());
  app.use("/api/advertisements", router);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    await callback("http://127.0.0.1:" + server.address().port + "/api/advertisements");
  } finally {
    server.close();
    await once(server, "close");
  }
}

test("member sponsored-post preference defaults to allowed and can be switched off", async () => {
  const { router, preferences } = fixture();
  await withServer(router, async (base) => {
    const headers = { Authorization: "Bearer member-token", "Content-Type": "application/json" };
    let response = await fetch(base + "/preferences", { headers });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).allowSponsored, true);

    response = await fetch(base + "/preferences", {
      method: "POST", headers, body: JSON.stringify({ allowSponsored: false }),
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).allowSponsored, false);
    assert.equal(preferences.get("adUserPreferences/member-1").allowSponsored, false);

    response = await fetch(base + "/preferences", { headers });
    assert.equal((await response.json()).allowSponsored, false);

    response = await fetch(base + "/feed", { headers });
    const feed = await response.json();
    assert.equal(response.status, 200);
    assert.deepEqual(feed.advertisements, []);
    assert.equal(feed.deliverySource, "member_preference");
  });
});

test("member sponsored-post preference rejects non-boolean values", async () => {
  const { router } = fixture();
  await withServer(router, async (base) => {
    const response = await fetch(base + "/preferences", {
      method: "POST",
      headers: { Authorization: "Bearer member-token", "Content-Type": "application/json" },
      body: JSON.stringify({ allowSponsored: "no" }),
    });
    assert.equal(response.status, 400);
  });
});

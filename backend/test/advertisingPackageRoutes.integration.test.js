import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { once } from "node:events";
import advertisingPackageRoutes from "../src/routes/advertisingPackageRoutes.js";

let server;
let baseUrl;

test.before(async () => {
  const app = express();
  app.use(express.json());
  app.use("/api/advertising/packages", advertisingPackageRoutes);
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  baseUrl = `http://127.0.0.1:${address.port}/api/advertising/packages`;
});

test.after(async () => {
  if (server?.listening) {
    server.close();
    await once(server, "close");
  }
});

test("receipt HTTP route rejects unauthenticated requests before reading payment records", async () => {
  const response = await fetch(`${baseUrl}/receipt/CAMPAIGN_12345`);
  assert.equal(response.status, 401);
  const body = await response.json();
  assert.equal(body.success, false);
  assert.match(body.message, /valid Inclura session/i);
});

test("payment recovery HTTP route rejects unauthenticated requests before contacting Flutterwave", async () => {
  const response = await fetch(`${baseUrl}/recover`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ campaignId: "CAMPAIGN_12345", packageId: "small", txRef: "INCLURA_CHECKOUT_12345" }),
  });
  assert.equal(response.status, 401);
  const body = await response.json();
  assert.equal(body.success, false);
  assert.match(body.message, /valid Inclura session/i);
});

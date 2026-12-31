"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { ShopifyAdmin } = require("../lib/shopify-admin");

test("retries confirmed Shopify throttles", async () => {
  const originalFetch = global.fetch;
  const originalWarn = console.warn;
  let calls = 0;
  console.warn = () => {};
  global.fetch = async () => {
    calls += 1;
    if (calls === 1) {
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        json: async () => ({ errors: [{ message: "Throttled", extensions: { code: "THROTTLED" } }] }),
      };
    }
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: { shop: { name: "Example" } } }) };
  };
  try {
    const admin = new ShopifyAdmin({ shop: "throttle-test.myshopify.com", token: "test-token", throttleBaseDelayMs: 0 });
    const data = await admin.graphql("query Shop { shop { name } }");
    assert.equal(data.shop.name, "Example");
    assert.equal(calls, 2);
  } finally {
    global.fetch = originalFetch;
    console.warn = originalWarn;
  }
});

test("does not retry ambiguous Shopify mutation failures", async () => {
  const originalFetch = global.fetch;
  const originalError = console.error;
  let calls = 0;
  console.error = () => {};
  global.fetch = async () => {
    calls += 1;
    return { ok: false, status: 500, headers: { get: () => null }, json: async () => ({ error: "server error" }) };
  };
  try {
    const admin = new ShopifyAdmin({ shop: "failure-test.myshopify.com", token: "test-token", throttleBaseDelayMs: 0 });
    await assert.rejects(() => admin.graphql("mutation FileCreate { fileCreate(files: []) { files { id } } }"));
    assert.equal(calls, 1);
  } finally {
    global.fetch = originalFetch;
    console.error = originalError;
  }
});

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");

const { createRuntimeServer } = require("../server");

async function request(server, method, pathname) {
  const address = server.address();
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port: address.port, method, path: pathname }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => { body += chunk; });
      res.on("end", () => resolve({ status: res.statusCode, body }));
    });
    req.on("error", reject);
    req.end();
  });
}

async function withServer(options, callback) {
  const server = createRuntimeServer(options);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await callback(server);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test("runtime exposes health without credentials and rejects former admin sync routes", async () => {
  await withServer({ devHarness: false }, async (server) => {
    const health = await request(server, "GET", "/");
    assert.equal(health.status, 200);
    assert.equal(JSON.parse(health.body).mode, "storefront-runtime");

    for (const [method, pathname] of [
      ["POST", "/api/shopify/sync-api"],
      ["POST", "/api/shopify/personalization/sync-api"],
      ["POST", "/api/shopify/customize-variants/sync-api"],
      ["GET", "/api/shopify/personalization/status"],
      ["GET", "/api/admin/status"],
    ]) {
      const response = await request(server, method, pathname);
      assert.equal(response.status, 404, `${method} ${pathname}`);
    }
  });
});

test("demo endpoints are disabled unless CUSTOMIZER_DEV_HARNESS is enabled", async () => {
  await withServer({ devHarness: false }, async (server) => {
    assert.equal((await request(server, "GET", "/customizer.html")).status, 404);
    assert.equal((await request(server, "POST", "/api/custom-form")).status, 404);
  });

  await withServer({ devHarness: true }, async (server) => {
    assert.notEqual((await request(server, "GET", "/customizer.html")).status, 404);
  });
});

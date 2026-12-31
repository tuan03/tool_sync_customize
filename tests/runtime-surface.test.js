"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const crypto = require("node:crypto");

Object.assign(process.env, {
  SHOPIFY_SHOP: "test.myshopify.com",
  SHOPIFY_ACCESS_TOKEN: "test-token",
  SHOPIFY_CLIENT_SECRET: "proxy-test",
  SHOPIFY_PROXY_ENABLED: "0",
  CUSTOMIZER_UPLOAD_SECRET: "upload-test",
  CUSTOMIZER_PREVIEW_SECRET: "preview-test",
  CUSTOMIZER_CRON_SECRET: "cron-test",
  CUSTOMIZER_ADMIN_SECRET: "old-sync-test",
});
const { createRuntimeServer } = require("../server");
const { ShopifyAdmin } = require("../lib/shopify-admin");

async function request(server, method, pathname, token, payload) {
  const address = server.address();
  const headers = token ? { authorization: "Bearer " + token } : {};
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port: address.port, method, path: pathname, headers }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => { body += chunk; });
      res.on("end", () => resolve({ status: res.statusCode, body }));
    });
    req.on("error", reject);
    req.end(JSON.stringify(payload));
  });
}

async function withServer(callback) {
  const server = createRuntimeServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await callback(server);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test("only the storefront runtime is served, even with the legacy admin token", async () => {
  await withServer(async (server) => {
    const health = await request(server, "GET", "/");
    assert.equal(health.status, 200);
    assert.deepEqual(JSON.parse(health.body), {
      ok: true, mode: "storefront-runtime", capabilities: ["upload", "production-preview", "cleanup"],
    });
    assert.equal((await request(server, "HEAD", "/")).status, 200);

    for (const [method, pathname] of [
      ["GET", "/admin.html"],
      ["GET", "/admin.js"],
      ["GET", "/admin.css"],
      ["GET", "/customizer.html"],
      ["GET", "/api/asset"],
      ["POST", "/api/custom-form"],
      ["POST", "/api/amazon/product-info-link"],
      ["POST", "/api/shopify/convert"],
      ["POST", "/api/shopify/sync"],
      ["POST", "/api/shopify/sync-api"],
      ["POST", "/api/shopify/personalization/preview"],
      ["POST", "/api/shopify/personalization/sync-api"],
      ["POST", "/api/shopify/customize-variants/preview"],
      ["POST", "/api/shopify/customize-variants/sync-api"],
      ["GET", "/api/shopify/personalization/status"],
      ["GET", "/api/admin/status"],
      ["GET", "/api/admin/shopify-access-diagnostics"],
    ]) {
      const response = await request(server, method, pathname, "old-sync-test");
      assert.equal(response.status, 404, `${method} ${pathname}`);
    }
  });
});

test("a dedicated preview secret takes precedence and the legacy key cannot sync, upload or clean up", async t => {
  const calls = t.mock.method(ShopifyAdmin.prototype, "graphql", () => assert.fail("Unexpected Shopify call"));
  t.mock.method(console, "warn", () => {});
  t.mock.method(console, "error", () => {});
  await withServer(async server => {
    for (const [method, path] of [
      ["POST", "/api/shopify/upload"],
      ["GET", "/production-preview?customization_id=abc"],
      ["GET", "/production-preview-data?order_id=123"],
      ["POST", "/api/shopify/cleanup"],
    ]) {
      const result = await request(server, method, path, "old-sync-test");
      assert.match(JSON.parse(result.body).error, /Unauthorized/);
    }
  });
  assert.equal(calls.mock.callCount(), 0);
});

test("stores without a dedicated preview secret retain legacy preview access only", async t => {
  const previous = process.env.CUSTOMIZER_PREVIEW_SECRET;
  process.env.CUSTOMIZER_PREVIEW_SECRET = "";
  t.after(() => { process.env.CUSTOMIZER_PREVIEW_SECRET = previous; });
  t.mock.method(console, "warn", () => {});
  t.mock.method(console, "error", () => {});
  const calls = t.mock.method(ShopifyAdmin.prototype, "graphql", async query => {
    assert.match(query, /query CustomizationOrder/);
    return { order: { id: "gid://shopify/Order/123", name: "#123", lineItems: { nodes: [] } } };
  });
  await withServer(async server => {
    const path = "/production-preview-data?order_id=123";
    const result = await request(server, "GET", path, "old-sync-test");
    assert.equal(result.status, 200);
    assert.equal(JSON.parse(result.body).order.name, "#123");
    assert.equal((await request(server, "POST", "/api/shopify/sync-api", "old-sync-test")).status, 404);
    for (const route of ["/api/shopify/upload", "/api/shopify/cleanup"]) {
      const denied = await request(server, "POST", route, "old-sync-test");
      assert.match(JSON.parse(denied.body).error, /Unauthorized/);
    }
    process.env.CUSTOMIZER_ADMIN_SECRET = "";
    t.after(() => { process.env.CUSTOMIZER_ADMIN_SECRET = "old-sync-test"; });
    const denied = await request(server, "GET", path, "old-sync-test");
    assert.match(JSON.parse(denied.body).error, /Unauthorized/);
  });
  assert.equal(calls.mock.callCount(), 1);
});

test("signed storefront uploads prepare and complete using only Shopify Files", async t => {
  const target = { url: "https://test.invalid/storage", resourceUrl: "https://test.invalid/photo", parameters: [] };
  const photo = { id: "file1", fileStatus: "READY", image: { url: "https://test.invalid/ready.png" } };
  t.mock.method(ShopifyAdmin.prototype, "graphql", async (query, variables) => {
    if (query.includes("stagedUploadsCreate")) {
      assert.equal(variables.input[0].resource, "IMAGE");
      return { stagedUploadsCreate: { stagedTargets: [target], userErrors: [] } };
    }
    if (query.includes("fileCreate")) {
      assert.equal(variables.files[0].originalSource, target.resourceUrl);
      return { fileCreate: { files: [photo], userErrors: [] } };
    }
    assert.match(query, /query File\(/);
    return { node: photo };
  });
  const params = "shop=test.myshopify.com";
  const signature = crypto.createHmac("sha256", "proxy-test").update(params).digest("hex");
  const path = "/api/shopify/proxy/upload?" + params + "&signature=" + signature;
  await withServer(async server => {
    const prepared = await request(server, "POST", path, null, { action: "prepare", mimeType: "image/png", fileSize: 32 });
    assert.equal(prepared.status, 200);
    const { upload } = JSON.parse(prepared.body);
    assert.match(upload.filename, /^amzcustom-order-.*\.png$/);
    const completed = await request(server, "POST", path, null, { ...upload, action: "complete" });
    assert.equal(completed.status, 200);
    assert.equal(JSON.parse(completed.body).file.url, photo.image.url);
  });
});

test("order previews read customization data from Shopify line items", async t => {
  const payload = { customizationId: "abc", previewModel: { layers: [{ type: "text", text: "Smith" }] } };
  const customAttributes = [
    { key: "_customization_id", value: "abc" },
    { key: "_customization_payload_count", value: "1" },
    { key: "_customization_payload_1", value: Buffer.from(JSON.stringify(payload)).toString("base64") },
    { key: "Name", value: "Smith" },
  ];
  const order = { name: "#123", lineItems: { nodes: [{ title: "Doormat", customAttributes }] } };
  t.mock.method(ShopifyAdmin.prototype, "graphql", async query => {
    assert.match(query, /query CustomizationOrder/);
    return { orders: { nodes: [order] } };
  });
  await withServer(async server => {
    const data = await request(server, "GET", "/production-preview-data?order_id=%23123", "preview-test");
    assert.equal(data.status, 200);
    const [item] = JSON.parse(data.body).items;
    assert.equal(item.customizationId, "abc");
    assert.deepEqual(item.customization.decodedPayload.previewModel, payload.previewModel);
    const html = await request(server, "GET", "/api/shopify/proxy/production-preview?customization_id=abc", "upload-test");
    assert.equal(html.status, 200);
    assert.match(html.body, /Smith/);
  });
});

test("customer file cleanup defaults to dry run", async t => {
  t.mock.method(ShopifyAdmin.prototype, "graphql", async (query, vars) => {
    assert.match(query, /query OrderAssets/);
    assert.equal(vars.query, "filename:amzcustom-order-*");
    return { files: { nodes: [{ id: "asset", createdAt: "2020-01-01" }] } };
  });
  await withServer(async server => {
    const result = await request(server, "POST", "/api/shopify/cleanup", "cron-test");
    assert.equal(result.status, 200);
    assert.equal(JSON.parse(result.body).dryRun, true);
  });
});

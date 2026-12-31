"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");
const { ShopifyAdmin } = require("../lib/shopify-admin");

const assets = path.resolve(__dirname, "../extensions/amazon-customizer/assets");
const config = {
  schemaVersion: 1,
  product: { previewSize: 400 },
  placements: [{ id: "caption", position: { x: 20, y: 160 }, dimension: { width: 360, height: 80 } }],
  textInputs: [{ id: "name", label: "Name", placementId: "caption", required: true, maxLength: 30, maxLines: 1 }],
  controlOrder: [{ type: "text", id: "name" }],
};

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", route => {
      const { pathname } = new URL(route.request().url());
      if (pathname === "/product") {
        return route.fulfill({ contentType: "text/html", body: `
          <script>window.Shopify = {routes: {root: "/"}}</script>
          <form action="/cart/add">
            <input name="id" value="123"><input name="quantity" value="2">
            <div class="amzcustom-root" data-amzcustom-root data-product-id="42"
                 data-variant-id="123" data-base-price="20" data-currency-code="USD"
                 data-upload-url="/apps/amazon-customizer/upload">
              <button type="button" class="amzcustom-open">Customize</button>
            </div>
          </form>` });
      }
      if (pathname === "/cart/add.js") return route.fulfill({ json: { sections: { "cart-icon-bubble": "" } } });
      errors.push("Unexpected request: " + pathname);
      return route.abort();
    });
    await page.goto("https://store.invalid/product");
    await page.locator("[data-amzcustom-root]").evaluate((el, data) => {
      el.dataset.config = JSON.stringify(data);
    }, config);
    await page.addStyleTag({ path: path.join(assets, "amazon-customizer.css") });
    await page.addScriptTag({ path: path.join(assets, "amazon-customizer.js") });
    await page.click(".amzcustom-open");
    await page.fill('[data-id="name"] input', "Linh");
    assert.equal(await page.textContent(".amzcustom-text-layer span"), "Linh");
    const [request] = await Promise.all([
      page.waitForRequest("**/cart/add.js"),
      page.click(".amzcustom-add"),
    ]);
    const [item] = request.postDataJSON().items;
    assert.equal(item.id, 123);
    assert.equal(item.quantity, 2);
    assert.equal(item.properties.Name, "Linh");
    const admin = new ShopifyAdmin({ shop: "store.invalid", token: "test" });
    const payload = admin.decodeCustomizationPayload(item.properties);
    assert.equal(payload.selections.texts.name, "Linh");
    assert.equal(payload.previewModel.layers[0].text, "Linh");
    const link = new URL(item.properties["Production preview"]);
    assert.equal(link.pathname, "/apps/amazon-customizer/production-preview");
    assert.equal(link.searchParams.get("customization_id"), payload.customizationId);
    assert.deepEqual(errors, []);
    console.log("Amazon theme customizer, cart and preview payload passed.");
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

"use strict";

const crypto = require("crypto");
const { loadEnv } = require("./env");
const { configureProxy } = require("./proxy");

loadEnv();
configureProxy();

const shopifyThrottleUntil = new Map();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));

async function waitForShopifyGate(shop) {
  const delay = (shopifyThrottleUntil.get(shop) || 0) - Date.now();
  if (delay > 0) await sleep(delay);
}

function deferShopifyGate(shop, delayMs) {
  shopifyThrottleUntil.set(shop, Math.max(shopifyThrottleUntil.get(shop) || 0, Date.now() + Math.max(0, delayMs)));
}

function retryAfterMs(response) {
  const seconds = Number(response?.headers?.get?.("retry-after"));
  return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : null;
}

function isGraphqlThrottled(errors) {
  return (Array.isArray(errors) ? errors : [errors]).some((error) =>
    String(error?.extensions?.code || "").toUpperCase() === "THROTTLED" || /throttl/i.test(String(error?.message || ""))
  );
}

function graphqlThrottleDelayMs(json, attempt, baseDelayMs) {
  const cost = json?.extensions?.cost || {};
  const status = cost.throttleStatus || {};
  const requested = Number(cost.requestedQueryCost ?? cost.actualQueryCost ?? 0);
  const available = Number(status.currentlyAvailable ?? 0);
  const restoreRate = Number(status.restoreRate ?? 0);
  if (restoreRate > 0 && requested > available) return Math.max(100, ((requested - available) / restoreRate) * 1000 + 100);
  return Math.min(20000, baseDelayMs * (2 ** attempt)) + Math.random() * Math.min(250, baseDelayMs);
}

class ShopifyAdmin {
  constructor(options = {}) {
    this.shop = String(options.shop || process.env.SHOPIFY_SHOP || "").replace(/^https?:\/\//, "").replace(/\/$/, "");
    this.token = options.token || process.env.SHOPIFY_ACCESS_TOKEN || "";
    this.version = options.version || process.env.SHOPIFY_API_VERSION || "2026-04";
    this.maxThrottleAttempts = Math.max(1, Math.min(8, Number(options.maxThrottleAttempts || process.env.SHOPIFY_THROTTLE_MAX_ATTEMPTS || 4)));
    this.throttleBaseDelayMs = Math.max(0, Number(options.throttleBaseDelayMs ?? process.env.SHOPIFY_THROTTLE_BASE_DELAY_MS ?? 1000));
    if (!this.shop || !this.token) throw new Error("SHOPIFY_SHOP and SHOPIFY_ACCESS_TOKEN are required.");
  }

  tokenFingerprint() {
    return {
      prefix: this.token.slice(0, 5),
      sha256: crypto.createHash("sha256").update(this.token).digest("hex").slice(0, 12),
    };
  }

  graphqlLogContext(query, errors = []) {
    const normalizedErrors = Array.isArray(errors) ? errors : [errors];
    const operation = String(query || "").match(/\b(query|mutation)\s+([A-Za-z0-9_]+)/);
    return {
      shop: this.shop,
      apiVersion: this.version,
      clientId: process.env.SHOPIFY_CLIENT_ID || "",
      token: this.tokenFingerprint(),
      operation: operation ? operation[2] : "anonymous",
      errorMessages: normalizedErrors.map((error) => error && (error.message || error.error || String(error))).filter(Boolean),
      errorCodes: [...new Set(normalizedErrors.map((error) => error && error.extensions && error.extensions.code).filter(Boolean))],
      errorPaths: normalizedErrors.map((error) => error && error.path).filter(Boolean),
    };
  }

  async graphql(query, variables = {}) {
    const startedAt = Date.now();
    for (let attempt = 0; attempt < this.maxThrottleAttempts; attempt += 1) {
      await waitForShopifyGate(this.shop);
      const response = await fetch(`https://${this.shop}/admin/api/${this.version}/graphql.json`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-shopify-access-token": this.token },
        body: JSON.stringify({ query, variables }),
      });
      const json = await response.json().catch(() => ({}));
      const throttled = response.status === 429 || isGraphqlThrottled(json.errors || []);
      if (throttled && attempt + 1 < this.maxThrottleAttempts) {
        const delayMs = retryAfterMs(response) ?? graphqlThrottleDelayMs(json, attempt, this.throttleBaseDelayMs);
        deferShopifyGate(this.shop, delayMs);
        console.warn("[ShopifyAdmin] throttle retry", {
          ...this.graphqlLogContext(query, json.errors || []),
          kind: response.status === 429 ? "http_429" : "graphql_throttled",
          attempt: attempt + 1,
          delayMs: Math.round(delayMs),
        });
        continue;
      }
      if (!response.ok || json.errors) {
        const errors = Array.isArray(json.errors) ? json.errors : json.errors ? [json.errors] : [json];
        console.error("[ShopifyAdmin] GraphQL request failed", {
          ...this.graphqlLogContext(query, errors),
          httpStatus: response.status,
          elapsedMs: Date.now() - startedAt,
          rawErrors: errors,
        });
        throw new Error(JSON.stringify(errors));
      }
      return json.data;
    }
    throw new Error("Shopify GraphQL throttle retry exhausted.");
  }

  async uploadBuffer(buffer, { filename, mimeType = "application/octet-stream", alt = "", contentType = "FILE" } = {}, apply = false) {
    if (!apply) return { dryRun: true, filename, mimeType, bytes: buffer.length, contentType };
    const startedAt = Date.now();
    const staged = await this.graphql(`mutation Stage($input: [StagedUploadInput!]!) { stagedUploadsCreate(input: $input) { stagedTargets { url resourceUrl parameters { name value } } userErrors { field message } } }`, {
      input: [{ filename, mimeType, resource: contentType === "IMAGE" ? "IMAGE" : "FILE", httpMethod: "POST", fileSize: String(buffer.length) }],
    });
    const stagePayload = staged.stagedUploadsCreate;
    if (stagePayload.userErrors.length) throw new Error(stagePayload.userErrors.map((item) => item.message).join("; "));
    const target = stagePayload.stagedTargets[0];
    const form = new FormData();
    for (const parameter of target.parameters) form.append(parameter.name, parameter.value);
    form.append("file", new Blob([buffer], { type: mimeType }), filename);
    const stagedCreatedAt = Date.now();
    const upload = await fetch(target.url, { method: "POST", body: form });
    if (!upload.ok) throw new Error(`Staged upload failed: HTTP ${upload.status}`);
    const stagedUploadedAt = Date.now();
    const created = await this.createFileFromUrl(target.resourceUrl, filename, alt, true, contentType);
    const file = await this.waitForFile(created.id);
    console.log("[Amazon Customizer][ShopifyAdmin] uploadBuffer", {
      filename,
      mimeType,
      bytes: buffer.length,
      stagedCreateMs: stagedCreatedAt - startedAt,
      uploadPostMs: stagedUploadedAt - stagedCreatedAt,
      waitReadyMs: Date.now() - stagedUploadedAt,
      totalMs: Date.now() - startedAt,
      fileId: file.id
    });
    return file;
  }

  async createStagedUploadTarget({ filename, mimeType = "application/octet-stream", contentType = "FILE", fileSize } = {}) {
    const staged = await this.graphql(`mutation Stage($input: [StagedUploadInput!]!) { stagedUploadsCreate(input: $input) { stagedTargets { url resourceUrl parameters { name value } } userErrors { field message } } }`, {
      input: [{ filename, mimeType, resource: contentType === "IMAGE" ? "IMAGE" : "FILE", httpMethod: "POST", fileSize: String(fileSize || 0) }],
    });
    const payload = staged.stagedUploadsCreate;
    if (payload.userErrors.length) throw new Error(payload.userErrors.map((item) => item.message).join("; "));
    return payload.stagedTargets[0];
  }

  async completeStagedUpload(resourceUrl, { filename, alt = "", contentType = "IMAGE" } = {}, waitUntilReady = true) {
    const created = await this.createFileFromUrl(resourceUrl, filename, alt, true, contentType);
    return waitUntilReady ? this.waitForFile(created.id) : created;
  }

  async createFileFromUrl(url, filename, alt, apply = false, contentType = "IMAGE") {
    const input = { originalSource: url, contentType, filename, alt };
    if (!apply) return { dryRun: true, input };
    const data = await this.graphql(`mutation FileCreate($files: [FileCreateInput!]!) { fileCreate(files: $files) { files { id fileStatus alt ... on MediaImage { image { url } } ... on GenericFile { url } } userErrors { field message } } }`, { files: [input] });
    const payload = data.fileCreate;
    if (payload.userErrors.length) throw new Error(payload.userErrors.map((item) => item.message).join("; "));
    return payload.files[0];
  }

  async findFileByFilename(filename) {
    const escaped = String(filename).replace(/["\\]/g, "");
    const data = await this.graphql(`query ExistingFile($query: String!) { files(first: 1, query: $query) { nodes { id fileStatus alt ... on MediaImage { image { url } } ... on GenericFile { url } } } }`, { query: `filename:${escaped}` });
    return data.files.nodes[0] || null;
  }

  async ensureFileFromUrl(url, filename, alt, apply = false, contentType = "IMAGE") {
    if (!apply) return { dryRun: true, input: { originalSource: url, contentType, filename, alt } };
    const existing = await this.findFileByFilename(filename);
    if (existing && existing.fileStatus === "READY") return { ...existing, reused: true };
    const created = await this.createFileFromUrl(url, filename, alt, true, contentType);
    return this.waitForFile(created.id);
  }

  async waitForFile(id, attempts = 15) {
    const startedAt = Date.now();
    for (let index = 0; index < attempts; index += 1) {
      const data = await this.graphql(`query File($id: ID!) { node(id: $id) { ... on File { id fileStatus alt } ... on MediaImage { image { url } } ... on GenericFile { url } } }`, { id });
      if (data.node && data.node.fileStatus === "READY") {
        console.log("[Amazon Customizer][ShopifyAdmin] waitForFile ready", {
          id,
          attemptsUsed: index + 1,
          elapsedMs: Date.now() - startedAt
        });
        return data.node;
      }
      if (data.node && data.node.fileStatus === "FAILED") throw new Error(`Shopify failed to process file ${id}`);
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    throw new Error(`Timed out waiting for Shopify file ${id}`);
  }

  async cleanupOrderFiles({ olderThanDays = 30, apply = false } = {}) {
    const cutoff = Date.now() - olderThanDays * 86400000;
    const data = await this.graphql(`query OrderAssets($query: String!) { files(first: 250, query: $query) { nodes { id createdAt alt ... on MediaImage { image { url } } ... on GenericFile { url } } } }`, { query: "filename:amzcustom-order-*" });
    const candidates = data.files.nodes.filter((file) => new Date(file.createdAt).getTime() < cutoff);
    if (!apply || !candidates.length) return { dryRun: !apply, cutoff: new Date(cutoff).toISOString(), candidates: candidates.map((file) => ({ id: file.id, createdAt: file.createdAt, url: (file.image && file.image.url) || file.url })) };
    const deleted = [];
    for (let index = 0; index < candidates.length; index += 25) {
      const ids = candidates.slice(index, index + 25).map((file) => file.id);
      const result = await this.graphql(`mutation DeleteFiles($ids: [ID!]!) { fileDelete(fileIds: $ids) { deletedFileIds userErrors { field message } } }`, { ids });
      if (result.fileDelete.userErrors.length) throw new Error(result.fileDelete.userErrors.map((item) => item.message).join("; "));
      deleted.push(...result.fileDelete.deletedFileIds);
    }
    return { dryRun: false, cutoff: new Date(cutoff).toISOString(), deleted };
  }

  decodeCustomizationPayload(attributes = {}) {
    const count = Number(attributes._customization_payload_count || 0);
    if (!count) return null;
    let joined = "";
    for (let index = 1; index <= count; index += 1) {
      joined += String(attributes[`_customization_payload_${index}`] || "");
    }
    if (!joined) return null;
    return JSON.parse(Buffer.from(joined, "base64").toString("utf8"));
  }

  visibleCustomizationProperties(attributes = {}) {
    return Object.entries(attributes)
      .filter(([key, value]) => {
        if (!value) return false;
        if (String(key || "").startsWith("_")) return false;
        return key !== "Production preview" && key !== "Original upload";
      })
      .map(([key, value]) => ({ key, value }));
  }

  customizationUploads(payload) {
    const images = payload?.selections?.images || {};
    return Object.entries(images).map(([id, image]) => ({
      id,
      url: image?.url || "",
      filename: image?.filename || ""
    })).filter((image) => image.url || image.filename);
  }

  compactCustomizationPayload(payload) {
    if (!payload || typeof payload !== "object") return null;
    return {
      customizationId: payload.customizationId || "",
      schemaVersion: payload.schemaVersion || 1,
      productId: payload.productId || "",
      variantId: payload.variantId || "",
      createdAt: payload.createdAt || "",
      previewModel: payload.previewModel || null,
      selections: {
        options: payload.selections?.options || {},
        texts: payload.selections?.texts || {},
        fonts: payload.selections?.fonts || {},
        colors: payload.selections?.colors || {},
        images: payload.selections?.images || {},
        imageTransforms: payload.selections?.imageTransforms || {},
        textTransforms: payload.selections?.textTransforms || {},
        placementOffsets: payload.selections?.placementOffsets || {}
      }
    };
  }

  presentationCustomization(attributes = {}, payload = null) {
    return {
      id: String(attributes._customization_id || ""),
      schemaVersion: Number(attributes._customization_schema || 1),
      payloadEncoding: String(attributes._customization_payload_encoding || ""),
      visibleProperties: this.visibleCustomizationProperties(attributes),
      uploads: this.customizationUploads(payload),
      decodedPayload: this.compactCustomizationPayload(payload)
    };
  }

  normalizeOrderRef(orderRef) {
    const raw = String(orderRef || "").trim();
    if (!raw) throw new Error("Missing order ID.");
    if (raw.startsWith("gid://")) return { gid: raw, searchName: null };
    if (/^\d+$/.test(raw)) return { gid: `gid://shopify/Order/${raw}`, searchName: null };
    const normalizedName = raw.startsWith("#") ? raw : `#${raw}`;
    return { gid: null, searchName: normalizedName };
  }

  async orderCustomizations(orderRef) {
    const normalized = this.normalizeOrderRef(orderRef);
    let orderNode = null;
    if (normalized.gid) {
      const data = await this.graphql(`query CustomizationOrder($id: ID!) {
        order(id: $id) {
          id
          name
          createdAt
          lineItems(first: 100) {
            nodes {
              id
              title
              variantTitle
              sku
              quantity
              customAttributes {
                key
                value
              }
            }
          }
        }
      }`, { id: normalized.gid });
      orderNode = data.order || null;
    } else {
      const data = await this.graphql(`query CustomizationOrderByName($query: String!) {
        orders(first: 1, query: $query, reverse: true, sortKey: CREATED_AT) {
          nodes {
            id
            name
            createdAt
            lineItems(first: 100) {
              nodes {
                id
                title
                variantTitle
                sku
                quantity
                customAttributes {
                  key
                  value
                }
              }
            }
          }
        }
      }`, { query: `name:${normalized.searchName}` });
      orderNode = data.orders?.nodes?.[0] || null;
    }
    if (!orderNode) return null;

    const items = [];
    for (const lineItem of orderNode.lineItems?.nodes || []) {
      const attributes = Object.fromEntries((lineItem.customAttributes || []).map((item) => [item.key, item.value]));
      const customizationId = String(attributes._customization_id || "");
      if (!customizationId) continue;
      const payload = this.decodeCustomizationPayload(attributes);
      if (!payload?.previewModel?.layers?.length) continue;
      items.push({
        order: {
          id: orderNode.id,
          name: orderNode.name,
          createdAt: orderNode.createdAt
        },
        lineItem: {
          id: lineItem.id,
          title: lineItem.title,
          variantTitle: lineItem.variantTitle || "",
          sku: lineItem.sku || "",
          quantity: lineItem.quantity
        },
        attributes,
        customizationId,
        payload,
        properties: this.visibleCustomizationProperties(attributes),
        uploads: this.customizationUploads(payload),
        presentation: this.presentationCustomization(attributes, payload)
      });
    }

    return {
      order: {
        id: orderNode.id,
        name: orderNode.name,
        createdAt: orderNode.createdAt
      },
      items
    };
  }

  async findCustomizationById(customizationId, { maxOrders = 250, pageSize = 50 } = {}) {
    const targetId = String(customizationId || "").trim();
    if (!targetId) throw new Error("Missing customization ID.");
    let after = null;
    let scanned = 0;
    while (scanned < maxOrders) {
      const first = Math.min(pageSize, maxOrders - scanned);
      const data = await this.graphql(`query CustomizationOrders($first: Int!, $after: String) {
        orders(first: $first, after: $after, reverse: true, sortKey: CREATED_AT) {
          pageInfo {
            hasNextPage
            endCursor
          }
          nodes {
            id
            name
            createdAt
            lineItems(first: 100) {
              nodes {
                id
                title
                variantTitle
                sku
                quantity
                customAttributes {
                  key
                  value
                }
              }
            }
          }
        }
      }`, { first, after });
      const orders = data.orders?.nodes || [];
      scanned += orders.length;
      for (const order of orders) {
        for (const lineItem of order.lineItems?.nodes || []) {
          const attributes = Object.fromEntries((lineItem.customAttributes || []).map((item) => [item.key, item.value]));
          if (String(attributes._customization_id || "") !== targetId) continue;
          return {
            order: {
              id: order.id,
              name: order.name,
              createdAt: order.createdAt
            },
            lineItem: {
              id: lineItem.id,
              title: lineItem.title,
              variantTitle: lineItem.variantTitle || "",
              sku: lineItem.sku || "",
              quantity: lineItem.quantity
            },
            attributes,
            payload: this.decodeCustomizationPayload(attributes),
            properties: this.visibleCustomizationProperties(attributes),
            presentation: this.presentationCustomization(attributes, this.decodeCustomizationPayload(attributes))
          };
        }
      }
      if (!data.orders?.pageInfo?.hasNextPage || !data.orders?.pageInfo?.endCursor) break;
      after = data.orders.pageInfo.endCursor;
    }
    return null;
  }
}

module.exports = { ShopifyAdmin };

"use strict";

const { ProxyAgent, setGlobalDispatcher } = require("undici");

function buildProxyUri() {
  const rawUrl = process.env.SHOPIFY_PROXY_URL || "";
  if (!rawUrl) throw new Error("SHOPIFY_PROXY_URL is required when SHOPIFY_PROXY_ENABLED=1.");
  const parsed = new URL(rawUrl);
  const username = process.env.SHOPIFY_PROXY_USERNAME || "";
  const password = process.env.SHOPIFY_PROXY_PASSWORD || "";
  if (username && !parsed.username) parsed.username = username;
  if (password && !parsed.password) parsed.password = password;
  return parsed.toString();
}

function configureProxy() {
  if (String(process.env.SHOPIFY_PROXY_ENABLED || "").trim() !== "1") return;
  try {
    setGlobalDispatcher(new ProxyAgent(buildProxyUri()));
  } catch (error) {
    console.warn("Shopify proxy is enabled but could not be configured:", error.message);
  }
}

module.exports = { configureProxy };

"use strict";

// Replay the captured customization forms in Playwright only. No requests leave the browser.
const fs = require("node:fs");
const path = require("node:path");

function decodeHtmlEntities(value) {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&#34;/g, '"')
    .replace(/&#x22;/gi, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function extractAppConfig(html, sourceInfo = {}) {
  const scripts =
    html.match(/<script\b[^>]*type=["']a-state["'][^>]*>[\s\S]*?<\/script>/gi) || [];

  for (const script of scripts) {
    if (!script.includes("gc:app-config")) continue;

    const bodyMatch = script.match(/>([\s\S]*?)<\/script>/i);
    if (!bodyMatch) continue;

    return JSON.parse(decodeHtmlEntities(bodyMatch[1].trim()));
  }

  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const titleText = title ? decodeHtmlEntities(title[1].replace(/\s+/g, " ").trim()) : "unknown";
  const details = [
    "Amazon gc:app-config state not found in HTML",
    sourceInfo.status ? `status=${sourceInfo.status}` : null,
    sourceInfo.url ? `url=${sourceInfo.url}` : null,
    `title=${titleText}`,
  ]
    .filter(Boolean)
    .join("; ");
  throw new Error(details);
}

function normalizeImage(image) {
  if (!image || !image.imageUrl) return null;
  return {
    url: image.imageUrl,
    width: image.dimension && image.dimension.width,
    height: image.dimension && image.dimension.height,
  };
}

function collectAssetsFromNode(node, assets) {
  if (!node || typeof node !== "object") return;

  if (node.baseImage && node.baseImage.imageUrl) assets.baseImages.push(normalizeImage(node.baseImage));
  if (node.maskImage && node.maskImage.imageUrl) assets.maskImages.push(normalizeImage(node.maskImage));

  for (const option of node.options || []) {
    if (option.overlayImage && option.overlayImage.imageUrl) {
      assets.overlays.push(normalizeImage(option.overlayImage));
    }
    if (option.thumbnailImage && option.thumbnailImage.imageUrl) {
      assets.thumbnails.push(normalizeImage(option.thumbnailImage));
    }
  }
}

function dedupeAssets(items) {
  const seen = new Set();
  return items.filter((item) => {
    if (!item || !item.url || seen.has(item.url)) return false;
    seen.add(item.url);
    return true;
  });
}

function fontSlug(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function collectFontUrlsFromHar(har) {
  const entries = har.log && har.log.entries ? har.log.entries : [];
  return entries
    .map((entry) => entry.request && entry.request.url)
    .filter((url) => /\.woff2?(?:\?|$)|\.ttf(?:\?|$)|\.otf(?:\?|$)/i.test(url || ""))
    .filter((url) => /gestalt-fonts/i.test(url));
}

function applyFontUrls(normalized, fontUrls) {
  if (!fontUrls || !fontUrls.length) return normalized;
  const bySlug = new Map();

  for (const url of fontUrls) {
    let name = "";
    try {
      name = path.basename(new URL(url).pathname);
    } catch {
      name = path.basename(url);
    }
    const slug = fontSlug(name.replace(/\.(woff2?|ttf|otf)$/i, "").replace(/-v\d+.*$/i, ""));
    if (slug) bySlug.set(slug, url);
  }

  for (const group of normalized.fontGroups) {
    for (const font of group.options) {
      if (font.fontUrl) continue;
      const url = bySlug.get(fontSlug(font.family));
      if (url) font.fontUrl = url;
    }
  }

  normalized.assets.fonts = dedupeAssets(
    normalized.fontGroups.flatMap((group) =>
      group.options.filter((font) => font.fontUrl).map((font) => ({ url: font.fontUrl, family: font.family }))
    )
  );
  return normalized;
}

function normalizeConfig(config, sourceUrl) {
  const previewSize = (config.preview && config.preview.previewSize) || 400;
  const result = {
    sourceUrl,
    product: {
      asin: config.asin,
      marketplaceId: config.marketplaceId,
      merchantId: config.merchantId,
      sku: config.sku,
      sellerConfigVersion: config.sellerConfigVersion,
      productImageUrl: config.productImageUrl,
      previewSize,
    },
    surfaces: [],
    optionGroups: [],
    textInputs: [],
    imageInputs: [],
    fontGroups: [],
    colorGroups: [],
    regexChoices: {},
    placements: [],
    conditionalRules: [],
    assets: {
      baseImages: [],
      maskImages: [],
      overlays: [],
      thumbnails: [],
      fonts: [],
      productImages: config.productImageUrl ? [{ url: config.productImageUrl }] : [],
    },
    componentPaths: {},
    componentParent: {},
    warnings: [],
    controlOrder: [],
    componentChildren: {},
    componentTypes: {},
  };

  const placementStack = [];
  const surfaceStack = [];
  const unresolvedRegexChoices = new Set();

  for (const [id, choice] of Object.entries(config.regexChoices || {})) {
    result.regexChoices[id] = {
      id: choice.id || id,
      pattern: choice.pattern || "",
      instructions: choice.instructions && choice.instructions.defaultValue,
      description: choice.description && choice.description.defaultValue,
      name: choice.name && choice.name.defaultValue,
    };
  }

  function remember(node, pathParts, parent) {
    if (node.identifier) {
      result.componentPaths[node.identifier] = pathParts.join(" > ");
      if (parent && parent.identifier) result.componentParent[node.identifier] = parent.identifier;
      if (parent && parent.identifier) {
        result.componentChildren[parent.identifier] = result.componentChildren[parent.identifier] || [];
        result.componentChildren[parent.identifier].push(node.identifier);
      }
      result.componentTypes[node.identifier] = node.type || "UnknownComponent";
    }
  }

  function nearestAncestorByType(id, type) {
    let current = id;
    while (result.componentParent[current]) {
      current = result.componentParent[current];
      if (result.componentTypes[current] === type) return current;
    }
    return null;
  }

  function pushControl(type, id) {
    if (!id) return;
    result.controlOrder.push({ type, id });
  }

  function findDefaultOptionId(node) {
    const direct =
      node.defaultOptionIdentifier ||
      node.defaultOptionId ||
      node.selectedOptionIdentifier ||
      node.selectedOptionId ||
      node.initialOptionIdentifier ||
      node.initialOptionId;
    if (direct) return direct;

    const selected = (node.options || []).find((option) => {
      return option.selected || option.isSelected || option.default || option.isDefault;
    });
    return selected ? selected.identifier : "";
  }

  function walk(node, pathParts = [], parent = null, ancestorIds = []) {
    if (!node || typeof node !== "object") return;

    const title = node.name || node.label || node.type || node.identifier || "Component";
    const nextPath = [...pathParts, title].filter(Boolean);
    remember(node, nextPath, parent);

    if (node.conditionalDisplayRules && node.identifier) {
      for (const rule of node.conditionalDisplayRules) {
        result.conditionalRules.push({
          ownerComponentId: node.identifier,
          dependentId: rule.dependentId,
          matcher: rule.matcher,
        });
      }
    }

    if (node.type === "PreviewContainerComponent") {
      const surface = {
        id: node.identifier || `surface-${result.surfaces.length + 1}`,
        label: node.label || node.name || `Surface ${result.surfaces.length + 1}`,
        baseImage: normalizeImage(node.baseImage),
        maskImage: normalizeImage(node.maskImage),
        previewSize,
      };
      result.surfaces.push(surface);
      surfaceStack.push(surface.id);
    }

    if (node.type === "PlacementContainerComponent") {
      const placement = {
        id: node.identifier,
        label: node.label,
        name: node.name,
        surfaceId: surfaceStack[surfaceStack.length - 1] || null,
        position: node.position || { x: 0, y: 0 },
        dimension: node.dimension || { width: previewSize, height: previewSize },
        isFreePlacement: Boolean(node.isFreePlacement),
        childComponentIds: (node.children || []).map((child) => child.identifier).filter(Boolean),
        path: nextPath.join(" > "),
      };
      result.placements.push(placement);
      placementStack.push(placement.id);
    }

    if (node.type === "OptionChooserComponent") {
      const imageOptionCount = (node.options || []).filter((option) => option.thumbnailImage || option.overlayImage).length;
      const hasDropdownName = /dropdown|下拉/i.test([node.name, node.label].filter(Boolean).join(" "));
      const displayHint =
        imageOptionCount === (node.options || []).length && imageOptionCount > 0
          ? "choice-grid"
          : hasDropdownName
            ? "select"
            : "choice-grid";
      pushControl("option", node.identifier);
      result.optionGroups.push({
        id: node.identifier,
        label: node.label || node.name || "Option",
        name: node.name,
        templateIdentifier: node.templateIdentifier,
        displayHint,
        defaultOptionId: findDefaultOptionId(node),
        required: Boolean(node.isRequired),
        instructions: node.instructions || "",
        attribute: node.attribute,
        path: nextPath.join(" > "),
        options: (node.options || []).map((option) => ({
          id: option.identifier,
          label: option.label || option.name || "Option",
          name: option.name,
          cost: option.additionalCost && Number(option.additionalCost.amount || 0),
          overlayImage: normalizeImage(option.overlayImage),
          thumbnailImage: normalizeImage(option.thumbnailImage),
        })),
      });
    }

    if (node.type === "TextInputComponent") {
      pushControl("text", node.identifier);
      result.textInputs.push({
        id: node.identifier,
        label: node.label || node.name || "Text",
        name: node.name,
        required: Boolean(node.isRequired),
        minLength: node.minLength || 0,
        maxLength: node.maxLength || null,
        maxLines: node.maxLines || 1,
        placeholder: node.placeholder || "",
        instructions: node.instructions || "",
        regexChoice: node.regexChoice,
        placementId: placementStack[placementStack.length - 1] || null,
        groupId: nearestAncestorByType(node.identifier, "ContainerComponent"),
        ancestors: ancestorIds,
        path: nextPath.join(" > "),
      });
      if (node.regexChoice) {
        unresolvedRegexChoices.add(node.regexChoice);
      }
    }

    if (node.type === "ImageInputComponent") {
      pushControl("image", node.identifier);
      result.imageInputs.push({
        id: node.identifier,
        label: node.label || node.name || "Image",
        name: node.name,
        required: Boolean(node.isRequired),
        instructions: node.instructions || "",
        placementId: placementStack[placementStack.length - 1] || null,
        groupId: nearestAncestorByType(node.identifier, "ContainerComponent"),
        ancestors: ancestorIds,
        path: nextPath.join(" > "),
      });
    }

    if (node.type === "FontChooserComponent") {
      pushControl("font", node.identifier);
      result.fontGroups.push({
        id: node.identifier,
        label: node.label || node.name || "Font",
        name: node.name,
        defaultFontId: node.defaultFontIdentifier,
        instructions: node.instructions || "",
        groupId: nearestAncestorByType(node.identifier, "ContainerComponent"),
        ancestors: ancestorIds,
        path: nextPath.join(" > "),
        options: (node.fontOptions || []).map((font) => ({
          id: font.identifier,
          family: font.family,
          fontType: font.fontType,
          fontUrl: font.fontUrl || null,
        })),
      });
    }

    if (node.type === "ColorChooserComponent") {
      pushControl("color", node.identifier);
      result.colorGroups.push({
        id: node.identifier,
        label: node.label || node.name || "Color",
        name: node.name,
        defaultColorId: node.defaultColorIdentifier,
        instructions: node.instructions || "",
        groupId: nearestAncestorByType(node.identifier, "ContainerComponent"),
        ancestors: ancestorIds,
        path: nextPath.join(" > "),
        options: (node.colorOptions || []).map((color) => ({
          id: color.identifier,
          name: color.name,
          value: color.value,
        })),
      });
    }

    collectAssetsFromNode(node, result.assets);

    const nextAncestorIds = node.identifier ? [...ancestorIds, node.identifier] : ancestorIds;
    for (const child of node.children || []) walk(child, nextPath, node, nextAncestorIds);

    if (node.type === "PlacementContainerComponent") placementStack.pop();
    if (node.type === "PreviewContainerComponent") surfaceStack.pop();
  }

  walk(config.sellerConfigComponents);

  if (!result.surfaces.length) {
    result.surfaces.push({
      id: "default-surface",
      label: "Surface",
      baseImage: null,
      maskImage: null,
      previewSize,
    });
  }

  result.assets.baseImages = dedupeAssets(result.assets.baseImages);
  result.assets.maskImages = dedupeAssets(result.assets.maskImages);
  result.assets.overlays = dedupeAssets(result.assets.overlays);
  result.assets.thumbnails = dedupeAssets(result.assets.thumbnails);
  result.assets.productImages = dedupeAssets(result.assets.productImages);

  if (!result.assets.baseImages.length) {
    result.warnings.push({
      code: "MISSING_BASE_IMAGE",
      message: "No baseImage was found. The preview will fall back to productImageUrl or a placeholder.",
    });
  }

  if (unresolvedRegexChoices.size) {
    const missingRegexChoices = Array.from(unresolvedRegexChoices).filter((id) => !result.regexChoices[id]);
    if (missingRegexChoices.length) {
      result.warnings.push({
        code: "UNRESOLVED_REGEX_CHOICES",
        message:
          "Some text fields include Amazon regexChoice IDs. This tool validates required/min/max/line count, but exact character rules are not available in the crawled data.",
        regexChoices: missingRegexChoices,
      });
    }
  }

  return result;
}

function readHtmlFromHarEntry(entry) {
  const content = entry.response && entry.response.content;
  if (!content || !content.text) return "";
  if (content.encoding === "base64") {
    return Buffer.from(content.text, "base64").toString("utf8");
  }
  return content.text;
}

async function replayForm(page, file) {
  const har = JSON.parse(fs.readFileSync(path.join(__dirname, "..", file), "utf8"));
  const entries = har.log.entries;
  const form = entries.find(entry => entry.response.content?.mimeType === "text/html"
    && readHtmlFromHarEntry(entry).includes("gc:app-config"));
  if (!form) throw new Error("No captured customization form in " + file);
  const url = form.request.url;
  const raw = extractAppConfig(readHtmlFromHarEntry(form));
  const config = applyFontUrls(normalizeConfig(raw, url), collectFontUrlsFromHar(har));
  const assets = new Map(entries.map(entry => [entry.request.url, entry.response.content]));
  // These HARs record font URLs but omit their bytes. Use the browser's fallback font.
  for (const group of config.fontGroups) {
    for (const font of group.options) {
      if (font.fontUrl && !assets.get(font.fontUrl)?.text) {
        font.fontUrl = null;
        font.fontType = "local";
      }
    }
  }
  await page.route("**/*", route => {
    const request = new URL(route.request().url());
    if (request.pathname === "/api/custom-form") return route.fulfill({ json: config });
    if (request.pathname === "/api/asset") {
      const content = assets.get(request.searchParams.get("url"));
      if (!content?.text) return route.fulfill({ status: 204 });
      return route.fulfill({
        contentType: content.mimeType,
        body: Buffer.from(content.text, content.encoding === "base64" ? "base64" : "utf8"),
      });
    }
    if (["/customizer.html", "/customizer.css", "/customizer.js"].includes(request.pathname)) {
      return route.fulfill({ path: path.join(__dirname, "../public", request.pathname.slice(1)) });
    }
    return route.abort();
  });
  return url;
}

module.exports = { replayForm };

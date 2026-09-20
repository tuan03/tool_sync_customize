# Shopify storefront customizer runtime

Runtime service for the Amazon and Etsy storefront customizers. Configuration normalization and product/metafield/variant synchronization live in `tool_shopify`; this project no longer exposes admin sync endpoints.

## Runtime responsibilities

- receive signed customer uploads and store them in Shopify Files;
- render/read production previews from order line-item properties;
- clean up expired order assets;
- serve the theme app extension used for text, image, preview, cart and order payloads.

## Local setup

1. Copy `.env.shopify.example` to `.env.shopify` and fill the Shopify/runtime secrets.
2. Run `npm start`.
3. Open `http://localhost:3000/` for credential-free runtime health status.

The legacy local demo is disabled by default. Set `CUSTOMIZER_DEV_HARNESS=1` before starting the server to expose `customizer.html`, `/api/custom-form`, `/api/amazon/product-info-link`, and `/api/asset`.

## Commands

- `npm test`: verify the public runtime surface and dev-harness gate.
- `npm run test:smoke`: browser demo regression (requires Playwright and `CUSTOMIZER_DEV_HARNESS=1`).
- `npm run test:etsy-smoke`: Etsy storefront/demo regression.
- `npm run cleanup`: list customer assets older than 30 days.
- `npm run cleanup:apply`: permanently delete those assets.

# notion-images

A small Cloudflare Worker that receives a photo from a mobile browser and appends it to a Notion page using Notion's File Upload API. Uploaded bytes are forwarded directly to Notion; this Worker does not persist photos.

## Routes

- `GET /` — mobile-friendly upload page
- `GET /health` — health check
- `POST /upload` — authenticated multipart upload

## Supported files

JPEG, PNG, and WebP up to 20 MiB (Notion single-part upload limit).

## Required Cloudflare Worker secrets

Set these under **Workers & Pages → notion-images → Settings → Variables and Secrets**:

- `NOTION_TOKEN`: Notion integration/API token. Store as a Secret, never in Git.
- `TRANSFER_KEY`: A long, random secret used by the mobile upload page. Store as a Secret, never in Git.

The Notion integration must have access to the target page. Share the recipe page with the integration in Notion.

## Deploy

This repository is configured as a Cloudflare Worker using `wrangler.jsonc`.

- Build command: leave empty (no build step is required).
- Deploy command: `npx wrangler deploy`
- Preview command: `npx wrangler dev`

After deployment, open the Worker URL in a mobile browser, enter the target Notion page ID and transfer key, choose a photo, and upload.

## API

`POST /upload` accepts `multipart/form-data` fields `page_id` and `file`, plus the `X-Transfer-Key` header.

The Worker creates a Notion file upload, sends the file bytes, then appends an image block to the supplied page ID. It uses Notion API version `2026-12-01`.

## Security notes

- No Notion token or transfer key is stored in source code.
- The transfer key is checked before processing the upload.
- Only image/jpeg, image/png, and image/webp are accepted.
- The page ID is validated as a UUID.
- Photos are not written to disk or persistent storage by this Worker.

const NOTION_VERSION = "2022-06-28";
const MAX_FILE_SIZE = 20 * 1024 * 1024;
const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

const PAGE_HTML = `<!doctype html>
<html lang="ja">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#ffffff">
  <title>Notion写真アップロード</title>
  <style>
    :root { color-scheme: light; font-family: system-ui, sans-serif; }
    body { margin: 0; padding: 24px 16px; background: #f6f6f4; color: #222; }
    main { max-width: 520px; margin: 24px auto; padding: 24px; background: white; border: 1px solid #e5e5e5; border-radius: 16px; }
    h1 { margin-top: 0; font-size: 1.4rem; }
    p { line-height: 1.6; color: #555; }
    label { display: block; margin: 18px 0 8px; font-weight: 600; }
    input { box-sizing: border-box; width: 100%; padding: 12px; border: 1px solid #ccc; border-radius: 8px; font: inherit; background: white; }
    input[type=file] { padding: 10px; }
    button { width: 100%; margin-top: 22px; padding: 14px; border: 0; border-radius: 9px; background: #222; color: white; font: inherit; font-weight: 700; }
    button:disabled { opacity: .55; }
    #status { margin-top: 18px; white-space: pre-wrap; overflow-wrap: anywhere; }
    .hint { font-size: .9rem; }
  </style>
</head>
<body>
  <main>
    <h1>Notion写真アップロード</h1>
    <p>写真とNotionページIDを指定すると、そのページの末尾に画像を追加します。</p>
    <form id="upload-form">
      <label for="page-id">NotionページID</label>
      <input id="page-id" name="page_id" required autocomplete="off" placeholder="NotionページのID">
      <label for="transfer-key">転送キー</label>
      <input id="transfer-key" type="password" required autocomplete="off" placeholder="Cloudflareで設定した転送キー">
      <label for="photo">写真（JPEG / PNG / WebP、20MBまで）</label>
      <input id="photo" name="file" type="file" accept="image/jpeg,image/png,image/webp" required>
      <button id="submit" type="submit">Notionに写真を追加</button>
    </form>
    <p id="status" role="status" aria-live="polite">ページを読み込みました。送信前に必要事項を入力してください。</p>
    <p class="hint">転送キーはこの画面から送信するだけで、ページ内には保存しません。</p>
  </main>
  <script>
    async function uploadPhoto(event) {
      event.preventDefault();
      const form = document.getElementById("upload-form");
      const button = document.getElementById("submit");
      const status = document.getElementById("status");
      const pageId = document.getElementById("page-id").value.trim();
      const transferKey = document.getElementById("transfer-key").value;
      const file = document.getElementById("photo").files[0];

      status.textContent = "送信処理を開始しました。";
      if (!pageId || !transferKey || !file) {
        status.textContent = "エラー: ページID、転送キー、写真をすべて入力してください。";
        return false;
      }

      button.disabled = true;
      button.textContent = "送信中...";
      status.textContent = "アップロード中です。画面を閉じずにお待ちください。";

      const body = new FormData();
      body.append("page_id", pageId);
      body.append("file", file, file.name);

      try {
        const response = await fetch("/upload", {
          method: "POST",
          headers: { "X-Transfer-Key": transferKey },
          body
        });
        const raw = await response.text();
        let result;
        try { result = JSON.parse(raw); }
        catch { throw new Error("サーバーから予期しない応答がありました（HTTP " + response.status + "）。"); }

        if (!response.ok) {
          throw new Error((result.error || "アップロードに失敗しました。") + "（HTTP " + response.status + "）");
        }
        if (result.ok !== true) {
          throw new Error("サーバーから成功確認が返されませんでした。入力内容は消去していません。");
        }

        status.textContent = "Notionへの追加が完了しました。\\n画像: " + (result.filename || file.name);
        form.reset();
      } catch (error) {
        status.textContent = "送信エラー: " + (error && error.message ? error.message : String(error)) + "\\n入力内容は保持しています。";
      } finally {
        button.disabled = false;
        button.textContent = "Notionに写真を追加";
      }
      return false;
    }
    document.getElementById("upload-form").addEventListener("submit", uploadPhoto);
    document.getElementById("status").textContent = "画面の準備ができました。";
  </script>
</body>
</html>`;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff"
    }
  });
}

function validPageId(value) {
  return /^[0-9a-f]{32}$|^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value || "");
}

async function notionRequest(path, token, options = {}) {
  const response = await fetch("https://api.notion.com/v1" + path, {
    ...options,
    headers: {
      Authorization: "Bearer " + token,
      "Notion-Version": NOTION_VERSION,
      ...(options.headers || {})
    }
  });
  const raw = await response.text();
  let data;
  try { data = raw ? JSON.parse(raw) : {}; }
  catch { data = { message: "Notion APIからJSON以外の応答が返されました。" }; }
  if (!response.ok) {
    const message = data.message || data.error || "Notion API request failed";
    throw new Error("Notion API (" + response.status + "): " + message);
  }
  return data;
}

async function handleUpload(request, env) {
  if (!env.TRANSFER_KEY || !env.NOTION_TOKEN) {
    return json({ error: "WorkerのSecrets（TRANSFER_KEY / NOTION_TOKEN）が未設定です。" }, 503);
  }
  const suppliedKey = request.headers.get("X-Transfer-Key") || "";
  if (suppliedKey.length !== env.TRANSFER_KEY.length || suppliedKey !== env.TRANSFER_KEY) {
    return json({ error: "転送キーが正しくありません。" }, 401);
  }

  let form;
  try { form = await request.formData(); }
  catch { return json({ error: "フォームデータを読み取れませんでした。" }, 400); }

  const pageId = String(form.get("page_id") || "").trim();
  const file = form.get("file");
  if (!validPageId(pageId)) return json({ error: "NotionページIDの形式が正しくありません。" }, 400);
  if (!(file instanceof File)) return json({ error: "写真ファイルを選択してください。" }, 400);
  if (!ALLOWED_TYPES.has(file.type)) return json({ error: "JPEG、PNG、WebP形式の画像だけを送信できます。" }, 415);
  if (file.size <= 0 || file.size > MAX_FILE_SIZE) {
    return json({ error: "画像サイズは20MB以下にしてください。" }, 413);
  }

  const filename = String(file.name || "photo").replace(/[^a-zA-Z0-9._-]/g, "_").slice(-120) || "photo";
  try {
    const upload = await notionRequest("/file_uploads", env.NOTION_TOKEN, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        mode: "single_part",
        filename,
        content_type: file.type
      })
    });
    if (!upload.id) throw new Error("NotionからアップロードIDが返されませんでした。");

    const uploadForm = new FormData();
    uploadForm.append("file", file, filename);
    const sent = await notionRequest("/file_uploads/" + encodeURIComponent(upload.id) + "/send", env.NOTION_TOKEN, {
      method: "POST",
      body: uploadForm
    });
    if (sent.status && sent.status !== "uploaded") {
      throw new Error("Notionへのファイル転送が完了していません（status: " + sent.status + "）。");
    }

    await notionRequest("/blocks/" + encodeURIComponent(pageId) + "/children", env.NOTION_TOKEN, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        children: [{
          type: "image",
          image: {
            type: "file_upload",
            file_upload: { id: upload.id }
          }
        }]
      })
    });

    return json({ ok: true, filename, message: "画像をNotionページに追加しました。" });
  } catch (error) {
    return json({ error: error.message || "画像のアップロードに失敗しました。" }, 502);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/") {
      return new Response(PAGE_HTML, {
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
          "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
        }
      });
    }
    if (request.method === "GET" && url.pathname === "/health") {
      return json({ ok: true, service: "notion-images" });
    }
    if (request.method === "POST" && url.pathname === "/upload") {
      return handleUpload(request, env);
    }
    return json({ error: "Not found" }, 404);
  }
};

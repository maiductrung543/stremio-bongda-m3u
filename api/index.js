const { addonBuilder, getRouter } = require("stremio-addon-sdk");

const DEFAULT_M3U_URL =
  process.env.M3U_URL ||
  "https://raw.githubusercontent.com/hoanghuuduc246-droid/247/refs/heads/main/Sports247.m3u";
const ADDON_ID = process.env.ADDON_ID || "org.stremio.bongda.m3u.live";
const ADDON_NAME = process.env.ADDON_NAME || "Bóng Đá Trực Tiếp";
const ADDON_DESCRIPTION =
  process.env.ADDON_DESCRIPTION ||
  "Add-on xem bóng đá trực tiếp tự động cập nhật từ playlist M3U";
const ADDON_VERSION = "1.7.0";
const DEFAULT_LOGO_SOURCE =
  process.env.ADDON_LOGO ||
  "https://raw.githubusercontent.com/hoanghuuduc246-droid/247/refs/heads/main/logo.png";
const DEFAULT_BG_SOURCE =
  process.env.ADDON_BACKGROUND ||
  "https://raw.githubusercontent.com/hoanghuuduc246-droid/247/refs/heads/main/background.png";
const LOGO_ROUTE = "/addon-logo.png";
const BG_ROUTE = "/addon-background.png";
const CACHE_TTL_MS = Number(process.env.CACHE_TTL_MS || 120000);
const CATALOG_ID = "bongda_live_catalog";
const MEDIA_TYPE = "sport";

let cachedState = {
  expiresAt: 0,
  items: [],
};

let cachedBaseUrl = (process.env.PUBLIC_URL || "").replace(/\/+$/, "");

const imageCache = {
  logo: null,
  background: null,
};

function getBaseUrl(req) {
  if (process.env.PUBLIC_URL) {
    cachedBaseUrl = process.env.PUBLIC_URL.replace(/\/+$/, "");
    return cachedBaseUrl;
  }
  if (req && req.headers) {
    const protoHeader = req.headers["x-forwarded-proto"];
    const hostHeader = req.headers["x-forwarded-host"] || req.headers.host;
    const proto = Array.isArray(protoHeader)
      ? protoHeader[0]
      : (protoHeader || "https").split(",")[0].trim();
    const host = Array.isArray(hostHeader)
      ? hostHeader[0]
      : (hostHeader || "").split(",")[0].trim();
    if (host) {
      cachedBaseUrl = `${proto}://${host}`.replace(/\/+$/, "");
      return cachedBaseUrl;
    }
  }
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) {
    cachedBaseUrl = `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`.replace(/\/+$/, "");
    return cachedBaseUrl;
  }
  if (process.env.VERCEL_URL) {
    cachedBaseUrl = `https://${process.env.VERCEL_URL}`.replace(/\/+$/, "");
    return cachedBaseUrl;
  }
  return cachedBaseUrl || "http://127.0.0.1:7000";
}

function getAssetUrl(routePath, req) {
  return `${getBaseUrl(req)}${routePath}`;
}

async function fetchImagePayload(sourceUrl, fallbackUrl) {
  const candidates = [sourceUrl, fallbackUrl].filter(Boolean);
  for (const url of candidates) {
    try {
      const response = await fetch(url, {
        headers: {
          "User-Agent": "Stremio-BongDa-Addon/1.7",
          Accept: "image/*,*/*;q=0.8",
        },
        redirect: "follow",
      });
      if (!response.ok) continue;
      const contentType = response.headers.get("content-type") || "image/png";
      if (!contentType.startsWith("image/")) continue;
      const arrayBuffer = await response.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);
      if (buffer.length === 0) continue;
      return {
        buffer,
        contentType,
        expiresAt: Date.now() + 3600000,
      };
    } catch (_) {}
  }
  return null;
}

async function handleImageRoute(req, res, key, sourceUrl) {
  const cached = imageCache[key];
  if (cached && cached.expiresAt > Date.now()) {
    res.writeHead(200, {
      "Content-Type": cached.contentType,
      "Content-Length": cached.buffer.length,
      "Cache-Control": "public, max-age=3600",
    });
    return res.end(cached.buffer);
  }
  const fetched = await fetchImagePayload(sourceUrl, null);
  if (fetched) {
    imageCache[key] = fetched;
    res.writeHead(200, {
      "Content-Type": fetched.contentType,
      "Content-Length": fetched.buffer.length,
      "Cache-Control": "public, max-age=3600",
    });
    return res.end(fetched.buffer);
  }
  const transparentPng = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
    "base64"
  );
  res.writeHead(200, {
    "Content-Type": "image/png",
    "Content-Length": transparentPng.length,
    "Cache-Control": "public, max-age=300",
  });
  return res.end(transparentPng);
}

function rewriteM3u8Manifest(manifestText, baseUrl) {
  return manifestText
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) {
        return line.replace(/URI="([^"]+)"/g, (_, uri) => {
          try {
            const absUri = new URL(uri, baseUrl).toString();
            return `URI="${absUri}"`;
          } catch {
            return `URI="${uri}"`;
          }
        });
      }
      try {
        return new URL(trimmed, baseUrl).toString();
      } catch {
        return line;
      }
    })
    .join("\n");
}

async function handleStreamProxy(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "*");

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    return res.end();
  }

  try {
    const parsedReqUrl = new URL(req.url || "/", "https://example.invalid");
    const rawUrl = parsedReqUrl.searchParams.get("url");
    if (!rawUrl) {
      res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
      return res.end(JSON.stringify({ error: "Missing url parameter" }));
    }

    const targetUrl = decodeURIComponent(rawUrl);
    const parsedTarget = new URL(targetUrl);
    if (!["http:", "https:"].includes(parsedTarget.protocol)) {
      res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
      return res.end(JSON.stringify({ error: "Unsupported protocol" }));
    }

    const headers = {};
    const rawReferer = parsedReqUrl.searchParams.get("referer");
    const rawUa = parsedReqUrl.searchParams.get("ua");
    if (rawReferer) {
      headers["Referer"] = decodeURIComponent(rawReferer);
    }
    headers["User-Agent"] = rawUa
      ? decodeURIComponent(rawUa)
      : "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

    if (req.headers && req.headers.range) {
      headers["Range"] = req.headers.range;
    }

    const upstream = await fetch(targetUrl, {
      method: req.method === "HEAD" ? "HEAD" : "GET",
      headers,
      redirect: "follow",
    });

    if (!upstream.ok) {
      res.writeHead(upstream.status, { "Content-Type": "application/json; charset=utf-8" });
      return res.end(JSON.stringify({ error: `Upstream returned ${upstream.status}` }));
    }

    const contentType = upstream.headers.get("content-type") || "";
    const isM3u8 =
      targetUrl.toLowerCase().includes(".m3u8") ||
      contentType.toLowerCase().includes("mpegurl");

    if (req.method === "HEAD") {
      const headResHeaders = {};
      if (contentType) headResHeaders["Content-Type"] = contentType;
      res.writeHead(upstream.status, headResHeaders);
      return res.end();
    }

    if (isM3u8) {
      const text = await upstream.text();
      const rewritten = rewriteM3u8Manifest(text, upstream.url || targetUrl);
      res.writeHead(200, {
        "Content-Type": "application/vnd.apple.mpegurl; charset=utf-8",
        "Cache-Control": "no-store",
      });
      return res.end(rewritten);
    }

    const resHeaders = { "Cache-Control": "no-store" };
    if (contentType) resHeaders["Content-Type"] = contentType;
    const contentLength = upstream.headers.get("content-length");
    if (contentLength) resHeaders["Content-Length"] = contentLength;

    const buffer = Buffer.from(await upstream.arrayBuffer());
    res.writeHead(upstream.status, resHeaders);
    return res.end(buffer);
  } catch (err) {
    res.writeHead(502, { "Content-Type": "application/json; charset=utf-8" });
    return res.end(
      JSON.stringify({
        error: "Proxy error",
        detail: err && err.message ? err.message : "Unknown error",
      })
    );
  }
}

function slugify(str) {
  return String(str || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 64);
}

function parseAttributes(extinfLine) {
  const attrs = {};
  const attrRegex = /([a-zA-Z0-9_-]+)="([^"]*)"/g;
  let match;
  while ((match = attrRegex.exec(extinfLine)) !== null) {
    attrs[match[1].toLowerCase()] = match[2].trim();
  }
  return attrs;
}

function splitMatchAndCaster(rawTitle) {
  const cleaned = String(rawTitle || "").trim();
  if (!cleaned) {
    return {
      matchName: "Trận đấu trực tiếp",
      casterLabel: "",
    };
  }
  const bracketMatch = cleaned.match(/^(.*?)\s*[\(\[\{]\s*([^\)\]\}]+)\s*[\)\]\}]\s*$/);
  if (bracketMatch && bracketMatch[1].trim() && bracketMatch[2].trim()) {
    return {
      matchName: bracketMatch[1].trim(),
      casterLabel: bracketMatch[2].trim(),
    };
  }
  const parts = cleaned.split(/\s+(?:-|–|—|\|)\s+/);
  if (parts.length >= 2) {
    const tail = parts[parts.length - 1].trim();
    const head = parts.slice(0, -1).join(" - ").trim();
    if (
      head &&
      tail &&
      !/\bvs\b|\bv\b/i.test(tail) &&
      !/^\d{1,2}[:h]\d{2}$/i.test(tail)
    ) {
      return {
        matchName: head,
        casterLabel: tail,
      };
    }
  }
  return {
    matchName: cleaned,
    casterLabel: "",
  };
}

function normalizeMatchKey(matchName) {
  return slugify(matchName) || "match";
}

function parseM3U(content) {
  const lines = String(content || "").split(/\r?\n/);
  const groupedMap = new Map();
  let currentMeta = null;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line) continue;

    if (line.startsWith("#EXTINF:")) {
      const attrs = parseAttributes(line);
      const commaIndex = line.indexOf(",");
      const rawTitle =
        commaIndex !== -1
          ? line.slice(commaIndex + 1).trim()
          : attrs["tvg-name"] || "Trận đấu trực tiếp";

      currentMeta = {
        rawTitle,
        logo: attrs["tvg-logo"] || "",
        group: attrs["group-title"] || "Bóng Đá",
        tvgId: attrs["tvg-id"] || "",
        headers: {},
      };
      continue;
    }

    if (line.startsWith("#EXTVLCOPT:")) {
      if (!currentMeta) currentMeta = { rawTitle: "Trận đấu trực tiếp", headers: {} };
      const opt = line.slice("#EXTVLCOPT:".length).trim();
      if (opt.toLowerCase().startsWith("http-referrer=")) {
        currentMeta.headers.Referer = opt.slice("http-referrer=".length).trim();
      } else if (opt.toLowerCase().startsWith("http-user-agent=")) {
        currentMeta.headers["User-Agent"] = opt.slice("http-user-agent=".length).trim();
      }
      continue;
    }

    if (line.startsWith("#")) {
      continue;
    }

    if (/^https?:\/\//i.test(line)) {
      let streamUrl = line;
      const inlineHeaders = {};
      const pipeIndex = line.indexOf("|");
      if (pipeIndex !== -1) {
        streamUrl = line.slice(0, pipeIndex).trim();
        const headerPart = line.slice(pipeIndex + 1).trim();
        for (const pair of headerPart.split("&")) {
          const eqIdx = pair.indexOf("=");
          if (eqIdx === -1) continue;
          const k = decodeURIComponent(pair.slice(0, eqIdx)).trim();
          const v = decodeURIComponent(pair.slice(eqIdx + 1)).trim();
          if (k && v) inlineHeaders[k] = v;
        }
      }

      const meta = currentMeta || {
        rawTitle: "Trận đấu trực tiếp",
        logo: "",
        group: "Bóng Đá",
        tvgId: "",
        headers: {},
      };

      const { matchName, casterLabel } = splitMatchAndCaster(meta.rawTitle);
      const groupKey = normalizeMatchKey(matchName);
      const headers = { ...meta.headers, ...inlineHeaders };

      if (!groupedMap.has(groupKey)) {
        const id = `m3u_${groupKey}`;
        groupedMap.set(groupKey, {
          id,
          name: matchName,
          poster: meta.logo || "",
          background: meta.logo || "",
          group: meta.group || "Bóng Đá",
          streams: [],
        });
      }

      const existing = groupedMap.get(groupKey);
      if (!existing.poster && meta.logo) {
        existing.poster = meta.logo;
        existing.background = meta.logo;
      }

      const isDuplicateUrl = existing.streams.some((s) => s.url === streamUrl);
      if (!isDuplicateUrl) {
        existing.streams.push({
          url: streamUrl,
          casterLabel,
          fullName: meta.rawTitle,
          headers,
        });
      }

      currentMeta = null;
    }
  }

  return Array.from(groupedMap.values());
}

async function getPlaylistItems() {
  const now = Date.now();
  if (cachedState.items.length > 0 && now < cachedState.expiresAt) {
    return cachedState.items;
  }

  const response = await fetch(DEFAULT_M3U_URL, {
    headers: {
      "User-Agent": "Stremio-BongDa-Addon/1.7",
    },
  });

  if (!response.ok) {
    if (cachedState.items.length > 0) {
      return cachedState.items;
    }
    throw new Error(`Không tải được playlist M3U (HTTP ${response.status})`);
  }

  const text = await response.text();
  const parsed = parseM3U(text);

  cachedState = {
    items: parsed,
    expiresAt: now + CACHE_TTL_MS,
  };

  return parsed;
}

function toMetaPreview(item, req) {
  const fallbackPoster = getAssetUrl(LOGO_ROUTE, req);
  const poster = item.poster || fallbackPoster;
  const streamCountText =
    item.streams.length > 1 ? ` • ${item.streams.length} luồng phát` : "";
  return {
    id: item.id,
    type: MEDIA_TYPE,
    name: item.name,
    poster,
    posterShape: "square",
    background: item.background || getAssetUrl(BG_ROUTE, req),
    logo: poster,
    description: `${item.group || "Bóng Đá"} — ${item.name}${streamCountText}`,
    genres: [item.group || "Bóng Đá"],
  };
}

function buildManifest(req) {
  return {
    id: ADDON_ID,
    version: ADDON_VERSION,
    name: ADDON_NAME,
    description: ADDON_DESCRIPTION,
    logo: getAssetUrl(LOGO_ROUTE, req),
    background: getAssetUrl(BG_ROUTE, req),
    resources: [
      "catalog",
      {
        name: "meta",
        types: [MEDIA_TYPE],
        idPrefixes: ["m3u_"],
      },
      {
        name: "stream",
        types: [MEDIA_TYPE],
        idPrefixes: ["m3u_"],
      },
    ],
    types: [MEDIA_TYPE],
    idPrefixes: ["m3u_"],
    catalogs: [
      {
        type: MEDIA_TYPE,
        id: CATALOG_ID,
        name: "Bóng Đá",
        extra: [{ name: "search", isRequired: false }],
      },
    ],
    behaviorHints: {
      configurable: false,
      adult: false,
    },
  };
}

const builder = new addonBuilder(buildManifest(null));

builder.defineCatalogHandler(async ({ type, id, extra }) => {
  if (type !== MEDIA_TYPE || id !== CATALOG_ID) {
    return { metas: [] };
  }

  const items = await getPlaylistItems();
  const searchQuery =
    extra && extra.search ? String(extra.search).trim().toLowerCase() : "";

  const filtered = searchQuery
    ? items.filter(
        (item) =>
          item.name.toLowerCase().includes(searchQuery) ||
          (item.group && item.group.toLowerCase().includes(searchQuery))
      )
    : items;

  return {
    metas: filtered.map((item) => toMetaPreview(item, null)),
  };
});

builder.defineMetaHandler(async ({ type, id }) => {
  if (type !== MEDIA_TYPE || !id || !id.startsWith("m3u_")) {
    return { meta: null };
  }

  const items = await getPlaylistItems();
  const found = items.find((item) => item.id === id);
  if (!found) {
    return { meta: null };
  }

  const fallbackPoster = getAssetUrl(LOGO_ROUTE, null);
  const poster = found.poster || fallbackPoster;
  const casterNames = found.streams
    .map((s, idx) => s.casterLabel || `Link ${idx + 1}`)
    .join(", ");

  return {
    meta: {
      id: found.id,
      type: MEDIA_TYPE,
      name: found.name,
      poster,
      posterShape: "square",
      background: found.background || getAssetUrl(BG_ROUTE, null),
      logo: poster,
      genres: [found.group || "Bóng Đá"],
      description: `Trực tiếp: ${found.name}\nDanh mục: ${
        found.group || "Bóng Đá"
      }\nLuồng phát: ${casterNames}`,
    },
  };
});

builder.defineStreamHandler(async ({ type, id }) => {
  if (type !== MEDIA_TYPE || !id || !id.startsWith("m3u_")) {
    return { streams: [] };
  }

  const items = await getPlaylistItems();
  const found = items.find((item) => item.id === id);
  if (!found || !found.streams.length) {
    return { streams: [] };
  }

  const baseUrl = getBaseUrl(null);
  const streams = [];

  found.streams.forEach((streamObj, idx) => {
    const casterPart =
      streamObj.casterLabel ||
      (found.streams.length > 1 ? `Link ${idx + 1}` : "Xem Trực Tiếp");
    const streamLabel = `⚽ ${casterPart}`;

    // Luồng gốc mặc định cho TV và ứng dụng
    const streamItem = {
      name: streamLabel,
      title: streamObj.fullName || found.name,
      url: streamObj.url,
      behaviorHints: {
        notWebReady: false,
      },
    };

    if (streamObj.headers && Object.keys(streamObj.headers).length > 0) {
      streamItem.behaviorHints.proxyHeaders = {
        request: streamObj.headers,
      };
    }

    streams.push(streamItem);

    // Luồng phụ dành riêng cho trình duyệt Web qua proxy
    if (streamObj.url && /^https?:\/\//i.test(streamObj.url)) {
      const params = new URLSearchParams({
        url: encodeURIComponent(streamObj.url),
      });
      const referer =
        streamObj.headers?.Referer || streamObj.headers?.referer || "";
      const ua =
        streamObj.headers?.["User-Agent"] ||
        streamObj.headers?.["user-agent"] ||
        "";
      if (referer) params.set("referer", encodeURIComponent(referer));
      if (ua) params.set("ua", encodeURIComponent(ua));

      streams.push({
        name: `🌐 ${casterPart} [Web]`,
        title: `${streamObj.fullName || found.name} (Hỗ trợ Web)`,
        url: `${baseUrl}/api/stream-proxy?${params.toString()}`,
        behaviorHints: {
          notWebReady: false,
        },
      });
    }
  });

  return { streams };
});

const addonInterface = builder.getInterface();
const router = getRouter(addonInterface);

module.exports = async (req, res) => {
  getBaseUrl(req);
  const cleanUrl = (req.url || "/").split("?")[0];

  if (cleanUrl === "/" || cleanUrl === "") {
    res.writeHead(302, { Location: "/manifest.json" });
    return res.end();
  }

  if (cleanUrl === LOGO_ROUTE) {
    return handleImageRoute(req, res, "logo", DEFAULT_LOGO_SOURCE);
  }

  if (cleanUrl === BG_ROUTE) {
    return handleImageRoute(req, res, "background", DEFAULT_BG_SOURCE);
  }

  if (cleanUrl === "/api/stream-proxy") {
    return handleStreamProxy(req, res);
  }

  if (cleanUrl === "/manifest.json") {
    const manifestJson = JSON.stringify(buildManifest(req));
    res.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "no-cache",
    });
    return res.end(manifestJson);
  }

  return router(req, res, (err) => {
    if (err) {
      res.statusCode = 500;
      res.end("Internal Server Error");
      return;
    }
    res.statusCode = 404;
    res.end("Not Found");
  });
};

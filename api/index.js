const crypto = require("crypto");
const { addonBuilder, getRouter } = require("stremio-addon-sdk");

const M3U_URL = process.env.M3U_URL || "https://ttbd-manager.vercel.app/playlist.m3u";
const CACHE_TTL_MS = 2 * 60 * 1000; // Cache 2 phút
const IMAGE_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // Cache ảnh 24 giờ
const FETCH_TIMEOUT_MS = 8000;
const MAX_TIME_DIFF_MS = 30 * 60 * 1000; // Lệch thời gian tối đa 30 phút (hỗ trợ mốc qua nửa đêm)
const HOT_STREAM_THRESHOLD = 3; // Trận có >= 3 luồng thêm icon 🔥 trước tên trận đấu
const MEDIA_TYPE = "sport";
const CATALOG_ID = "bongda_m3u_catalog";
const CATALOG_NAME = "Bóng Đá";

// Lưu link ảnh gốc qua Environment Variables trên Vercel để tránh lộ trực tiếp trong code/manifest
const DEFAULT_LOGO_SOURCE =
  process.env.LOGO_SOURCE_URL ||
  "https://raw.githubusercontent.com/maiductrung543/stremio-xoiche-m3u/refs/heads/main/IMG_9239.png";

const DEFAULT_BG_SOURCE =
  process.env.BACKGROUND_SOURCE_URL ||
  "https://raw.githubusercontent.com/maiductrung543/stremio-xoiche-m3u/refs/heads/main/IMG_9240.jpeg";

const LOGO_ROUTE = "/api/logo";
const BG_ROUTE = "/api/bg";

// --- BỘ LỌC LOẠI TRỪ MÔN / GIẢI KHÔNG PHẢI BÓNG ĐÁ ---
const NON_FOOTBALL_REGEX =
  /\b(wtt|table tennis|bong ban|badminton|cau long|tennis|quan vot|basketball|bong ro|volleyball|bong chuyen|esports?|e-sports?|lol|dota|cs2|valorant|pubg|ufc|mma|boxing|quyen anh|golf|snooker|bida|bi-a|formula\s*1|f1|motogp|racing|dua xe|baseball|bong chay|rugby|hockey|cricket|handball|futsal\s*nu|beach soccer\s*nu|day\s*\d+\s*session|session\s*\d+|finals?\s*wtt)\b/i;

// --- BẢNG QUY ĐỔI VỀ CHUẨN ---
const ALIASES = {
  "man dan": "manchester united", "quy do": "manchester united", "man utd": "manchester united", "man united": "manchester united",
  "man city": "manchester city", "wolves": "wolverhampton", "spurs": "tottenham", "newcastle utd": "newcastle",
  "west ham utd": "west ham", "nottm forest": "nottingham forest", "sheffield utd": "sheffield united",
  "psg": "paris saint germain", "bayern": "bayern munchen", "dortmund": "borussia dortmund",
  "monchengladbach": "gladbach", "inter": "inter milan", "ac milan": "milan", "juve": "juventus",
  "atletico madrid": "atletico madrid", "atletico": "atletico madrid", "atl madrid": "atletico madrid",

  "the cong viettel": "viettel",
  "the cong": "viettel",
  "hanoi fc": "ha noi",
  "hanoi": "ha noi",

  "japan": "nhat ban", "nhat ban": "nhat ban",
  "south korea": "han quoc", "korea republic": "han quoc", "korea rep": "han quoc", "han quoc": "han quoc",
  "china": "trung quoc", "trung quoc": "trung quoc",
  "vietnam": "viet nam", "viet nam": "viet nam",
  "thailand": "thai lan", "thai lan": "thai lan",

  "turkiye": "tho nhi ky", "turkey": "tho nhi ky", "tho nhi ky": "tho nhi ky",
  "belgium": "bi", "bi": "bi",
  "czech republic": "cong hoa sec", "czechia": "cong hoa sec", "czech": "cong hoa sec", "cong hoa sec": "cong hoa sec", "sec": "cong hoa sec",
  "spain": "tay ban nha", "tay ban nha": "tay ban nha",
  "england": "anh", "anh": "anh",
  "france": "phap", "phap": "phap",
  "italy": "y", "y": "y",
  "ivory coast": "bo bien nga", "cote d ivoir": "bo bien nga", "cote d ivoire": "bo bien nga", "bo bien nga": "bo bien nga",
  "netherlands": "ha lan", "holland": "ha lan", "ha lan": "ha lan",
  "portugal": "bo dao nha", "bo dao nha": "bo dao nha",
  "germany": "duc", "duc": "duc",
  "sweden": "thuy dien", "thuy dien": "thuy dien",
  "switzerland": "thuy si", "thuy si": "thuy si",
  "denmark": "dan mach", "dan mach": "dan mach",
  "norway": "na uy", "na uy": "na uy",
  "poland": "ba lan", "ba lan": "ba lan",
  "ukraine": "ukraina", "ukraina": "ukraina",
  "scotland": "xu gan", "xu gan": "xu gan",
  "greece": "hy lap", "hy lap": "hy lap",
  "austria": "ao", "ao": "ao",
  "cyprus": "sip", "sip": "sip",
  "armenia": "armenia",
  "albania": "albania",
  "finland": "finland",
  "latvia": "latvia",
  "montenegro": "montenegro"
};

const COMPILED_ALIASES = Object.entries(ALIASES).map(([k, v]) => ({
  regex: new RegExp(`\\b${k}\\b`, "g"),
  val: v
}));

const LEAGUE_CLEANER_REGEX = /\b(a league|a-league|ngoai hang|cup c1|c1|champions league|europa league|v league|v-league|uefa nations league|nations league|king s cup|kings cup)\b/g;
const TEAM_SUFFIX_REGEX = /\b(afc|fc|cf|sc|ac|club|calcio|sporting|cd|u19|u20|u21|u23|nu|women|sco|utd|united)\b/g;

const PRETTY_NAMES = {
  "nhat ban": "Nhật Bản",
  "han quoc": "Hàn Quốc",
  "trung quoc": "Trung Quốc",
  "viet nam": "Việt Nam",
  "thai lan": "Thái Lan",
  "tho nhi ky": "Thổ Nhĩ Kỳ",
  "bi": "Bỉ",
  "cong hoa sec": "Cộng Hòa Séc",
  "tay ban nha": "Tây Ban Nha",
  "anh": "Anh",
  "phap": "Pháp",
  "y": "Ý",
  "bo bien nga": "Bờ Biển Ngà",
  "ha lan": "Hà Lan",
  "bo dao nha": "Bồ Đào Nha",
  "duc": "Đức",
  "thuy dien": "Thụy Điển",
  "thuy si": "Thụy Sĩ",
  "dan mach": "Đan Mạch",
  "na uy": "Na Uy",
  "ba lan": "Ba Lan",
  "ukraina": "Ukraina",
  "croatia": "Croatia",
  "serbia": "Serbia",
  "hy lap": "Hy Lạp",
  "ao": "Áo",
  "sip": "Síp",
  "armenia": "Armenia",
  "albania": "Albania",
  "finland": "Finland",
  "latvia": "Latvia",
  "montenegro": "Montenegro",
  "manchester united": "Manchester United",
  "manchester city": "Manchester City",
  "real madrid": "Real Madrid",
  "barcelona": "Barcelona",
  "viettel": "Thể Công Viettel",
  "ha noi": "Hà Nội"
};

let cachedItems = null;
let lastFetchTime = 0;
let inFlightPromise = null;

const imageCache = new Map();
const DEFAULT_BASE_URL =
  process.env.PUBLIC_BASE_URL || "https://stremio-bongda-m3u.vercel.app";
let currentBaseUrl = DEFAULT_BASE_URL.replace(/\/+$/, "");

function getBaseUrl(req) {
  if (process.env.PUBLIC_BASE_URL) {
    return process.env.PUBLIC_BASE_URL.replace(/\/+$/, "");
  }
  if (req && req.headers) {
    const proto = (req.headers["x-forwarded-proto"] || "https").split(",")[0].trim();
    const host = (req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim();
    if (host) {
      const resolved = `${proto}://${host}`;
      currentBaseUrl = resolved;
      return resolved;
    }
  }
  return currentBaseUrl || DEFAULT_BASE_URL.replace(/\/+$/, "");
}

function buildAssetUrl(req, routePath) {
  const base = getBaseUrl(req);
  return base ? `${base}${routePath}` : routePath;
}

async function getCachedImage(cacheKey, sourceUrl) {
  const now = Date.now();
  const existing = imageCache.get(cacheKey);
  if (existing && now - existing.fetchedAt < IMAGE_CACHE_TTL_MS) {
    return existing;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const res = await fetch(sourceUrl, {
      signal: controller.signal,
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) StremioImageProxy/1.0"
      }
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const contentType = res.headers.get("content-type") || "image/png";
    const arrayBuf = await res.arrayBuffer();
    const buffer = Buffer.from(arrayBuf);
    const entry = { buffer, contentType, fetchedAt: now };
    imageCache.set(cacheKey, entry);
    return entry;
  } catch (err) {
    console.error(`Lỗi tải ảnh (${cacheKey}):`, err.message);
    return existing || null;
  } finally {
    clearTimeout(timeout);
  }
}

async function handleImageRoute(req, res, cacheKey, sourceUrl) {
  const img = await getCachedImage(cacheKey, sourceUrl);
  if (!img || !img.buffer) {
    res.writeHead(302, { Location: sourceUrl });
    return res.end();
  }
  res.writeHead(200, {
    "Content-Type": img.contentType,
    "Content-Length": img.buffer.length,
    "Cache-Control": "public, max-age=86400, s-maxage=86400"
  });
  return res.end(img.buffer);
}

function toId(str) {
  const hash = crypto.createHash("sha1").update(str, "utf8").digest("hex").slice(0, 16);
  return `m3u_${hash}`;
}

function decodeBase64UrlSafe(b64) {
  try {
    return Buffer.from(b64, "base64url").toString("utf8");
  } catch {
    return null;
  }
}

function formatPrettyName(normalizedKey, fallbackRaw) {
  if (PRETTY_NAMES[normalizedKey]) return PRETTY_NAMES[normalizedKey];
  if (!fallbackRaw) return "";
  return fallbackRaw.split(" ").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}

function standardizeName(name) {
  if (!name) return "";
  return name
    .toLowerCase()
    .replace(/đ/g, "d")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isNonFootballEntry(rawTitle, groupTitle) {
  const combinedStandard = `${standardizeName(rawTitle)} ${standardizeName(groupTitle)}`;
  return NON_FOOTBALL_REGEX.test(combinedStandard);
}

function cleanAndAliasTeam(rawName) {
  let name = standardizeName(rawName);

  for (let i = 0; i < COMPILED_ALIASES.length; i++) {
    name = name.replace(COMPILED_ALIASES[i].regex, COMPILED_ALIASES[i].val);
  }

  name = name.replace(LEAGUE_CLEANER_REGEX, " ");
  name = name.replace(TEAM_SUFFIX_REGEX, " ").replace(/\s+/g, " ").trim();

  const words = name.split(" ").filter(Boolean);
  const uniqueWords = [...new Set(words)];
  return uniqueWords.join(" ").trim();
}

function cleanDisplayTeam(raw) {
  if (!raw) return "";
  let s = raw.replace(/^[\/]+/g, "").trim();
  s = s.replace(
    /^(friendlies|giao huu|giao hieu|v[\s\-]?league|ngoai hang|premier league|serie a|la liga|bundesliga|champions league|cup c1|c1|king'?s cup)\b/gi,
    ""
  ).trim();

  const normalizedKey = cleanAndAliasTeam(s);
  return formatPrettyName(normalizedKey, s);
}

function extractDateTime(title) {
  try {
    const cleanTitle = title.replace(/[^0-9\s]/g, " ").replace(/\s+/g, " ");
    const match = cleanTitle.match(/(\d{1,2})\s+(\d{1,2})\s+(\d{1,2})\s+(\d{1,2})/);
    if (match) {
      const h = parseInt(match[1], 10);
      const m = parseInt(match[2], 10);
      const d = parseInt(match[3], 10);
      const mon = parseInt(match[4], 10);
      if (h >= 0 && h <= 23 && m >= 0 && m <= 59 && d >= 1 && d <= 31 && mon >= 1 && mon <= 12) {
        return { h, m, d, mon };
      }
    }
  } catch (error) {}
  return null;
}

function isWithinAllowedTimeWindow(ch, group) {
  const hasTime1 = ch.timeStr !== "Sắp tới" && typeof ch.timeMs === "number";
  const hasTime2 = group.timeStr !== "Sắp tới" && typeof group.timeMs === "number";

  if (!hasTime1 || !hasTime2) {
    return true;
  }

  let diffMs = Math.abs(ch.timeMs - group.timeMs);
  const oneYearMs = 365 * 24 * 60 * 60 * 1000;
  if (diffMs > oneYearMs * 0.9) {
    diffMs = Math.abs(diffMs - oneYearMs);
  }

  return diffMs <= MAX_TIME_DIFF_MS;
}

function getFirstAndLastToken(cleanName) {
  const words = standardizeName(cleanName)
    .split(" ")
    .filter((w) => w.length >= 2);
  if (words.length === 0) {
    return { first: "", last: "" };
  }
  return {
    first: words[0],
    last: words[words.length - 1]
  };
}

// Khớp 1 đội theo 4 kiểu: đầu-đầu, đầu-cuối, cuối-đầu, cuối-cuối
function isSameTeam(clean1, clean2) {
  if (!clean1 || !clean2) return false;
  if (clean1 === clean2) return true;

  const t1 = getFirstAndLastToken(clean1);
  const t2 = getFirstAndLastToken(clean2);
  if (!t1.first || !t2.first) return false;

  const firstFirst = t1.first === t2.first;
  const firstLast = t1.first === t2.last;
  const lastFirst = t1.last === t2.first;
  const lastLast = t1.last === t2.last;

  return firstFirst || firstLast || lastFirst || lastLast;
}

// Bắt buộc CẢ 2 ĐỘI đều khớp (A-A & B-B hoặc đảo chiều A-B & B-A)
function isMatchGroup(ch, group) {
  if (!isWithinAllowedTimeWindow(ch, group)) {
    return false;
  }

  if (ch.cleanA && ch.cleanB && group.cleanA && group.cleanB) {
    const directPair =
      isSameTeam(ch.cleanA, group.cleanA) && isSameTeam(ch.cleanB, group.cleanB);
    const swappedPair =
      isSameTeam(ch.cleanA, group.cleanB) && isSameTeam(ch.cleanB, group.cleanA);
    return directPair || swappedPair;
  }

  if (!ch.cleanB && !group.cleanB) {
    return isSameTeam(ch.cleanA, group.cleanA);
  }

  return false;
}

function extractCasterLabel(rawTitle) {
  const parenMatches = [...rawTitle.matchAll(/\(([^)]+)\)/g)].map((m) => m[1].trim()).filter(Boolean);
  const bracketMatches = [...rawTitle.matchAll(/\[([^\]]+)\]/g)]
    .map((m) => m[1].trim())
    .filter((v) => v && !/^\d{1,2}[:h]\d{2}/i.test(v));

  const labels = [...parenMatches, ...bracketMatches];
  return labels.length > 0 ? labels.join(" • ") : "";
}

function buildMatchTitle(timeStr, matchName, streamCount) {
  const cleanMatch = (matchName || "Trận đấu trực tiếp").trim();
  const hotPrefix = streamCount >= HOT_STREAM_THRESHOLD ? "🔥 " : "";
  if (timeStr && timeStr !== "Sắp tới") {
    return `[${timeStr}] ${hotPrefix}${cleanMatch}`;
  }
  return `${hotPrefix}${cleanMatch}`;
}

function parseMatchFromTitle(rawTitle) {
  const cleanedTitle = rawTitle.replace(/[🟢🟡🔴🟠🔵⚪⚫⚽🔥]/g, "").trim();
  const dt = extractDateTime(cleanedTitle);
  const timeStr = dt
    ? `${dt.h.toString().padStart(2, "0")}:${dt.m.toString().padStart(2, "0")} ${dt.d}/${dt.mon}`
    : "Sắp tới";

  const now = new Date();
  const timeMs = dt
    ? new Date(now.getFullYear(), dt.mon - 1, dt.d, dt.h, dt.m).getTime()
    : now.getTime() + 24 * 3600 * 1000;

  const casterLabel = extractCasterLabel(cleanedTitle);

  const cleanTitle = cleanedTitle
    .replace(/\[.*?\]/g, " ")
    .replace(/\(.*?\)/g, " ")
    .replace(/\b\d{1,2}[h:]?\s*\d{1,2}\b/gi, " ")
    .replace(/\b\d{1,2}[\/\-]\d{1,2}\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const vsMatch = cleanTitle.match(/(.*?)\s+(?:vs\.?|v\.?|versus|-)\s+(.*)/i);
  if (vsMatch) {
    const teamA = cleanDisplayTeam(vsMatch[1].trim());
    const teamB = cleanDisplayTeam(vsMatch[2].trim());
    const matchName = `${teamA} vs ${teamB}`.trim();

    return {
      fullName: cleanedTitle,
      matchName: matchName || cleanedTitle,
      cleanA: cleanAndAliasTeam(teamA),
      cleanB: cleanAndAliasTeam(teamB),
      rawTeamA: teamA,
      rawTeamB: teamB,
      timeStr,
      timeMs,
      casterLabel
    };
  }

  return {
    fullName: cleanedTitle,
    matchName: cleanTitle || cleanedTitle,
    cleanA: cleanAndAliasTeam(cleanTitle),
    cleanB: "",
    rawTeamA: cleanDisplayTeam(cleanTitle),
    rawTeamB: "",
    timeStr,
    timeMs,
    casterLabel
  };
}

function parseExtInf(line) {
  const commaIdx = line.lastIndexOf(",");
  const rawName = commaIdx !== -1 ? line.slice(commaIdx + 1).trim() : "Trận đấu trực tiếp";

  const groupMatch = line.match(/group-title=["']([^"']*)["']/i);
  const sourceGroup = groupMatch ? groupMatch[1].trim() : "";

  const uaMatch = line.match(/http-user-agent=["']([^"']+)["']/i);
  const refererMatch = line.match(/http-referrer=["']([^"']+)["']/i);

  const headers = {};
  if (uaMatch && uaMatch[1].trim()) {
    headers["User-Agent"] = uaMatch[1].trim();
  }
  if (refererMatch && refererMatch[1].trim()) {
    headers["Referer"] = refererMatch[1].trim();
  }

  const isNonFootball = isNonFootballEntry(rawName, sourceGroup);
  const parsedMatch = parseMatchFromTitle(rawName);

  return {
    ...parsedMatch,
    isNonFootball,
    group: CATALOG_NAME,
    headers
  };
}

function parseM3U(m3uText) {
  const lines = m3uText.split(/\r?\n/);
  const groupsList = [];

  let currentItem = null;

  for (let rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith("#EXTINF:")) {
      const parsedInfo = parseExtInf(line);
      currentItem = {
        fullName: parsedInfo.fullName,
        matchName: parsedInfo.matchName,
        cleanA: parsedInfo.cleanA,
        cleanB: parsedInfo.cleanB,
        rawTeamA: parsedInfo.rawTeamA,
        rawTeamB: parsedInfo.rawTeamB,
        timeStr: parsedInfo.timeStr,
        timeMs: parsedInfo.timeMs,
        casterLabel: parsedInfo.casterLabel,
        isNonFootball: parsedInfo.isNonFootball,
        group: CATALOG_NAME,
        headers: parsedInfo.headers
      };
    } else if (line.startsWith("#EXTVLCOPT:") || line.startsWith("#EXTHTTP:")) {
      if (currentItem) {
        const vlcUa = line.match(/http-user-agent=(.+)$/i);
        const vlcRef = line.match(/http-referrer=(.+)$/i);
        if (vlcUa && vlcUa[1].trim()) {
          currentItem.headers["User-Agent"] = vlcUa[1].trim();
        }
        if (vlcRef && vlcRef[1].trim()) {
          currentItem.headers["Referer"] = vlcRef[1].trim();
        }
      }
    } else if (!line.startsWith("#")) {
      const streamUrl = line;
      if (currentItem && /^https?:\/\//i.test(streamUrl)) {
        if (currentItem.isNonFootball) {
          currentItem = null;
          continue;
        }

        const entryData = {
          url: streamUrl,
          fullName: currentItem.fullName,
          matchName: currentItem.matchName,
          cleanA: currentItem.cleanA,
          cleanB: currentItem.cleanB,
          rawTeamA: currentItem.rawTeamA,
          rawTeamB: currentItem.rawTeamB,
          timeStr: currentItem.timeStr,
          timeMs: currentItem.timeMs,
          casterLabel: currentItem.casterLabel,
          group: CATALOG_NAME,
          headers: { ...currentItem.headers }
        };

        let foundGroup = null;
        for (const group of groupsList) {
          if (isMatchGroup(entryData, group)) {
            foundGroup = group;
            break;
          }
        }

        if (foundGroup) {
          const exists = foundGroup.streams.some((s) => s.url === streamUrl);
          if (!exists) {
            foundGroup.streams.push(entryData);
          }
          if (entryData.matchName && entryData.matchName.length < foundGroup.matchName.length) {
            foundGroup.matchName = entryData.matchName;
            foundGroup.rawTeamA = entryData.rawTeamA;
            foundGroup.rawTeamB = entryData.rawTeamB;
          }
          if (entryData.timeStr !== "Sắp tới" && foundGroup.timeStr === "Sắp tới") {
            foundGroup.timeStr = entryData.timeStr;
            foundGroup.timeMs = entryData.timeMs;
          }
        } else {
          const groupSeed = `${entryData.cleanA}|${entryData.cleanB}|${entryData.timeStr}|${entryData.matchName}`;
          groupsList.push({
            id: toId(groupSeed),
            matchName: entryData.matchName,
            cleanA: entryData.cleanA,
            cleanB: entryData.cleanB,
            rawTeamA: entryData.rawTeamA,
            rawTeamB: entryData.rawTeamB,
            timeStr: entryData.timeStr,
            timeMs: entryData.timeMs,
            posterRoute: LOGO_ROUTE,
            backgroundRoute: BG_ROUTE,
            group: CATALOG_NAME,
            streams: [entryData]
          });
        }
      }
      currentItem = null;
    }
  }

  return groupsList.map((entry) => {
    const streamCount = entry.streams.length;
    const isMerged = streamCount > 1;
    const displayName = buildMatchTitle(entry.timeStr, entry.matchName, streamCount);

    return {
      ...entry,
      group: CATALOG_NAME,
      name: displayName,
      isMerged
    };
  });
}

async function fetchAndParseM3U() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const res = await fetch(M3U_URL, {
      signal: controller.signal,
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) StremioM3U/1.1"
      }
    });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }

    const text = await res.text();
    const parsed = parseM3U(text);

    if (parsed.length > 0) {
      cachedItems = parsed;
      lastFetchTime = Date.now();
    }

    return cachedItems || [];
  } catch (err) {
    console.error("Lỗi tải M3U:", err.message);
    return cachedItems || [];
  } finally {
    clearTimeout(timeout);
  }
}

async function getPlaylistItems() {
  const now = Date.now();
  if (cachedItems && now - lastFetchTime < CACHE_TTL_MS) {
    return cachedItems;
  }

  if (inFlightPromise) {
    return inFlightPromise;
  }

  inFlightPromise = fetchAndParseM3U().finally(() => {
    inFlightPromise = null;
  });

  return inFlightPromise;
}

const manifest = {
  id: "org.bongda.m3u",
  version: "1.7.3",
  name: "Thể Thao",
  description: "Trực tiếp bóng đá và thể thao bình luận tiếng Việt",
  logo: LOGO_ROUTE,
  background: BG_ROUTE,
  types: [MEDIA_TYPE],
  catalogs: [
    {
      type: MEDIA_TYPE,
      id: CATALOG_ID,
      name: CATALOG_NAME,
      posterShape: "landscape",
      extra: [
        { name: "search", isRequired: false },
        { name: "skip", isRequired: false }
      ]
    }
  ],
  resources: ["catalog", "meta", "stream"],
  idPrefixes: ["m3u_"]
};

const builder = new addonBuilder(manifest);

// 1. Danh mục (Catalog + Tìm kiếm + Phân trang skip)
builder.defineCatalogHandler(async ({ type, id, extra }) => {
  if (type !== MEDIA_TYPE || id !== CATALOG_ID) {
    return { metas: [] };
  }

  let items = await getPlaylistItems();

  if (extra && extra.search) {
    const q = extra.search.trim().toLowerCase();
    items = items.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.matchName.toLowerCase().includes(q) ||
        (item.group && item.group.toLowerCase().includes(q)) ||
        item.streams.some((s) => (s.fullName || "").toLowerCase().includes(q))
    );
  }

  const skip = extra && extra.skip ? Math.max(0, parseInt(extra.skip, 10) || 0) : 0;
  if (skip > 0) {
    items = items.slice(skip);
  }

  const metas = items.map((item) => ({
    id: item.id,
    type: MEDIA_TYPE,
    name: item.name,
    poster: buildAssetUrl(null, item.posterRoute || LOGO_ROUTE),
    posterShape: "landscape",
    background: buildAssetUrl(null, item.backgroundRoute || BG_ROUTE),
    genres: [CATALOG_NAME],
    behaviorHints: {
      isLive: true
    }
  }));

  return { metas };
});

// 2. Chi tiết trận đấu (Meta)
builder.defineMetaHandler(async ({ type, id }) => {
  if (type !== MEDIA_TYPE || !id || !id.startsWith("m3u_")) {
    return { meta: null };
  }

  const items = await getPlaylistItems();
  const found = items.find((item) => item.id === id);

  const legacyDecoded = !found && id.length > 20 ? decodeBase64UrlSafe(id.slice(4)) : null;
  const displayName = found ? found.name : legacyDecoded || "Trận đấu trực tiếp";

  return {
    meta: {
      id,
      type: MEDIA_TYPE,
      name: displayName,
      poster: buildAssetUrl(null, LOGO_ROUTE),
      posterShape: "landscape",
      background: buildAssetUrl(null, BG_ROUTE),
      description: found
        ? `${CATALOG_NAME} • Nhóm: ${CATALOG_NAME} • Số luồng: ${found.streams.length}`
        : `${CATALOG_NAME} • Luồng phát trực tiếp`,
      behaviorHints: {
        isLive: true
      }
    }
  };
});

// 3. Danh sách luồng phát (Stream)
builder.defineStreamHandler(async ({ type, id }) => {
  if (type !== MEDIA_TYPE || !id || !id.startsWith("m3u_")) {
    return { streams: [] };
  }

  const items = await getPlaylistItems();
  const found = items.find((item) => item.id === id);

  if (!found || !found.streams.length) {
    return { streams: [] };
  }

  const streams = found.streams.map((streamObj, idx) => {
    const casterPart =
      streamObj.casterLabel ||
      (found.streams.length > 1 ? `Link ${idx + 1}` : "Xem Trực Tiếp");
    const streamLabel = `⚽ ${casterPart}`;

    const streamItem = {
      name: streamLabel,
      title: streamObj.fullName || found.name,
      url: streamObj.url,
      behaviorHints: {
        notWebReady: false
      }
    };

    if (streamObj.headers && Object.keys(streamObj.headers).length > 0) {
      streamItem.behaviorHints.proxyHeaders = {
        request: streamObj.headers
      };
    }

    return streamItem;
  });

  return { streams };
});

const router = getRouter(builder.getInterface());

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

  if (cleanUrl === "/manifest.json") {
    const dynamicManifest = {
      ...manifest,
      logo: buildAssetUrl(req, LOGO_ROUTE),
      background: buildAssetUrl(req, BG_ROUTE)
    };
    const json = JSON.stringify(dynamicManifest);
    res.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*"
    });
    return res.end(json);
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

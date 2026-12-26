var GEMINI_BASE_URL = "https://gemini.google.com";
var GEMINI_APP_URL = GEMINI_BASE_URL + "/app";
var GEMINI_BATCH_URL = GEMINI_BASE_URL + "/_/BardChatUi/data/batchexecute";
var GEMINI_STREAM_URL = GEMINI_BASE_URL + "/_/BardChatUi/data/assistant.lamda.BardFrontendService/StreamGenerate";

var STORAGE_TOKEN_KEY = "gw_v6_session_tokens";
var STORAGE_MODELS_KEY = "gw_v6_account_models";
var STORAGE_HIST_KEY = "gw_v6_chat_history";
var STORAGE_HIST_MAP_KEY = "gw_v6_chat_history_map";
var STORAGE_REQID_KEY = "gw_v6_reqid";
var STORAGE_CLIENT_UUID_KEY = "gw_v6_client_uuid";
var STORAGE_HIST_LOCK_KEY = "gw_v6_hist_lock";
var STORAGE_MAP_LOCK_KEY = "gw_v6_map_lock";
var STORAGE_RESET_STATE_KEY = "gw_v6_reset_applied";
var HIST_LOCK_TTL_MS = 120000;
var HIST_LOCK_WAIT_MAX_MS = 95000;
var MAP_LOCK_TTL_MS = 5000;
var MAP_LOCK_WAIT_MAX_MS = 4000;

var TOKEN_TTL_MS = 12 * 60 * 1000;
var MODELS_TTL_MS = 20 * 60 * 1000;

var BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36";

function gwStorageGet(key) {
    try {
        if (typeof localStorage !== "undefined" && localStorage) {
            if (typeof localStorage.get === "function") return localStorage.get(key);
            if (typeof localStorage.getItem === "function") return localStorage.getItem(key);
        }
    } catch (e) {}
    return null;
}

function gwStorageSet(key, val) {
    try {
        if (typeof localStorage !== "undefined" && localStorage) {
            if (typeof localStorage.set === "function") {
                localStorage.set(key, String(val));
                return;
            }
            if (typeof localStorage.setItem === "function") {
                localStorage.setItem(key, String(val));
            }
        }
    } catch (e) {}
}

function gwSleepMs(ms) {
    try {
        if (typeof sleep === "function") {
            sleep(ms);
            return;
        }
    } catch (e) {}
    try {
        if (typeof java !== "undefined" && java && java.lang && java.lang.Thread) {
            java.lang.Thread.sleep(ms);
            return;
        }
    } catch (e2) {}
    var end = new Date().getTime() + ms;
    while (new Date().getTime() < end) {}
}

function gwLockKeyForSession(sessionKey) {
    return STORAGE_HIST_LOCK_KEY + "_" + gwNormalizeSessionKey(sessionKey);
}

function gwAcquireNamedLock(lockKey, ownerId, waitMaxMs, ttlMs, pollMs) {
    var deadline = new Date().getTime() + waitMaxMs;
    while (new Date().getTime() < deadline) {
        var raw = gwStorageGet(lockKey);
        var now = new Date().getTime();
        var busy = false;
        if (raw) {
            try {
                var obj = JSON.parse(raw);
                if (obj && obj.owner && obj.owner !== ownerId && (now - (obj.ts || 0)) < ttlMs) {
                    busy = true;
                }
            } catch (e) {}
        }
        if (!busy) {
            gwStorageSet(lockKey, JSON.stringify({ owner: ownerId, ts: now }));
            gwSleepMs(35);
            var verifyRaw = gwStorageGet(lockKey);
            if (verifyRaw) {
                try {
                    var verifyObj = JSON.parse(verifyRaw);
                    if (verifyObj && verifyObj.owner === ownerId) {
                        return true;
                    }
                } catch (e2) {}
            }
        }
        gwSleepMs(pollMs);
    }
    // Het thoi gian cho -> ghi de khoa de tranh treo
    gwStorageSet(lockKey, JSON.stringify({ owner: ownerId, ts: new Date().getTime() }));
    return true;
}

function gwReleaseNamedLock(lockKey, ownerId) {
    try {
        var raw = gwStorageGet(lockKey);
        if (raw) {
            var obj = JSON.parse(raw);
            if (obj && obj.owner === ownerId) {
                gwStorageSet(lockKey, "");
            }
        }
    } catch (e) {
        gwStorageSet(lockKey, "");
    }
}

function gwAcquireHistoryLock(ownerId, sessionKey) {
    return gwAcquireNamedLock(gwLockKeyForSession(sessionKey), ownerId, HIST_LOCK_WAIT_MAX_MS, HIST_LOCK_TTL_MS, 250);
}

function gwReleaseHistoryLock(ownerId, sessionKey) {
    gwReleaseNamedLock(gwLockKeyForSession(sessionKey), ownerId);
}

function gwWithMapLock(fn) {
    var owner = gwUuid4();
    gwAcquireNamedLock(STORAGE_MAP_LOCK_KEY, owner, MAP_LOCK_WAIT_MAX_MS, MAP_LOCK_TTL_MS, 40);
    try {
        return fn();
    } finally {
        gwReleaseNamedLock(STORAGE_MAP_LOCK_KEY, owner);
    }
}

// Chi xoa lich su DUNG 1 LAN khi nguoi dung vua gat nut reset_history tu Tat -> Bat
// (tranh bay toggle trong vBook bi quen tat lam xoa lich su moi chuong)
function gwHandleResetHistoryToggle(resetHistoryEnabled, sessionKey) {
    var emptyCidToDelete = "";
    gwWithMapLock(function () {
        var applied = gwStorageGet(STORAGE_RESET_STATE_KEY);
        if (resetHistoryEnabled) {
            if (applied !== "1") {
                var k = gwNormalizeSessionKey(sessionKey);
                var map = gwReadHistoryMap();
                var prev = map[k];
                if (prev && prev.cid && (!prev.turns || prev.turns === 0)) {
                    emptyCidToDelete = prev.cid;
                }
                gwClearHistoryUnsafe(sessionKey, false);
                gwStorageSet(STORAGE_RESET_STATE_KEY, "1");
            }
        } else if (applied === "1") {
            gwStorageSet(STORAGE_RESET_STATE_KEY, "0");
        }
    });
    if (emptyCidToDelete) {
        gwDeleteConversationBestEffort(emptyCidToDelete);
    }
}

function gwNextReqId() {
    var saved = parseInt(gwStorageGet(STORAGE_REQID_KEY), 10);
    var nextId;
    if (isNaN(saved) || saved < 100000 || saved > 90000000) {
        nextId = Math.floor(100000 + Math.random() * 899999);
    } else {
        nextId = saved + 100000;
    }
    gwStorageSet(STORAGE_REQID_KEY, nextId);
    return nextId;
}

function gwUuid4() {
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function (c) {
        var r = Math.floor(Math.random() * 16);
        var v = (c === "x") ? r : ((r & 0x3) | 0x8);
        return v.toString(16);
    }).toUpperCase();
}

function gwRandomHex32() {
    var hex = "";
    for (var i = 0; i < 32; i++) {
        hex += Math.floor(Math.random() * 16).toString(16);
    }
    return hex;
}

function gwGetClientUuid() {
    var saved = gwStorageGet(STORAGE_CLIENT_UUID_KEY);
    if (saved && saved.length === 36) return saved;
    var u = gwUuid4();
    gwStorageSet(STORAGE_CLIENT_UUID_KEY, u);
    return u;
}

function gwNormalizeSessionKey(sessionKey) {
    if (!sessionKey || !String(sessionKey).trim()) return "default";
    return String(sessionKey).trim().replace(/\s+/g, " ").toLowerCase();
}

function gwPruneHistoryMap(rawSessionList) {
    gwWithMapLock(function () {
        var map = gwReadHistoryMap();
        var valid = { "default": true };
        if (rawSessionList && String(rawSessionList).trim()) {
            var lines = String(rawSessionList).split(/\r?\n/);
            for (var i = 0; i < lines.length; i++) {
                var k = gwNormalizeSessionKey(lines[i]);
                if (k) valid[k] = true;
            }
        }
        var changed = false;
        for (var key in map) {
            if (map.hasOwnProperty(key) && !valid[key]) {
                delete map[key];
                changed = true;
            }
        }
        if (changed) {
            gwWriteHistoryMap(map);
        }
    });
}

function gwReadHistoryMap() {
    var raw = gwStorageGet(STORAGE_HIST_MAP_KEY);
    if (!raw) return {};
    try {
        var obj = JSON.parse(raw);
        if (obj && typeof obj === "object") return obj;
    } catch (e) {}
    return {};
}

function gwWriteHistoryMap(mapObj) {
    gwStorageSet(STORAGE_HIST_MAP_KEY, JSON.stringify(mapObj || {}));
}

function gwClearHistoryUnsafe(sessionKey, preserveGlossary) {
    var k = gwNormalizeSessionKey(sessionKey);
    var map = gwReadHistoryMap();
    var prevGlossary = (preserveGlossary && map[k] && map[k].glossary) ? map[k].glossary : "";
    if (preserveGlossary && prevGlossary) {
        var kept = {
            cid: "",
            rid: "",
            rcid: "",
            modelId: "",
            turns: 0,
            glossary: prevGlossary,
            promptSig: ""
        };
        map[k] = kept;
        gwWriteHistoryMap(map);
        if (k === "default") {
            gwStorageSet(STORAGE_HIST_KEY, JSON.stringify(kept));
        }
        return;
    }
    if (k === "default") {
        gwStorageSet(STORAGE_HIST_KEY, "");
    }
    if (map[k]) {
        delete map[k];
        gwWriteHistoryMap(map);
    }
}

function gwClearHistory(sessionKey, preserveGlossary) {
    gwWithMapLock(function () {
        gwClearHistoryUnsafe(sessionKey, preserveGlossary);
    });
}

function gwLoadHistory(sessionKey) {
    var k = gwNormalizeSessionKey(sessionKey);
    var map = gwReadHistoryMap();
    var obj = map[k];
    if (!obj && k === "default") {
        var legacy = gwStorageGet(STORAGE_HIST_KEY);
        if (legacy) {
            try { obj = JSON.parse(legacy); } catch (e) {}
        }
    }
    if (!obj) return { cid: "", rid: "", rcid: "", modelId: "", turns: 0, glossary: "", promptSig: "" };
    return {
        cid: obj.cid || "",
        rid: obj.rid || "",
        rcid: obj.rcid || "",
        modelId: obj.modelId || "",
        turns: obj.turns || 0,
        glossary: obj.glossary || "",
        promptSig: obj.promptSig || ""
    };
}

function gwSaveHistory(cid, rid, rcid, modelId, turns, sessionKey) {
    gwWithMapLock(function () {
        var k = gwNormalizeSessionKey(sessionKey);
        var map = gwReadHistoryMap();
        var prev = map[k] || {};
        var entry = {
            cid: cid || "",
            rid: rid || "",
            rcid: rcid || "",
            modelId: modelId || "",
            turns: turns || 0,
            glossary: prev.glossary || "",
            promptSig: prev.promptSig || ""
        };
        map[k] = entry;
        gwWriteHistoryMap(map);
        if (k === "default") {
            gwStorageSet(STORAGE_HIST_KEY, JSON.stringify(entry));
        }
    });
}

function gwRestoreHistory(sessionKey, snapshot) {
    gwWithMapLock(function () {
        var k = gwNormalizeSessionKey(sessionKey);
        var map = gwReadHistoryMap();
        if (!snapshot || (!snapshot.cid && !snapshot.glossary)) {
            if (k === "default") {
                gwStorageSet(STORAGE_HIST_KEY, "");
            }
            if (map[k]) {
                delete map[k];
                gwWriteHistoryMap(map);
            }
            return;
        }
        var entry = {
            cid: snapshot.cid || "",
            rid: snapshot.rid || "",
            rcid: snapshot.rcid || "",
            modelId: snapshot.modelId || "",
            turns: snapshot.turns || 0,
            glossary: snapshot.glossary || "",
            promptSig: snapshot.promptSig || ""
        };
        map[k] = entry;
        gwWriteHistoryMap(map);
        if (k === "default") {
            gwStorageSet(STORAGE_HIST_KEY, JSON.stringify(entry));
        }
    });
}

function gwSetSessionMeta(sessionKey, glossary, promptSig) {
    gwWithMapLock(function () {
        var k = gwNormalizeSessionKey(sessionKey);
        var map = gwReadHistoryMap();
        var entry = map[k] || { cid: "", rid: "", rcid: "", modelId: "", turns: 0, glossary: "", promptSig: "" };
        if (glossary !== null && glossary !== undefined) {
            entry.glossary = String(glossary);
        }
        if (promptSig !== null && promptSig !== undefined) {
            entry.promptSig = String(promptSig);
        }
        map[k] = entry;
        gwWriteHistoryMap(map);
        if (k === "default") {
            gwStorageSet(STORAGE_HIST_KEY, JSON.stringify(entry));
        }
    });
}

function gwFormEncode(params) {
    var parts = [];
    for (var k in params) {
        if (params.hasOwnProperty(k)) {
            parts.push(encodeURIComponent(k) + "=" + encodeURIComponent(params[k]));
        }
    }
    return parts.join("&") + "&";
}

function gwBaseHeaders(isApi) {
    var h = {
        "User-Agent": BROWSER_UA,
        "Accept-Language": "vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7"
    };
    if (isApi) {
        h["Content-Type"] = "application/x-www-form-urlencoded;charset=UTF-8";
        h["X-Same-Domain"] = "1";
        h["Origin"] = GEMINI_BASE_URL;
        h["Referer"] = GEMINI_APP_URL;
        h["Accept"] = "*/*";
        h["Sec-Fetch-Dest"] = "empty";
        h["Sec-Fetch-Mode"] = "cors";
        h["Sec-Fetch-Site"] = "same-origin";
    } else {
        h["Accept"] = "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8";
        h["Sec-Fetch-Dest"] = "document";
        h["Sec-Fetch-Mode"] = "navigate";
        h["Sec-Fetch-Site"] = "none";
    }
    return h;
}

function gwInferModeCategory(name) {
    var s = (name || "").toLowerCase();
    if (!s || s.indexOf("auto") !== -1 || s.indexOf("tự động") !== -1) return 4;
    if (s.indexOf("carbon") !== -1 || s.indexOf("argon") !== -1 || s.indexOf("ultra") !== -1) return 8;
    if (s.indexOf("neon") !== -1 || s.indexOf("pro") !== -1) return 3;
    if (s.indexOf("thinking") !== -1 || s.indexOf("reason") !== -1) return 2;
    if (s.indexOf("lite") !== -1) return 6;
    return 1; // Fast / Helium / Hydrogen / Flash
}

// Ma cap do tu duy chuan giao thuc Gemini Web (payload[24] / inner[80] / header[15]):
// Low = 1, Medium = 4, High = 2, Default = null
function gwResolveThinkLevel(styleId) {
    var st = (styleId || "default").toLowerCase().trim();
    if (st === "low") return 1;
    if (st === "medium") return 4;
    if (st === "high") return 2;
    return null;
}

function gwBuildModelHeader(modelId, modeCategory, thinkLevel, tierCode, bl, isTempChat) {
    var arr = [
        1,
        null,
        null,
        null,
        modelId ? modelId : null,
        null,
        null,
        isTempChat ? 1 : 0, // 1 = Temporary Chat (khong luu lich su), 0 = phien chat thuong
        [4, 5, 6, 8, 16, 19, 20, 4, 5, 6, 8, 16, 19, 20],
        null,
        null,
        tierCode ? tierCode : null,
        null,
        null,
        modeCategory ? modeCategory : null,
        (thinkLevel !== null && thinkLevel !== undefined) ? thinkLevel : null,
        gwGetClientUuid(),
        bl ? [bl] : null
    ];
    return JSON.stringify(arr);
}

function gwFetchSessionTokens(forceRefresh) {
    if (!forceRefresh) {
        var cached = gwStorageGet(STORAGE_TOKEN_KEY);
        if (cached) {
            try {
                var parsed = JSON.parse(cached);
                if (parsed && parsed.snlm0e && (new Date().getTime() - parsed.ts) < TOKEN_TTL_MS) {
                    return parsed;
                }
            } catch (e) {}
        }
    }

    var res = fetch(GEMINI_APP_URL, {
        method: "GET",
        headers: gwBaseHeaders(false)
    });

    if (!res || !res.ok) {
        throw new Error("Không tải được trang Gemini Web (HTTP " + (res ? res.status : "null") + ").");
    }

    var html = res.text();
    var snMatch = html.match(/"SNlM0e":"([^"]+)"/);
    if (!snMatch || !snMatch[1]) {
        throw new Error("Chưa đăng nhập Gemini Web hoặc cookie đã hết hạn. Hãy mở https://gemini.google.com trong trình duyệt của vBook và đăng nhập lại.");
    }

    var blMatch = html.match(/"cfb2h":"([^"]+)"/);
    var sidMatch = html.match(/"FdrFJe":"([^"]+)"/);

    var tokens = {
        snlm0e: snMatch[1],
        bl: (blMatch && blMatch[1]) ? blMatch[1] : "",
        fsid: (sidMatch && sidMatch[1]) ? sidMatch[1] : "",
        ts: new Date().getTime()
    };

    gwStorageSet(STORAGE_TOKEN_KEY, JSON.stringify(tokens));
    return tokens;
}

function gwScoreModelName(name) {
    var s = (name || "").toLowerCase();
    if (s.indexOf("carbon") !== -1 || s.indexOf("ultra") !== -1) return 96;
    if (s.indexOf("argon") !== -1 || s.indexOf("neon") !== -1) return 94;
    if (s.indexOf("pro") !== -1) return 90;
    if (s.indexOf("thinking") !== -1) return 82;
    if (s.indexOf("helium") !== -1) return 78;
    if (s.indexOf("hydrogen") !== -1) return 75;
    if (s.indexOf("flash-lite") !== -1 || s.indexOf("lite") !== -1) return 40;
    if (s.indexOf("flash") !== -1 || s.indexOf("fast") !== -1) return 65;
    return 55;
}

function gwIsHexModelId(val) {
    return typeof val === "string" && /^[0-9a-f]{16}$/i.test(val);
}

function gwIsValidModelLabel(str) {
    if (typeof str !== "string") return false;
    var s = str.trim();
    if (s.length < 3 || s.length > 48) return false;
    if (/^https?:\/\//i.test(s) || /^c_|^r_|^rc_/.test(s)) return false;
    if (!/^[a-zA-Z0-9\s\.\-\(\)\+\u00C0-\u024F\u1E00-\u1EFF]+$/.test(s)) return false;
    return /(gemini|flash|pro|thinking|fast|ultra|helium|hydrogen|neon|argon|carbon|gemma)/i.test(s);
}

// Chi kiem tra chuoi upsell / khoa ro rang (TUYET DOI KHONG coi boolean false la khoa,
// vi row[7]/row[15] la co "New" badge: false = model binh thuong nhu 4 Hydrogen, true = model moi!)
function gwHasExplicitUpsell(node, depth) {
    if (node === null || node === undefined || depth > 5) return false;
    if (typeof node === "string") {
        var low = node.toLowerCase();
        if (low.indexOf("one.google.com") !== -1 ||
            low.indexOf("upsell") !== -1 ||
            low.indexOf("upgrade") !== -1 ||
            low.indexOf("nâng cấp") !== -1 ||
            low.indexOf("mở khóa") !== -1 ||
            low.indexOf("subscribe") !== -1 ||
            low.indexOf("locked") !== -1 ||
            low.indexOf("unavailable") !== -1) {
            return true;
        }
        return false;
    }
    if (Object.prototype.toString.call(node) === "[object Array]") {
        for (var i = 0; i < node.length; i++) {
            if (gwHasExplicitUpsell(node[i], depth + 1)) return true;
        }
    }
    return false;
}

function gwExtractBatchFrames(rawText) {
    var cleaned = rawText.replace(/^\)\]\}'\s*/, "");
    var lines = cleaned.split("\n");
    var frames = [];
    for (var i = 0; i < lines.length; i++) {
        var line = lines[i].trim();
        if (!line || line.charAt(0) !== "[") continue;
        try {
            var outer = JSON.parse(line);
            if (outer && outer.length) {
                for (var j = 0; j < outer.length; j++) {
                    var item = outer[j];
                    if (item && item[0] === "wrb.fr") {
                        if (item[2]) {
                            try {
                                frames.push({ rpc: item[1] || "", data: JSON.parse(item[2]), err: null });
                            } catch (eIn) {}
                        } else if (item[5] && item[5].length) {
                            frames.push({ rpc: item[1] || "", data: null, err: item[5][0] });
                        }
                    } else if (item && item[0] === "e") {
                        frames.push({ rpc: "", data: null, err: item[1] });
                    }
                }
            }
        } catch (eLine) {}
    }
    return frames;
}

// Lay goi tai khoan qua jSf9Qc: tier 1=Free, 4=AI Plus, 2=AI Pro, 3/6=AI Ultra
function gwFetchAccountTier(tokens) {
    var reqId = gwNextReqId();
    var q = [
        "rpcids=jSf9Qc",
        "source-path=%2Fusage",
        "hl=en",
        "_reqid=" + reqId,
        "rt=c"
    ];
    if (tokens.bl) q.push("bl=" + encodeURIComponent(tokens.bl));
    if (tokens.fsid) q.push("f.sid=" + encodeURIComponent(tokens.fsid));

    var url = GEMINI_BATCH_URL + "?" + q.join("&");
    var fReq = JSON.stringify([[["jSf9Qc", "[]", null, "generic"]]]);
    var bodyStr = gwFormEncode({
        "f.req": fReq,
        "at": tokens.snlm0e
    });

    try {
        var res = fetch(url, {
            method: "POST",
            headers: gwBaseHeaders(true),
            body: bodyStr
        });
        if (res && res.ok) {
            var frames = gwExtractBatchFrames(res.text());
            for (var i = 0; i < frames.length; i++) {
                var fr = frames[i];
                if (fr.data && typeof fr.data[0] === "number" && fr.data[0] > 0) {
                    return fr.data[0];
                }
            }
        }
    } catch (e) {}
    return 0;
}

// Doc tap cac mode duoc mo khoa trong Chat tu payload[24] cua otAQ7b
function gwExtractPolicyChatModes(payload24) {
    var modes = {};
    var count = 0;
    if (!payload24 || Object.prototype.toString.call(payload24) !== "[object Array]") {
        return { modes: modes, count: 0 };
    }
    var list = payload24[1];
    if (!list || Object.prototype.toString.call(list) !== "[object Array]") {
        return { modes: modes, count: 0 };
    }
    for (var i = 0; i < list.length; i++) {
        var entry = list[i];
        if (!entry || Object.prototype.toString.call(entry) !== "[object Array]") continue;
        var header = entry[0];
        var surfaceArr = entry[3];
        var isChat = !surfaceArr || (Object.prototype.toString.call(surfaceArr) === "[object Array]" && surfaceArr[0] === 1);
        if (!isChat || !header || Object.prototype.toString.call(header) !== "[object Array]") continue;
        var modeNum = header[1];
        if (typeof modeNum === "number" && modeNum > 0) {
            if (!modes[modeNum]) {
                modes[modeNum] = true;
                count++;
            }
        }
    }
    return { modes: modes, count: count };
}

function gwIsModeAllowedForTier(modeNum, label, tierCode) {
    // tier 1 = Free, tier 4 = Google AI Plus: chi mo khoa Auto / Fast / Helium / Hydrogen / Flash-Lite
    // (4 Neon [mode 3] va 4 Carbon/Argon [mode 8] bi khoa tren Free va Plus)
    if (tierCode === 1 || tierCode === 4) {
        if (modeNum === 3 || modeNum === 8) return false;
        var low = (label || "").toLowerCase();
        if (low.indexOf("neon") !== -1 || low.indexOf("carbon") !== -1 || low.indexOf("argon") !== -1 || low.indexOf("ultra") !== -1) {
            return false;
        }
    }
    return true;
}

// Phan tich dung tung hang trong payload[15] theo cau truc thuc te cua otAQ7b:
// row[0] = hex hash, row[4] = trang thai (2 = kha dung), row[11] = displayName, row[17] = mode, row[19] = fallback displayName
function gwParsePayload15Rows(rows, tierCode, policyChatModes) {
    var result = [];
    if (!rows || Object.prototype.toString.call(rows) !== "[object Array]") return result;

    var seenIds = {};
    var seenNames = {};
    for (var i = 0; i < rows.length; i++) {
        var row = rows[i];
        if (!row || Object.prototype.toString.call(row) !== "[object Array]") continue;

        var hexId = gwIsHexModelId(row[0]) ? row[0] : "";
        if (!hexId || seenIds[hexId]) continue;

        var rawLabel = "";
        if (typeof row[11] === "string" && gwIsValidModelLabel(row[11])) {
            rawLabel = row[11].trim();
        } else if (typeof row[19] === "string" && gwIsValidModelLabel(row[19])) {
            rawLabel = row[19].trim();
        } else {
            for (var k = 1; k < row.length; k++) {
                if (typeof row[k] === "string" && gwIsValidModelLabel(row[k])) {
                    rawLabel = row[k].trim();
                    break;
                }
            }
        }
        if (!rawLabel) continue;

        // Loai hang bi gan upsell ro rang hoac bi tat (row[4] === 0)
        if (typeof row[4] === "number" && row[4] === 0) continue;
        if (gwHasExplicitUpsell(row, 0)) continue;

        var modeNum = (typeof row[17] === "number" && row[17] > 0) ? row[17] : gwInferModeCategory(rawLabel);

        // Loc theo goi tai khoan (Free / Plus khong hien 4 Neon, 4 Carbon bi khoa)
        if (!gwIsModeAllowedForTier(modeNum, rawLabel, tierCode)) continue;

        // Neu payload[24] co danh sach policy Chat va tier la Free/Plus hoac chua xac dinh, uu tien doi chieu
        if (policyChatModes && policyChatModes.count > 0 && (tierCode === 0 || tierCode === 1 || tierCode === 4)) {
            if (!policyChatModes.modes[modeNum] && modeNum !== 6) {
                continue;
            }
        }

        var normName = rawLabel.toLowerCase();
        if (seenNames[normName]) continue;
        seenIds[hexId] = true;
        seenNames[normName] = true;

        result.push({
            id: hexId,
            name: rawLabel,
            mode: modeNum,
            rank: gwScoreModelName(rawLabel)
        });
    }
    return result;
}

function gwDiscoverAccountInfo(tokens, forceRefresh) {
    if (!forceRefresh) {
        var cached = gwStorageGet(STORAGE_MODELS_KEY);
        if (cached) {
            try {
                var parsed = JSON.parse(cached);
                if (parsed && parsed.models && parsed.models.length > 0 && (new Date().getTime() - parsed.ts) < MODELS_TTL_MS) {
                    return {
                        models: parsed.models,
                        tier: parsed.tier || 0,
                        defaultMode: parsed.defaultMode || 4
                    };
                }
            } catch (e) {}
        }
    }

    var tierCode = gwFetchAccountTier(tokens);

    var reqId = gwNextReqId();
    var q = [
        "rpcids=otAQ7b",
        "source-path=%2Fapp",
        "hl=en",
        "_reqid=" + reqId,
        "rt=c"
    ];
    if (tokens.bl) q.push("bl=" + encodeURIComponent(tokens.bl));
    if (tokens.fsid) q.push("f.sid=" + encodeURIComponent(tokens.fsid));

    var url = GEMINI_BATCH_URL + "?" + q.join("&");
    var fReq = JSON.stringify([[["otAQ7b", "[1]", null, "generic"]]]);
    var bodyStr = gwFormEncode({
        "f.req": fReq,
        "at": tokens.snlm0e
    });

    var models = [];
    var defaultMode = 4;
    try {
        var res = fetch(url, {
            method: "POST",
            headers: gwBaseHeaders(true),
            body: bodyStr
        });

        if (res && res.ok) {
            var frames = gwExtractBatchFrames(res.text());
            for (var i = 0; i < frames.length; i++) {
                var fr = frames[i];
                if (fr.err === 1033) {
                    throw new Error("Tài khoản Google này đang bị Gemini Web chặn trạng thái (lỗi 1033).");
                }
                if (fr.data && Object.prototype.toString.call(fr.data) === "[object Array]") {
                    if (typeof fr.data[0] === "number" && fr.data[0] > 0) {
                        defaultMode = fr.data[0];
                    }
                    if (fr.data[15]) {
                        var policyInfo = gwExtractPolicyChatModes(fr.data[24]);
                        models = gwParsePayload15Rows(fr.data[15], tierCode, policyInfo);
                    }
                }
            }
        }
    } catch (e) {
        if (String(e.message).indexOf("1033") !== -1) throw e;
    }

    models.sort(function (a, b) {
        return b.rank - a.rank;
    });

    if (models.length > 0) {
        gwStorageSet(STORAGE_MODELS_KEY, JSON.stringify({
            models: models,
            tier: tierCode,
            defaultMode: defaultMode,
            ts: new Date().getTime()
        }));
    }

    return {
        models: models,
        tier: tierCode,
        defaultMode: defaultMode
    };
}

function gwDiscoverAccountModels(tokens, forceRefresh) {
    return gwDiscoverAccountInfo(tokens, forceRefresh).models;
}

function gwResolveModelChain(selectedModelId, accountInfo) {
    var req = (selectedModelId || "auto").trim();
    var list = (accountInfo && accountInfo.models) ? accountInfo.models.slice(0) : [];
    var defMode = (accountInfo && accountInfo.defaultMode) ? accountInfo.defaultMode : 4;

    if (!req || req === "auto") {
        return [{ id: "", name: "Tự động", mode: defMode, rank: 100 }];
    }

    var primary = [];
    for (var i = 0; i < list.length; i++) {
        if (list[i].id === req) {
            primary.push(list[i]);
            break;
        }
    }
    if (primary.length === 0 && gwIsHexModelId(req)) {
        primary.push({ id: req, name: "Model (" + req + ")", mode: 1, rank: 100 });
    }
    if (primary.length > 0) {
        return primary;
    }
    return [{ id: "", name: "Tự động", mode: defMode, rank: 100 }];
}

function gwParseStreamResponse(rawText) {
    var frames = gwExtractBatchFrames(rawText);
    var bestText = "";
    var cid = "";
    var rid = "";
    var rcid = "";
    var errCode = null;

    for (var i = 0; i < frames.length; i++) {
        var fr = frames[i];
        if (fr.err) {
            errCode = fr.err;
            continue;
        }
        var f = fr.data;
        if (!f) continue;

        if (f[1] && f[1].length >= 2) {
            if (f[1][0]) cid = f[1][0];
            if (f[1][1]) rid = f[1][1];
        }
        if (f[4] && f[4].length > 0 && f[4][0]) {
            var cand = f[4][0];
            if (cand[0]) rcid = cand[0];
            if (cand[1] && cand[1][0] && typeof cand[1][0] === "string") {
                if (cand[1][0].length >= bestText.length) {
                    bestText = cand[1][0];
                }
            }
        }
    }

    if (!bestText) {
        var err = new Error(errCode ? ("Gemini Web lỗi mã " + errCode) : "Phản hồi rỗng từ Gemini Web (cookie hết hạn hoặc bị giới hạn tạm thời).");
        err.geminiCode = errCode || 0;
        err.isEmptyResponse = true;
        throw err;
    }

    return {
        text: bestText,
        cid: cid,
        rid: rid,
        rcid: rcid
    };
}

function gwDeleteConversationBestEffort(cid, tokensOpt) {
    if (!cid || !String(cid).trim()) return false;
    try {
        var tokens = tokensOpt || gwFetchSessionTokens(false);
        if (!tokens || !tokens.snlm0e) return false;
        var reqId = gwNextReqId();
        var q = [
            "rpcids=GzXR5e",
            "source-path=%2Fapp",
            "hl=vi",
            "_reqid=" + reqId,
            "rt=c"
        ];
        if (tokens.bl) q.push("bl=" + encodeURIComponent(tokens.bl));
        if (tokens.fsid) q.push("f.sid=" + encodeURIComponent(tokens.fsid));
        var url = GEMINI_BATCH_URL + "?" + q.join("&");
        var fReq = JSON.stringify([[["GzXR5e", JSON.stringify([String(cid).trim()]), null, "generic"]]]);
        var bodyStr = gwFormEncode({
            "f.req": fReq,
            "at": tokens.snlm0e
        });
        var res = fetch(url, {
            method: "POST",
            headers: gwBaseHeaders(true),
            body: bodyStr
        });
        return !!(res && res.ok);
    } catch (e) {
        return false;
    }
}

function gwSendStream(prompt, tokens, modelObj, styleId, tierCode, keepHistory, forceNewChat, explicitSession, sessionKey, fallbackFullPrompt, isTempChat) {
    var tempChat = !!isTempChat;
    var prevHistSnapshot = (keepHistory && !tempChat) ? gwLoadHistory(sessionKey) : null;
    var hist;
    if (tempChat) {
        hist = { cid: "", rid: "", rcid: "", modelId: "", turns: 0 };
    } else if (explicitSession && explicitSession.cid) {
        hist = {
            cid: explicitSession.cid,
            rid: explicitSession.rid || "",
            rcid: explicitSession.rcid || "",
            modelId: modelObj ? (modelObj.id || "") : "",
            turns: explicitSession.turns || 1
        };
    } else {
        hist = (keepHistory && !forceNewChat) ? gwLoadHistory(sessionKey) : { cid: "", rid: "", rcid: "", modelId: "", turns: 0 };
    }
    var targetModelId = modelObj ? (modelObj.id || "") : "";
    var targetModelName = modelObj ? (modelObj.name || "Tự động") : "Tự động";
    var modeCategory = (modelObj && modelObj.mode) ? modelObj.mode : 4;
    var thinkLevel = gwResolveThinkLevel(styleId);

    // Chot an toan: bat cu khi nao mo phong chat moi (!hist.cid), luon gui fallbackFullPrompt (du bang quy tac + glossary)
    var promptToSend = (!hist.cid && fallbackFullPrompt) ? fallbackFullPrompt : prompt;

    var reqId = gwNextReqId();
    var q = ["hl=vi", "_reqid=" + reqId, "rt=c"];
    if (tokens.bl) q.push("bl=" + encodeURIComponent(tokens.bl));
    if (tokens.fsid) q.push("f.sid=" + encodeURIComponent(tokens.fsid));

    var url = GEMINI_STREAM_URL + "?" + q.join("&");

    // Cau truc 99 phan tu chuan giao thuc Gemini Web:
    // inner[17] = [[previousTurns]], inner[41] = [2] (luu lich su vao app),
    // inner[45] = 1 (Temporary Chat) hoac null (phien chat thuong),
    // inner[79] = modeCategory, inner[80] = thinkLevel (1=Thap, 4=Trung binh, 2=Cao)
    var inner = [];
    for (var idx = 0; idx < 99; idx++) inner.push(null);

    var requestUuid = gwUuid4();
    inner[0] = [promptToSend, 0, null, null, null, null, 0];
    inner[1] = ["vi"];
    inner[2] = hist.cid ? [hist.cid, hist.rid || "", hist.rcid || "", null, null, null, null, null, null, ""] : null;
    inner[4] = gwRandomHex32();
    inner[6] = [0];
    inner[7] = 1;
    inner[10] = 1;
    inner[11] = 0;
    inner[17] = [[hist.turns || 0]];
    inner[18] = 0;
    inner[27] = 1;
    inner[30] = [4, 16, 19];
    inner[41] = [2];
    inner[45] = tempChat ? 1 : null;
    inner[49] = 0;
    inner[53] = 0;
    inner[59] = requestUuid;
    inner[61] = [];
    inner[68] = 1;
    inner[79] = modeCategory;
    inner[80] = thinkLevel;
    inner[91] = 0;
    inner[96] = 1;
    inner[98] = 1;

    var fReq = JSON.stringify([null, JSON.stringify(inner)]);

    var headers = gwBaseHeaders(true);
    headers["x-goog-ext-525001261-jspb"] = gwBuildModelHeader(targetModelId, modeCategory, thinkLevel, tierCode, tokens.bl, tempChat);
    headers["x-goog-ext-525005358-jspb"] = JSON.stringify([requestUuid, 1]);
    headers["x-goog-ext-73010989-jspb"] = "[0]";
    headers["x-goog-ext-73010990-jspb"] = "[0,0,0]";

    var bodyStr = gwFormEncode({
        "f.req": fReq,
        "at": tokens.snlm0e
    });

    var res = fetch(url, {
        method: "POST",
        headers: headers,
        body: bodyStr
    });

    if (!res || !res.ok) {
        var status = res ? res.status : 0;
        var err = new Error("Lỗi HTTP " + status + " từ Gemini Web");
        err.httpStatus = status;
        throw err;
    }

    var parsed = gwParseStreamResponse(res.text());
    var nextTurns = (hist.turns || 0) + 1;
    if (keepHistory && !tempChat && parsed.cid) {
        gwSaveHistory(parsed.cid, parsed.rid, parsed.rcid, targetModelId, nextTurns, sessionKey);
    }
    parsed.usedModel = targetModelName;
    parsed.turns = nextTurns;
    parsed.prevHist = prevHistSnapshot;
    return parsed;
}

function geminiWebGenerate(prompt, selectedModelId, styleId, keepHistory, forceNewChat, explicitSession, sessionKey, fallbackFullPrompt, isTempChat, seedOptions) {
    var tempChat = !!isTempChat;
    var useLock = !!(keepHistory && !forceNewChat && !tempChat);
    var lockOwner = useLock ? gwUuid4() : "";
    if (useLock) {
        gwAcquireHistoryLock(lockOwner, sessionKey);
    }

    try {
        var tokens = gwFetchSessionTokens(false);
        var accountInfo = gwDiscoverAccountInfo(tokens, false);
        var chain = gwResolveModelChain(selectedModelId, accountInfo);
        var lastErr = null;
        var refreshedOnce = false;
        var retriedTransient = false;

        for (var i = 0; i < chain.length; i++) {
            var modelObj = chain[i];
            var triedHist = (explicitSession && explicitSession.cid)
                ? explicitSession
                : ((keepHistory && !forceNewChat && !tempChat) ? gwLoadHistory(sessionKey) : null);
            try {
                return gwSendStream(prompt, tokens, modelObj, styleId, accountInfo.tier, keepHistory, forceNewChat, explicitSession, sessionKey, fallbackFullPrompt, tempChat);
            } catch (e) {
                lastErr = e;
                if (e.geminiCode === 1050 && keepHistory && !forceNewChat && !tempChat) {
                    // Chi thu lai vao phien cu neu luong khac thuc su vua cap nhat rid/rcid moi (tranh gui lap vo ich ton token)
                    var latestHist = gwLoadHistory(sessionKey);
                    var hasNewerHist = !!(latestHist && latestHist.cid && (
                        !triedHist ||
                        latestHist.cid !== triedHist.cid ||
                        latestHist.rid !== triedHist.rid ||
                        latestHist.rcid !== triedHist.rcid
                    ));
                    if (hasNewerHist) {
                        try {
                            return gwSendStream(prompt, tokens, modelObj, styleId, accountInfo.tier, keepHistory, false, latestHist, sessionKey, fallbackFullPrompt, false);
                        } catch (eRetrySame) {
                            lastErr = eRetrySame;
                        }
                    }
                    // Chi xoa & mo phien moi neu khong phai luot va dong/explicitSession khong co fallbackFullPrompt
                    if (!(explicitSession && explicitSession.cid) || fallbackFullPrompt) {
                        // Neu phien cu bi hong 1050 ma chua co noi dung truyen (turns === 0) -> xoa phong rong tren Gemini Web
                        if (triedHist && triedHist.cid && (!triedHist.turns || triedHist.turns === 0)) {
                            gwDeleteConversationBestEffort(triedHist.cid, tokens);
                        }
                        // Giu lai glossary (bang xung ho) khi phien bi loi 1050 phai mo phien moi
                        gwClearHistory(sessionKey, true);
                        try {
                            if (seedOptions && seedOptions.seedPrompt) {
                                var seedRes = gwSendStream(seedOptions.seedPrompt, tokens, modelObj, styleId, accountInfo.tier, true, true, null, sessionKey, null, false);
                                if (seedRes && seedRes.cid) {
                                    gwSaveHistory(seedRes.cid, seedRes.rid, seedRes.rcid, modelObj ? (modelObj.id || "") : "", 0, sessionKey);
                                    if (seedOptions.promptSig) {
                                        gwSetSessionMeta(sessionKey, null, seedOptions.promptSig);
                                    }
                                }
                                return gwSendStream(prompt, tokens, modelObj, styleId, accountInfo.tier, keepHistory, false, null, sessionKey, null, false);
                            }
                            var resetPrompt = fallbackFullPrompt || prompt;
                            return gwSendStream(resetPrompt, tokens, modelObj, styleId, accountInfo.tier, keepHistory, true, null, sessionKey, fallbackFullPrompt, false);
                        } catch (e2) {
                            lastErr = e2;
                        }
                    }
                }
                if (!refreshedOnce && (e.httpStatus === 400 || e.httpStatus === 401 || e.httpStatus === 403)) {
                    refreshedOnce = true;
                    tokens = gwFetchSessionTokens(true);
                    accountInfo = gwDiscoverAccountInfo(tokens, true);
                    chain = gwResolveModelChain(selectedModelId, accountInfo);
                    i = -1;
                    continue;
                }
                if (!retriedTransient && e.geminiCode !== 1050 && e.httpStatus !== 400 && e.httpStatus !== 401 && e.httpStatus !== 403 && e.httpStatus !== 502 && e.httpStatus !== 503 && e.httpStatus !== 504) {
                    retriedTransient = true;
                    gwSleepMs(1200);
                    i--;
                    continue;
                }
            }
        }

        throw lastErr || new Error("Không thể kết nối tới Gemini Web.");
    } finally {
        if (useLock) {
            gwReleaseHistoryLock(lockOwner, sessionKey);
        }
    }
}
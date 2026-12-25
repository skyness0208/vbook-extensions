// Gemini Web client for vBook AI extension (Temporary Chat + Streaming + Auto Model Discovery)
// Pure ES5 for Rhino runtime compatibility.

var GEMINI_BASE_URL = "https://gemini.google.com";
var GEMINI_APP_URL = GEMINI_BASE_URL + "/app";
var GEMINI_BATCH_URL = GEMINI_BASE_URL + "/_/BardChatUi/data/batchexecute";
var GEMINI_STREAM_URL = GEMINI_BASE_URL + "/_/BardChatUi/data/assistant.lamda.BardFrontendService/StreamGenerate";

var STORAGE_TOKEN_KEY = "gw_ai_v1_session_tokens";
var STORAGE_MODELS_KEY = "gw_ai_v1_account_models";
var STORAGE_REQID_KEY = "gw_ai_v1_reqid";
var STORAGE_CLIENT_UUID_KEY = "gw_ai_v1_client_uuid";

var TOKEN_TTL_MS = 12 * 60 * 1000;
var MODELS_TTL_MS = 20 * 60 * 1000;

var BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36";

var AUTO_MODEL_LABEL = "Tự động (Auto)";

// Bang anh xa hex hash -> ten than thien (phong khi Google doi ten hoac chi tra ve ma hex)
var KNOWN_HEX_MODELS = {
    "56fdd199312815e2": { name: "Gemini Helium", mode: 1, rank: 78 },
    "797f3d0293f288ad": { name: "Gemini 4 Neon", mode: 3, rank: 94 },
    "95a4c0abcba24364": { name: "Gemini 4 Carbon", mode: 8, rank: 96 },
    "cf41b0e0dd7d53e5": { name: "Gemini 3.5 Flash-Lite", mode: 6, rank: 45 },
    "1d44b34bcaa1c04d": { name: AUTO_MODEL_LABEL, mode: 4, rank: 100 }
};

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

function gwGetConfig(key, fallback) {
    try {
        if (typeof localConfig !== "undefined" && localConfig && typeof localConfig.getItem === "function") {
            var val = localConfig.getItem(key, fallback);
            if (val !== null && val !== undefined && String(val).trim() !== "") {
                return String(val);
            }
        }
    } catch (e) {}
    return fallback;
}

function gwNextReqId() {
    var cur = parseInt(gwStorageGet(STORAGE_REQID_KEY) || "0", 10);
    if (isNaN(cur) || cur < 100000) {
        cur = 100000 + Math.floor(Math.random() * 700000);
    } else {
        cur += 100000;
        if (cur > 9999999) cur = 100000 + Math.floor(Math.random() * 500000);
    }
    gwStorageSet(STORAGE_REQID_KEY, String(cur));
    return cur;
}

function gwUuid4() {
    var hex = "0123456789abcdef";
    var out = "";
    for (var i = 0; i < 36; i++) {
        if (i === 8 || i === 13 || i === 18 || i === 23) {
            out += "-";
        } else if (i === 14) {
            out += "4";
        } else if (i === 19) {
            out += hex.charAt(8 + Math.floor(Math.random() * 4));
        } else {
            out += hex.charAt(Math.floor(Math.random() * 16));
        }
    }
    return out;
}

function gwRandomHex32() {
    var hex = "0123456789abcdef";
    var out = "";
    for (var i = 0; i < 32; i++) {
        out += hex.charAt(Math.floor(Math.random() * 16));
    }
    return out;
}

function gwGetClientUuid() {
    var saved = gwStorageGet(STORAGE_CLIENT_UUID_KEY);
    if (saved && saved.length === 36) return saved;
    var u = gwUuid4();
    gwStorageSet(STORAGE_CLIENT_UUID_KEY, u);
    return u;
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

function gwIsHexModelId(val) {
    return typeof val === "string" && /^[0-9a-f]{16}$/i.test(val);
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

function gwScoreModelName(name) {
    var s = (name || "").toLowerCase();
    if (s.indexOf("carbon") !== -1 || s.indexOf("ultra") !== -1) return 96;
    if (s.indexOf("argon") !== -1 || s.indexOf("neon") !== -1) return 94;
    if (s.indexOf("pro") !== -1) return 90;
    if (s.indexOf("thinking") !== -1) return 82;
    if (s.indexOf("helium") !== -1 || s.indexOf("heli") !== -1) return 78;
    if (s.indexOf("hydrogen") !== -1) return 75;
    if (s.indexOf("flash-lite") !== -1 || s.indexOf("lite") !== -1) return 45;
    if (s.indexOf("flash") !== -1 || s.indexOf("fast") !== -1) return 65;
    return 55;
}

function gwIsValidModelLabel(str) {
    if (typeof str !== "string") return false;
    var s = str.trim();
    if (s.length < 3 || s.length > 48) return false;
    if (/^https?:\/\//i.test(s) || /^c_|^r_|^rc_/.test(s)) return false;
    if (!/^[a-zA-Z0-9\s\.\-\(\)\+\u00C0-\u024F\u1E00-\u1EFF]+$/.test(s)) return false;
    return /(gemini|flash|pro|thinking|fast|ultra|helium|heli|hydrogen|neon|argon|carbon|gemma)/i.test(s);
}

function gwFormatModelDisplayName(hexId, rawLabel) {
    var label = (rawLabel || "").trim();
    var known = KNOWN_HEX_MODELS[String(hexId || "").toLowerCase()];
    if (!label && known) return known.name;
    if (/^helium$/i.test(label) || /^4\s*helium$/i.test(label) || /^heli$/i.test(label)) {
        return "Gemini Helium";
    }
    if (/^4\s*hydrogen$/i.test(label) || /^hydrogen$/i.test(label)) {
        if (String(hexId || "").toLowerCase() === "56fdd199312815e2") {
            return "Gemini Helium";
        }
        return "Gemini 4 Hydrogen";
    }
    if (/^4\s*neon$/i.test(label) || /^neon$/i.test(label)) return "Gemini 4 Neon";
    if (/^4\s*carbon$/i.test(label) || /^carbon$/i.test(label)) return "Gemini 4 Carbon";
    if (/^3\.5\s*flash[\s\-]*lite$/i.test(label)) return "Gemini 3.5 Flash-Lite";
    if (/^auto$/i.test(label) || /^tự động$/i.test(label)) return AUTO_MODEL_LABEL;
    return label || (known ? known.name : ("Model (" + hexId + ")"));
}

// Ma cap do tu duy chuan giao thuc Gemini Web: Low = 1, Medium = 4, High = 2, Default = null
function gwResolveThinkLevel(levelSetting) {
    var st = String(levelSetting || "").toLowerCase().trim();
    if (st.indexOf("thấp") !== -1 || st.indexOf("low") !== -1) return 1;
    if (st.indexOf("trung") !== -1 || st.indexOf("medium") !== -1) return 4;
    if (st.indexOf("cao") !== -1 || st.indexOf("high") !== -1) return 2;
    return null;
}

// Cau truc 18 phan tu chuan giao thuc Gemini Web (khop 100% voi gemini-web-translate-pro)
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
        headers: gwBaseHeaders(false),
        timeout: 20000
    });

    if (!res || !res.ok) {
        var err = new Error("Không tải được trang Gemini Web (HTTP " + (res ? res.status : "null") + ").");
        err.aiCode = "server";
        throw err;
    }

    var html = res.text();
    var snMatch = html.match(/"SNlM0e":"([^"]+)"/);
    if (!snMatch || !snMatch[1]) {
        var authErr = new Error("Chưa đăng nhập Gemini Web hoặc cookie đã hết hạn. Hãy mở https://gemini.google.com trong trình duyệt của vBook và đăng nhập lại.");
        authErr.aiCode = "key";
        throw authErr;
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

function gwExtractBatchFramesFromLine(line) {
    var out = [];
    if (!line) return out;
    var trimmed = String(line).replace(/^\)\]\}'\s*/, "").trim();
    if (!trimmed || trimmed.charAt(0) !== "[") return out;
    try {
        var outer = JSON.parse(trimmed);
        if (outer && outer.length) {
            for (var j = 0; j < outer.length; j++) {
                var item = outer[j];
                if (item && item[0] === "wrb.fr") {
                    if (item[2]) {
                        try {
                            out.push({ rpc: item[1] || "", data: JSON.parse(item[2]), err: null });
                        } catch (eIn) {}
                    } else if (item[5] && item[5].length) {
                        out.push({ rpc: item[1] || "", data: null, err: item[5][0] });
                    }
                } else if (item && item[0] === "e") {
                    out.push({ rpc: "", data: null, err: item[1] });
                }
            }
        }
    } catch (eLine) {}
    return out;
}

function gwExtractBatchFrames(rawText) {
    var cleaned = String(rawText || "").replace(/^\)\]\}'\s*/, "");
    var lines = cleaned.split("\n");
    var frames = [];
    for (var i = 0; i < lines.length; i++) {
        var part = gwExtractBatchFramesFromLine(lines[i]);
        for (var k = 0; k < part.length; k++) {
            frames.push(part[k]);
        }
    }
    return frames;
}

function gwFetchAccountTier(tokens) {
    var reqId = gwNextReqId();
    var q = ["rpcids=jSf9Qc", "source-path=%2Fusage", "hl=en", "_reqid=" + reqId, "rt=c"];
    if (tokens.bl) q.push("bl=" + encodeURIComponent(tokens.bl));
    if (tokens.fsid) q.push("f.sid=" + encodeURIComponent(tokens.fsid));

    var url = GEMINI_BATCH_URL + "?" + q.join("&");
    var fReq = JSON.stringify([[["jSf9Qc", "[]", null, "generic"]]]);
    var bodyStr = gwFormEncode({ "f.req": fReq, "at": tokens.snlm0e });

    try {
        var res = fetch(url, {
            method: "POST",
            headers: gwBaseHeaders(true),
            timeout: 15000,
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
    if (tierCode === 1 || tierCode === 4) {
        if (modeNum === 3 || modeNum === 8) return false;
        var low = (label || "").toLowerCase();
        if (low.indexOf("neon") !== -1 || low.indexOf("carbon") !== -1 || low.indexOf("argon") !== -1 || low.indexOf("ultra") !== -1) {
            return false;
        }
    }
    return true;
}

function gwParsePayload15Rows(rows, tierCode, policyChatModes) {
    var result = [];
    if (!rows || Object.prototype.toString.call(rows) !== "[object Array]") return result;

    var seenIds = {};
    var seenNames = {};
    var nameSlots = [2, 1, 19, 12, 10, 11];

    for (var i = 0; i < rows.length; i++) {
        var row = rows[i];
        if (!row || Object.prototype.toString.call(row) !== "[object Array]") continue;

        var hexId = gwIsHexModelId(row[0]) ? String(row[0]).toLowerCase() : "";
        if (!hexId || seenIds[hexId]) continue;

        if (typeof row[4] === "number" && row[4] === 0) continue;
        if (gwHasExplicitUpsell(row, 0)) continue;

        var rawLabel = "";
        for (var s = 0; s < nameSlots.length; s++) {
            var slotIdx = nameSlots[s];
            if (typeof row[slotIdx] === "string" && gwIsValidModelLabel(row[slotIdx])) {
                rawLabel = row[slotIdx].trim();
                break;
            }
        }
        if (!rawLabel) {
            for (var k = 1; k < row.length; k++) {
                if (typeof row[k] === "string" && gwIsValidModelLabel(row[k])) {
                    rawLabel = row[k].trim();
                    break;
                }
            }
        }

        var known = KNOWN_HEX_MODELS[hexId];
        if (!rawLabel && known) {
            rawLabel = known.name;
        }
        if (!rawLabel) continue;

        var displayName = gwFormatModelDisplayName(hexId, rawLabel);
        if (displayName === AUTO_MODEL_LABEL) continue;

        var modeNum = (typeof row[17] === "number" && row[17] > 0)
            ? row[17]
            : (known ? known.mode : gwInferModeCategory(displayName));

        if (!gwIsModeAllowedForTier(modeNum, displayName, tierCode)) continue;

        if (policyChatModes && policyChatModes.count > 0 && (tierCode === 0 || tierCode === 1 || tierCode === 4)) {
            if (!policyChatModes.modes[modeNum] && modeNum !== 6) {
                continue;
            }
        }

        var normName = displayName.toLowerCase();
        if (seenNames[normName]) continue;
        seenIds[hexId] = true;
        seenNames[normName] = true;

        result.push({
            id: hexId,
            name: displayName,
            mode: modeNum,
            rank: gwScoreModelName(displayName)
        });
    }
    return result;
}

function gwLoadCachedAccountInfo() {
    var cached = gwStorageGet(STORAGE_MODELS_KEY);
    if (!cached) return null;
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
    return null;
}

function gwDiscoverAccountInfo(tokens, forceRefresh) {
    if (!forceRefresh) {
        var cachedInfo = gwLoadCachedAccountInfo();
        if (cachedInfo) return cachedInfo;
    }

    var tierCode = gwFetchAccountTier(tokens);

    var reqId = gwNextReqId();
    var q = ["rpcids=otAQ7b", "source-path=%2Fapp", "hl=en", "_reqid=" + reqId, "rt=c"];
    if (tokens.bl) q.push("bl=" + encodeURIComponent(tokens.bl));
    if (tokens.fsid) q.push("f.sid=" + encodeURIComponent(tokens.fsid));

    var url = GEMINI_BATCH_URL + "?" + q.join("&");
    var fReq = JSON.stringify([[["otAQ7b", "[1]", null, "generic"]]]);
    var bodyStr = gwFormEncode({ "f.req": fReq, "at": tokens.snlm0e });

    var models = [];
    var defaultMode = 4;
    try {
        var res = fetch(url, {
            method: "POST",
            headers: gwBaseHeaders(true),
            timeout: 15000,
            body: bodyStr
        });

        if (res && res.ok) {
            var frames = gwExtractBatchFrames(res.text());
            for (var i = 0; i < frames.length; i++) {
                var fr = frames[i];
                if (fr.err === 1033) {
                    var err1033 = new Error("Tài khoản Google này đang bị Gemini Web chặn trạng thái (lỗi 1033).");
                    err1033.aiCode = "blocked";
                    throw err1033;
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

// Chi quet otAQ7b khi thuc su can (tranh ton 2 request thua moi lan chat neu da chon Auto hoac model co san)
function gwFastAccountInfo(tokens, selectedModel) {
    var cachedInfo = gwLoadCachedAccountInfo();
    if (cachedInfo) return cachedInfo;

    var req = String(selectedModel || "").trim().toLowerCase();
    if (!req || req === AUTO_MODEL_LABEL.toLowerCase() || req === "auto") {
        return { models: [], tier: 0, defaultMode: 4 };
    }
    for (var hex in KNOWN_HEX_MODELS) {
        if (KNOWN_HEX_MODELS.hasOwnProperty(hex)) {
            if (hex === req || KNOWN_HEX_MODELS[hex].name.toLowerCase() === req) {
                return { models: [], tier: 0, defaultMode: 4 };
            }
        }
    }
    return gwDiscoverAccountInfo(tokens, false);
}

function gwResolveSelectedModel(selectedModel, accountInfo) {
    var req = String(selectedModel || "").trim();
    var list = (accountInfo && accountInfo.models) ? accountInfo.models : [];
    var defMode = (accountInfo && accountInfo.defaultMode) ? accountInfo.defaultMode : 4;

    if (!req || req === AUTO_MODEL_LABEL || req.toLowerCase() === "auto") {
        return { id: "", name: AUTO_MODEL_LABEL, mode: defMode };
    }

    var reqLower = req.toLowerCase();
    for (var i = 0; i < list.length; i++) {
        if (list[i].id.toLowerCase() === reqLower || list[i].name.toLowerCase() === reqLower) {
            return list[i];
        }
    }

    for (var hex in KNOWN_HEX_MODELS) {
        if (KNOWN_HEX_MODELS.hasOwnProperty(hex)) {
            var km = KNOWN_HEX_MODELS[hex];
            if (hex === reqLower || km.name.toLowerCase() === reqLower) {
                return { id: hex, name: km.name, mode: km.mode };
            }
        }
    }

    if (gwIsHexModelId(req)) {
        var known = KNOWN_HEX_MODELS[reqLower];
        return {
            id: reqLower,
            name: known ? known.name : ("Model (" + reqLower + ")"),
            mode: known ? known.mode : 1
        };
    }

    return { id: "", name: AUTO_MODEL_LABEL, mode: defMode };
}

function gwTierLabel(tierCode) {
    if (tierCode === 1) return "Free";
    if (tierCode === 4) return "Google AI Plus";
    if (tierCode === 2) return "Google AI Pro";
    if (tierCode === 3 || tierCode === 6) return "Google AI Ultra";
    return "Không xác định";
}

// Goi Gemini Web StreamGenerate o che do CUOC TRO CHUYEN TAM THOI (Temporary Chat: isTempChat = true)
function gwStreamTempChat(prompt, tokens, modelObj, thinkLevelSetting, tierCode, callbacks, useStream) {
    var cb = callbacks || {};
    var targetModelId = modelObj ? (modelObj.id || "") : "";
    var modeCategory = (modelObj && modelObj.mode) ? modelObj.mode : 4;
    var thinkLevel = gwResolveThinkLevel(thinkLevelSetting);

    var reqId = gwNextReqId();
    var q = ["hl=vi", "_reqid=" + reqId, "rt=c"];
    if (tokens.bl) q.push("bl=" + encodeURIComponent(tokens.bl));
    if (tokens.fsid) q.push("f.sid=" + encodeURIComponent(tokens.fsid));

    var url = GEMINI_STREAM_URL + "?" + q.join("&");

    var inner = [];
    for (var idx = 0; idx < 99; idx++) inner.push(null);

    var requestUuid = gwUuid4();
    inner[0] = [prompt, 0, null, null, null, null, 0];
    inner[1] = ["vi"];
    inner[2] = null;
    inner[4] = gwRandomHex32();
    inner[6] = [0];
    inner[7] = 1;
    inner[10] = 1;
    inner[11] = 0;
    inner[17] = [[0]];
    inner[18] = 0;
    inner[27] = 1;
    inner[30] = [4, 16, 19];
    inner[41] = [2];
    inner[45] = 1; // BAT BUOC: Temporary Chat (khong luu lich su tren Gemini Web)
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
    headers["x-goog-ext-525001261-jspb"] = gwBuildModelHeader(targetModelId, modeCategory, thinkLevel, tierCode, tokens.bl, true);
    headers["x-goog-ext-525005358-jspb"] = JSON.stringify([requestUuid, 1]);
    headers["x-goog-ext-73010989-jspb"] = "[0]";
    headers["x-goog-ext-73010990-jspb"] = "[0,0,0]";

    var bodyStr = gwFormEncode({
        "f.req": fReq,
        "at": tokens.snlm0e
    });

    var fetchOpts = {
        method: "POST",
        headers: headers,
        timeout: 90000,
        body: bodyStr
    };
    if (useStream !== false) {
        fetchOpts.stream = true;
    }

    var res = fetch(url, fetchOpts);

    if (!res || !res.ok) {
        var status = res ? res.status : 0;
        var httpErr = new Error("Lỗi HTTP " + status + " từ Gemini Web.");
        httpErr.httpStatus = status;
        httpErr.aiCode = (status === 401 || status === 403) ? "key" : (status === 429 ? "quota" : "server");
        throw httpErr;
    }

    var bestText = "";
    var bestThought = "";
    var errCode = null;

    function processFrames(frames) {
        for (var i = 0; i < frames.length; i++) {
            var fr = frames[i];
            if (fr.err) {
                errCode = fr.err;
                continue;
            }
            var f = fr.data;
            if (!f) continue;

            if (f[4] && f[4].length > 0 && f[4][0]) {
                var cand = f[4][0];

                if (cand[37] && cand[37][0] && typeof cand[37][0][0] === "string") {
                    var fullThought = cand[37][0][0];
                    if (fullThought.length > bestThought.length) {
                        var thoughtDelta = (fullThought.indexOf(bestThought) === 0)
                            ? fullThought.substring(bestThought.length)
                            : fullThought;
                        bestThought = fullThought;
                        if (thoughtDelta && typeof cb.onThoughtDelta === "function") {
                            cb.onThoughtDelta(thoughtDelta);
                        }
                    }
                }

                if (cand[1] && typeof cand[1][0] === "string") {
                    var fullText = cand[1][0];
                    if (fullText.length > bestText.length) {
                        bestText = fullText;
                        if (typeof cb.onTextSnapshot === "function") {
                            cb.onTextSnapshot(bestText);
                        }
                    }
                }
            }
        }
    }

    if (useStream !== false && typeof res.readLine === "function") {
        var line;
        var _rc = 0;
        while ((line = res.readLine()) !== null && line !== undefined && _rc++ < 5000) {
            var frames = gwExtractBatchFramesFromLine(line);
            if (frames.length > 0) processFrames(frames);
        }
    } else {
        processFrames(gwExtractBatchFrames(res.text()));
    }

    if (!bestText) {
        var emptyErr = new Error(errCode
            ? ("Gemini Web lỗi mã " + errCode + ".")
            : "Phản hồi rỗng từ Gemini Web (cookie có thể đã hết hạn hoặc bị giới hạn tạm thời).");
        emptyErr.geminiCode = errCode || 0;
        emptyErr.isEmptyResponse = true;
        emptyErr.aiCode = (errCode === 1033 || errCode === 1037) ? "blocked" : "empty";
        throw emptyErr;
    }

    return {
        text: bestText,
        thought: bestThought
    };
}

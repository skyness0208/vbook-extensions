// AI Vẽ Minh Họa v8 cho vBook (Type: ai / chatStream)
// Hỗ trợ 5 chế độ:
//  1) gemini_web    : Kết nối trực tiếp Gemini Web (gemini.google.com) bằng phiên đăng nhập Google trên vBook
//  2) smart_free    : Dùng Gemini chữ Free (Google AI Studio) chuyển đoạn truyện tiếng Việt
//                     thành prompt tả cảnh tiếng Anh chuẩn -> vẽ miễn phí bằng Pollinations
//  3) gemini        : Gemini API vẽ ảnh trực tiếp (cần tài khoản Google Cloud có Billing)
//  4) openai_compat : OpenAI / Proxy chuẩn /images/generations
//  5) pollinations  : Pollinations Free thuần (không cần key)

var GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
var GEMINI_FREE_TEXT_MODELS = [
    "gemini-2.5-flash-lite",
    "gemini-3.5-flash-lite",
    "gemini-2.5-flash",
    "gemma-4-26b-a4b-it",
    "gemma-4-31b-it",
    "gemini-flash-latest"
];

var GW_ORIGIN = "https://gemini.google.com";
var GW_APP_URL = "https://gemini.google.com/app";
var GW_STREAM_URL = "https://gemini.google.com/_/BardChatUi/data/assistant.lamda.BardFrontendService/StreamGenerate";
var GW_BATCH_URL = "https://gemini.google.com/_/BardChatUi/data/batchexecute";
var GW_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function cfg(value, fallback) {
    return (typeof value !== "undefined" && value !== null && value !== "") ? String(value).trim() : fallback;
}

function parseKeys() {
    var raw = cfg(typeof api_key !== "undefined" ? api_key : "", "");
    if (!raw) return [];
    var arr;
    try {
        arr = JSON.parse(raw);
    } catch (e) {
        arr = raw.split("\n");
    }
    if (!Array.isArray(arr)) arr = [String(arr)];
    var keys = [];
    for (var i = 0; i < arr.length; i++) {
        var k = String(arr[i]).trim();
        if (k) keys.push(k);
    }
    return keys;
}

function safeEmitStatus(type) {
    try {
        ai.emitStatus(JSON.stringify({ type: type }));
    } catch (e) {}
}

function extractUserPrompt(messagesJson) {
    var messages = JSON.parse(messagesJson);
    if (!Array.isArray(messages)) return "";
    for (var i = messages.length - 1; i >= 0; i--) {
        var m = messages[i];
        if (m && m.role === "user" && m.content) {
            return String(m.content).trim();
        }
    }
    return "";
}

function getPollinationsSize(ratio) {
    switch (ratio) {
        case "9:16": return { w: 432, h: 768 };
        case "1:1":  return { w: 768, h: 768 };
        case "4:3":  return { w: 768, h: 576 };
        case "3:4":  return { w: 576, h: 768 };
        case "16:9":
        default:     return { w: 768, h: 432 };
    }
}

function getOpenAiSize(ratio) {
    switch (ratio) {
        case "9:16":
        case "3:4":  return "1024x1536";
        case "1:1":  return "1024x1024";
        case "16:9":
        case "4:3":
        default:     return "1536x1024";
    }
}

// ============================================================================
// CHẾ ĐỘ 1: GEMINI WEB (NỐI TRỰC TIẾP VÀO GEMINI.GOOGLE.COM)
// ============================================================================

function gwBuildHeaders(extra, cookieStr) {
    var headers = {
        "User-Agent": GW_UA,
        "Origin": GW_ORIGIN,
        "Referer": GW_ORIGIN + "/",
        "Accept-Language": "vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7"
    };
    if (extra) {
        for (var k in extra) {
            if (Object.prototype.hasOwnProperty.call(extra, k)) {
                headers[k] = extra[k];
            }
        }
    }
    if (cookieStr) {
        headers["Cookie"] = cookieStr;
    }
    return headers;
}

function gwGetHeader(headersObj, name) {
    if (!headersObj) return "";
    var target = String(name).toLowerCase();
    for (var k in headersObj) {
        if (Object.prototype.hasOwnProperty.call(headersObj, k) && String(k).toLowerCase() === target) {
            var v = headersObj[k];
            if (Array.isArray(v)) return String(v[0] || "");
            return String(v || "");
        }
    }
    return "";
}

function gwDecodeJsString(s) {
    if (!s) return "";
    return String(s).replace(/\\u([0-9a-fA-F]{4})/g, function(_, hex) {
        return String.fromCharCode(parseInt(hex, 16));
    });
}

function gwFetchSessionTokens(cookieStr) {
    var res = fetch(GW_APP_URL, {
        method: "GET",
        headers: gwBuildHeaders({
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
        }, cookieStr),
        timeout: 30000
    });
    if (!res || !res.ok) {
        var st = res ? res.status : 0;
        return { ok: false, error: "Không truy cập được gemini.google.com (HTTP " + st + ")." };
    }
    var html = "";
    try {
        html = res.text();
    } catch (e) {
        return { ok: false, error: "Không đọc được trang gemini.google.com." };
    }

    var mSn = html.match(/"SNlM0e"\s*:\s*"([^"]+)"/);
    if (!mSn || !mSn[1]) {
        return {
            ok: false,
            error: "Chưa đăng nhập Gemini Web trên vBook (không tìm thấy mã phiên SNlM0e). Hãy bấm mở trang nguồn gemini.google.com trong vBook để đăng nhập Google trước, hoặc dán Cookie vào mục cài đặt."
        };
    }

    var mBl = html.match(/"cfb2h"\s*:\s*"([^"]+)"/);
    var mSid = html.match(/"FdrFJe"\s*:\s*"([^"]+)"/) || html.match(/"f\.sid"\s*:\s*"([^"]+)"/);
    var mHl = html.match(/"TuX5cc"\s*:\s*"([^"]+)"/);

    return {
        ok: true,
        snlm0e: gwDecodeJsString(mSn[1]),
        bl: mBl && mBl[1] ? gwDecodeJsString(mBl[1]) : "boq_assistant-bard-web-server_20250101.00_p0",
        fsid: mSid && mSid[1] ? gwDecodeJsString(mSid[1]) : "",
        hl: mHl && mHl[1] ? gwDecodeJsString(mHl[1]) : "vi"
    };
}

function gwBuildImagePrompt(novelText, ratio, styleText) {
    var ratioLabel = ratio || "16:9";
    var instruction = "Hãy vẽ một bức tranh minh họa (tỉ lệ khung hình " + ratioLabel + ") bám sát bối cảnh, nhân vật, trang phục, biểu cảm và hành động trong nội dung dưới đây. "
        + "Không chèn chữ, phụ đề, bong bóng thoại hay watermark lên hình.";
    if (styleText) {
        instruction += "\nPhong cách hình ảnh bắt buộc phải tuân thủ nghiêm ngặt: " + styleText + ".";
    }
    instruction += "\nTỉ lệ khung hình: " + ratioLabel + ".";
    instruction += "\n\nNội dung cần minh họa:\n" + novelText;
    return instruction;
}

function gwIsGeneratedImageUrl(str) {
    if (typeof str !== "string") return false;
    return str.indexOf("https://lh3.googleusercontent.com/gg-dl/") === 0
        || str.indexOf("https://lh3.googleusercontent.com/gg/") === 0;
}

function gwScanForImageUrls(node, outList, seenMap, depth) {
    if (!node || depth > 14) return;
    if (typeof node === "string") {
        if (gwIsGeneratedImageUrl(node) && !seenMap[node]) {
            seenMap[node] = true;
            outList.push({ url: node, mime: "image/jpeg", dims: null });
        }
        return;
    }
    if (Array.isArray(node)) {
        for (var i = 0; i < node.length; i++) {
            gwScanForImageUrls(node[i], outList, seenMap, depth + 1);
        }
    } else if (typeof node === "object") {
        for (var k in node) {
            if (Object.prototype.hasOwnProperty.call(node, k)) {
                gwScanForImageUrls(node[k], outList, seenMap, depth + 1);
            }
        }
    }
}

function gwExtractBardErrorCode(envelopeItem) {
    try {
        // wrb.fr error shape: ["wrb.fr", null, null, null, null, [code]] or BardErrorInfo
        if (Array.isArray(envelopeItem) && envelopeItem[5] && Array.isArray(envelopeItem[5])) {
            var code = envelopeItem[5][0];
            if (typeof code === "number") return code;
        }
        var raw = JSON.stringify(envelopeItem);
        var m = raw.match(/BardErrorInfo[^\[]*\[(\d+)\]/);
        if (m && m[1]) return parseInt(m[1], 10);
    } catch (e) {}
    return 0;
}

function gwMapErrorCode(code) {
    switch (code) {
        case 1030: return "Gemini Web đang quá tải (mã 1030). Hãy thử lại sau vài giây.";
        case 1033: return "Tài khoản Google chưa qua bước xác minh bảo mật (mã 1033). Hãy mở gemini.google.com trên trình duyệt vBook kiểm tra.";
        case 1037: return "Tài khoản Gemini Web đã chạm giới hạn lượt tạo ảnh tạm thời (mã 1037).";
        case 1060: return "IP mạng hiện tại đang bị Gemini Web tạm giới hạn (mã 1060).";
        case 1061: return "Tài khoản Google hiện tại chưa được bật tính năng tạo ảnh trên Gemini Web (mã 1061).";
        case 1095: return "Bạn gửi yêu cầu quá nhanh, Gemini Web đang tạm giới hạn tốc độ (mã 1095).";
        case 7:    return "Phiên đăng nhập Gemini Web đã hết hạn (mã 7). Hãy đăng nhập lại gemini.google.com trên vBook.";
        default:   return "";
    }
}

function gwParseStreamResponse(rawText) {
    var cleaned = String(rawText || "").replace(/^\)\]\}'\s*/, "");
    var lines = cleaned.split(/\r?\n/);

    var cid = "";
    var rid = "";
    var rcid = "";
    var lastText = "";
    var images = [];
    var seenUrls = {};
    var errorCode = 0;

    for (var i = 0; i < lines.length; i++) {
        var line = lines[i].trim();
        if (!line || line.charAt(0) !== "[") continue;
        var parsed;
        try {
            parsed = JSON.parse(line);
        } catch (e) {
            continue;
        }
        if (!Array.isArray(parsed)) continue;

        for (var j = 0; j < parsed.length; j++) {
            var entry = parsed[j];
            if (!Array.isArray(entry)) continue;

            if (entry[0] === "wrb.fr") {
                if (!entry[2]) {
                    var ec = gwExtractBardErrorCode(entry);
                    if (ec) errorCode = ec;
                    continue;
                }
                var payload;
                try {
                    payload = JSON.parse(entry[2]);
                } catch (e2) {
                    continue;
                }
                if (!Array.isArray(payload)) continue;

                if (payload[1] && Array.isArray(payload[1])) {
                    if (payload[1][0]) cid = String(payload[1][0]);
                    if (payload[1][1]) rid = String(payload[1][1]);
                }

                var candidates = payload[4];
                if (Array.isArray(candidates)) {
                    for (var c = 0; c < candidates.length; c++) {
                        var cand = candidates[c];
                        if (!Array.isArray(cand)) continue;
                        if (cand[0]) rcid = String(cand[0]);
                        if (cand[1] && Array.isArray(cand[1]) && typeof cand[1][0] === "string" && cand[1][0]) {
                            lastText = cand[1][0];
                        }

                        // Đường dẫn chuẩn của ảnh sinh ra: candidate[12][7][0] hoặc sparse candidate[12]["8"][0]
                        var c12 = cand[12];
                        var genList = null;
                        if (c12 && c12[7] && Array.isArray(c12[7][0])) {
                            genList = c12[7][0];
                        } else if (c12 && c12["8"] && Array.isArray(c12["8"][0])) {
                            genList = c12["8"][0];
                        }

                        if (Array.isArray(genList)) {
                            for (var g = 0; g < genList.length; g++) {
                                var item = genList[g];
                                try {
                                    var meta = item && item[0] && item[0][3] ? item[0][3] : null;
                                    var url = meta && typeof meta[3] === "string" ? meta[3] : "";
                                    if (url && gwIsGeneratedImageUrl(url) && !seenUrls[url]) {
                                        seenUrls[url] = true;
                                        images.push({
                                            url: url,
                                            mime: (meta[11] && typeof meta[11] === "string") ? meta[11] : "image/jpeg",
                                            dims: Array.isArray(meta[15]) ? meta[15] : null
                                        });
                                    }
                                } catch (e3) {}
                            }
                        }
                    }
                }

                // Quét dự phòng phòng trường hợp Google đổi chỉ số mảng trong payload
                gwScanForImageUrls(payload, images, seenUrls, 0);
            }
        }
    }

    // Dọn các đường link placeholder nội bộ trong text nếu có
    if (lastText) {
        lastText = lastText
            .replace(/https?:\/\/googleusercontent\.com\/image_generation_content\/\d+/g, "")
            .replace(/<Image\b[^>]*\/?>/gi, "")
            .replace(/\[Image of[^\]]*\]/gi, "")
            .trim();
    }

    return {
        cid: cid,
        rid: rid,
        rcid: rcid,
        text: lastText,
        images: images,
        errorCode: errorCode
    };
}

function binaryStringToBase64(binStr) {
    var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    var out = [];
    var len = binStr.length;
    for (var i = 0; i < len; i += 3) {
        var b0 = binStr.charCodeAt(i) & 0xFF;
        var has1 = (i + 1) < len;
        var has2 = (i + 2) < len;
        var b1 = has1 ? (binStr.charCodeAt(i + 1) & 0xFF) : 0;
        var b2 = has2 ? (binStr.charCodeAt(i + 2) & 0xFF) : 0;
        var triple = (b0 << 16) | (b1 << 8) | b2;

        out.push(chars.charAt((triple >> 18) & 63));
        out.push(chars.charAt((triple >> 12) & 63));
        out.push(has1 ? chars.charAt((triple >> 6) & 63) : "=");
        out.push(has2 ? chars.charAt(triple & 63) : "=");
    }
    return out.join("");
}

function detectImageMimeFromBinary(binStr) {
    if (!binStr || binStr.length < 12) return "";
    var c0 = binStr.charCodeAt(0);
    var c1 = binStr.charCodeAt(1);
    var c2 = binStr.charCodeAt(2);
    var c3 = binStr.charCodeAt(3);
    // JPEG: FF D8 FF
    if (c0 === 0xFF && c1 === 0xD8 && c2 === 0xFF) return "image/jpeg";
    // PNG: 89 50 4E 47
    if (c0 === 0x89 && c1 === 0x50 && c2 === 0x4E && c3 === 0x47) return "image/png";
    // GIF: 47 49 46 38
    if (c0 === 0x47 && c1 === 0x49 && c2 === 0x46 && c3 === 0x38) return "image/gif";
    // WEBP: RIFF....WEBP
    if (c0 === 0x52 && c1 === 0x49 && c2 === 0x46 && c3 === 0x46
        && binStr.charCodeAt(8) === 0x57 && binStr.charCodeAt(9) === 0x45
        && binStr.charCodeAt(10) === 0x42 && binStr.charCodeAt(11) === 0x50) {
        return "image/webp";
    }
    return "";
}

function byteArrayToBase64(bytes) {
    var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    var out = [];
    var len = bytes.length;
    for (var i = 0; i < len; i += 3) {
        var b0 = bytes[i] & 0xFF;
        var has1 = (i + 1) < len;
        var has2 = (i + 2) < len;
        var b1 = has1 ? (bytes[i + 1] & 0xFF) : 0;
        var b2 = has2 ? (bytes[i + 2] & 0xFF) : 0;
        var triple = (b0 << 16) | (b1 << 8) | b2;

        out.push(chars.charAt((triple >> 18) & 63));
        out.push(chars.charAt((triple >> 12) & 63));
        out.push(has1 ? chars.charAt((triple >> 6) & 63) : "=");
        out.push(has2 ? chars.charAt(triple & 63) : "=");
    }
    return out.join("");
}

function detectImageMimeFromBytes(bytes) {
    if (!bytes || bytes.length < 12) return "";
    var c0 = bytes[0] & 0xFF;
    var c1 = bytes[1] & 0xFF;
    var c2 = bytes[2] & 0xFF;
    var c3 = bytes[3] & 0xFF;
    if (c0 === 0xFF && c1 === 0xD8 && c2 === 0xFF) return "image/jpeg";
    if (c0 === 0x89 && c1 === 0x50 && c2 === 0x4E && c3 === 0x47) return "image/png";
    if (c0 === 0x47 && c1 === 0x49 && c2 === 0x46 && c3 === 0x38) return "image/gif";
    if (c0 === 0x52 && c1 === 0x49 && c2 === 0x46 && c3 === 0x46
        && (bytes[8] & 0xFF) === 0x57 && (bytes[9] & 0xFF) === 0x45
        && (bytes[10] & 0xFF) === 0x42 && (bytes[11] & 0xFF) === 0x50) {
        return "image/webp";
    }
    return "";
}

function gwStripAlrParam(url) {
    if (!url) return "";
    return String(url)
        .replace(/([?&])alr=yes(&|$)/i, function(_, p1, p2) {
            return p2 === "&" ? p1 : "";
        })
        .replace(/[?&]+$/, "");
}

function gwNormalizeImageUrl(url) {
    var s = String(url || "").trim();
    if (!s) return "";
    var lastSlash = s.lastIndexOf("/");
    var tail = lastSlash !== -1 ? s.substring(lastSlash + 1) : s;
    if (tail.indexOf("=") === -1) {
        s += "=s1024-rj";
    }
    return s;
}

function gwTryExtractDataUriFromResponse(res, mimeHint) {
    var contentType = gwGetHeader(res.headers, "content-type").toLowerCase();
    var mime = (contentType.indexOf("image/") === 0) ? contentType.split(";")[0].trim() : (mimeHint || "image/jpeg");

    // Ưu tiên response.base64() nếu bản vBook hỗ trợ
    try {
        if (typeof res.base64 === "function") {
            var b64Direct = res.base64();
            if (b64Direct && String(b64Direct).length > 100) {
                return "data:" + mime + ";base64," + String(b64Direct).replace(/\s+/g, "");
            }
        }
    } catch (e) {}

    // Thử res.bytes() nếu bản vBook hỗ trợ mảng byte thô
    try {
        if (typeof res.bytes === "function") {
            var rawBytes = res.bytes();
            if (rawBytes && rawBytes.length > 200) {
                var detectedBytes = detectImageMimeFromBytes(rawBytes);
                if (detectedBytes) {
                    return "data:" + detectedBytes + ";base64," + byteArrayToBase64(rawBytes);
                }
            }
        }
    } catch (eBytes) {}

    // Đọc byte thô 1-1 qua ISO-8859-1 và kiểm tra magic bytes ảnh
    try {
        var bin = res.text("ISO-8859-1");
        if (bin && bin.length > 200) {
            var detected = detectImageMimeFromBinary(bin);
            if (detected) {
                var clean = true;
                var checkLen = Math.min(bin.length, 64);
                for (var i = 0; i < checkLen; i++) {
                    if (bin.charCodeAt(i) > 255) {
                        clean = false;
                        break;
                    }
                }
                if (clean) {
                    return "data:" + detected + ";base64," + binaryStringToBase64(bin);
                }
            }
        }
    } catch (e2) {}

    return "";
}

function gwDownloadViaFetchChain(imgUrl, mimeHint, cookieStr, useAlr) {
    var currentUrl = useAlr
        ? (imgUrl + (imgUrl.indexOf("?") === -1 ? "?alr=yes" : "&alr=yes"))
        : imgUrl;
    var lastResolvedUrl = imgUrl;

    for (var hop = 0; hop < 6; hop++) {
        var res = fetch(currentUrl, {
            method: "GET",
            headers: gwBuildHeaders({ "Accept": "*/*" }, cookieStr),
            timeout: 60000
        });
        if (!res || !res.ok) {
            break;
        }
        var ct = gwGetHeader(res.headers, "content-type").toLowerCase();
        if (ct.indexOf("text/plain") === 0) {
            var nextUrl = "";
            try { nextUrl = String(res.text() || "").trim(); } catch (e) {}
            if (nextUrl.indexOf("https://") === 0 || nextUrl.indexOf("http://") === 0) {
                currentUrl = nextUrl;
                lastResolvedUrl = nextUrl;
                continue;
            }
            break;
        }
        if (ct.indexOf("image/") === 0 || ct.indexOf("application/octet-stream") === 0) {
            var dataUri = gwTryExtractDataUriFromResponse(res, mimeHint);
            if (dataUri) {
                return { ok: true, dataUri: dataUri, finalUrl: currentUrl };
            }
            return { ok: false, finalUrl: currentUrl };
        }
        // Trường hợp server không trả đúng content-type nhưng vẫn là byte ảnh
        var fallbackUri = gwTryExtractDataUriFromResponse(res, mimeHint);
        if (fallbackUri) {
            return { ok: true, dataUri: fallbackUri, finalUrl: currentUrl };
        }
        break;
    }
    return { ok: false, finalUrl: lastResolvedUrl };
}

function gwDownloadViaBrowserFallback(imgUrl) {
    if (typeof Engine === "undefined" || !Engine || typeof Engine.newBrowser !== "function") {
        return "";
    }
    var cleanUrl = gwStripAlrParam(imgUrl);
    if (!cleanUrl) return "";
    var browser = null;
    try {
        browser = Engine.newBrowser();
        browser.launch(cleanUrl, 20000);
        var jsStart = "(function(){"
            + "if(window.__vbGwStarted)return;"
            + "window.__vbGwStarted=true;"
            + "function writeOut(uri){"
            + "  if(!uri||uri.indexOf('data:image/')!==0)return;"
            + "  var d=document.getElementById('__vb_gw_b64');"
            + "  if(!d){d=document.createElement('div');d.id='__vb_gw_b64';d.style.display='none';document.body.appendChild(d);}"
            + "  d.textContent=uri;"
            + "}"
            + "function fromImg(img){"
            + "  try{"
            + "    if(!img||!img.complete||!img.naturalWidth)return false;"
            + "    var w=img.naturalWidth,h=img.naturalHeight,maxSide=1600;"
            + "    if(w>maxSide||h>maxSide){var sc=maxSide/Math.max(w,h);w=Math.round(w*sc);h=Math.round(h*sc);}"
            + "    var c=document.createElement('canvas');c.width=w;c.height=h;"
            + "    c.getContext('2d').drawImage(img,0,0,w,h);"
            + "    writeOut(c.toDataURL('image/jpeg',0.9));"
            + "    return true;"
            + "  }catch(e){return false;}"
            + "}"
            + "function viaFetch(){"
            + "  try{"
            + "    if(typeof window.fetch!=='function')return;"
            + "    window.fetch(location.href,{credentials:'include'}).then(function(r){return r.blob();}).then(function(b){"
            + "      if(!b||b.size<200)return;"
            + "      var fr=new FileReader();"
            + "      fr.onloadend=function(){if(typeof fr.result==='string')writeOut(fr.result);};"
            + "      fr.readAsDataURL(b);"
            + "    }).catch(function(){});"
            + "  }catch(e){}"
            + "}"
            + "var img=document.querySelector('img');"
            + "if(!fromImg(img)){"
            + "  if(img){img.addEventListener('load',function(){fromImg(img);});}"
            + "  viaFetch();"
            + "}"
            + "})();";

        var jsPoll = "(function(){"
            + "var d=document.getElementById('__vb_gw_b64');"
            + "if(d&&d.textContent&&d.textContent.indexOf('data:image/')===0)return;"
            + "try{"
            + "  var img=document.querySelector('img');"
            + "  if(img&&img.complete&&img.naturalWidth){"
            + "    var w=img.naturalWidth,h=img.naturalHeight,maxSide=1600;"
            + "    if(w>maxSide||h>maxSide){var sc=maxSide/Math.max(w,h);w=Math.round(w*sc);h=Math.round(h*sc);}"
            + "    var c=document.createElement('canvas');c.width=w;c.height=h;"
            + "    c.getContext('2d').drawImage(img,0,0,w,h);"
            + "    var uri=c.toDataURL('image/jpeg',0.9);"
            + "    if(uri.indexOf('data:image/')===0){"
            + "      if(!d){d=document.createElement('div');d.id='__vb_gw_b64';d.style.display='none';document.body.appendChild(d);}"
            + "      d.textContent=uri;"
            + "    }"
            + "  }"
            + "}catch(e){}"
            + "})();";

        for (var attempt = 0; attempt < 6; attempt++) {
            var doc = browser.callJs(attempt === 0 ? jsStart : jsPoll, 1200);
            if (doc) {
                var el = doc.select("#__vb_gw_b64");
                var val = el ? String(el.text() || "").trim() : "";
                if (val.indexOf("data:image/") === 0) {
                    return val;
                }
            }
        }
    } catch (e) {
    } finally {
        try { if (browser) browser.close(); } catch (e2) {}
    }
    return "";
}

function gwDeleteConversationBestEffort(tokens, cid, cookieStr) {
    var cleanCid = cid ? String(cid).trim() : "";
    if (!cleanCid || !tokens || !tokens.snlm0e) return false;
    for (var attempt = 0; attempt < 2; attempt++) {
        try {
            var reqId = String(Math.floor(100000 + Math.random() * 899999));
            var url = GW_BATCH_URL
                + "?rpcids=GzXR5e"
                + "&source-path=%2Fapp"
                + "&bl=" + encodeURIComponent(tokens.bl)
                + (tokens.fsid ? ("&f.sid=" + encodeURIComponent(tokens.fsid)) : "")
                + "&hl=" + encodeURIComponent(tokens.hl)
                + "&_reqid=" + reqId
                + "&rt=c";
            var fReq = JSON.stringify([[["GzXR5e", JSON.stringify([cleanCid]), null, "generic"]]]);
            var body = "f.req=" + encodeURIComponent(fReq) + "&at=" + encodeURIComponent(tokens.snlm0e) + "&";
            var res = fetch(url, {
                method: "POST",
                headers: gwBuildHeaders({
                    "Content-Type": "application/x-www-form-urlencoded;charset=utf-8",
                    "X-Same-Domain": "1"
                }, cookieStr),
                timeout: 15000,
                body: body
            });
            if (res && res.ok) {
                var txt = "";
                try { txt = String(res.text() || ""); } catch (eTxt) {}
                if (txt.indexOf("wrb.fr") !== -1) {
                    return true;
                }
            }
        } catch (e) {}
        if (attempt === 0) {
            try { if (typeof sleep === "function") sleep(800); } catch (eSleep) {}
        }
    }
    return false;
}

function generateWithGeminiWeb(promptText, ratio, styleText) {
    var cookieStr = cfg(typeof gw_cookie !== "undefined" ? gw_cookie : "", "");
    var autoDelete = cfg(typeof gw_delete_chat !== "undefined" ? gw_delete_chat : "", "true") !== "false";
    var started = new Date().getTime();

    safeEmitStatus("thinking");
    var tokens = gwFetchSessionTokens(cookieStr);
    if (!tokens.ok) {
        return Response.error(tokens.error);
    }

    var fullPrompt = gwBuildImagePrompt(promptText, ratio, styleText);
    var inner = [[fullPrompt], null, ["", "", ""]];
    var fReq = JSON.stringify([null, JSON.stringify(inner)]);
    var reqId = String(Math.floor(100000 + Math.random() * 899999));

    var streamUrl = GW_STREAM_URL
        + "?bl=" + encodeURIComponent(tokens.bl)
        + (tokens.fsid ? ("&f.sid=" + encodeURIComponent(tokens.fsid)) : "")
        + "&hl=" + encodeURIComponent(tokens.hl)
        + "&_reqid=" + reqId
        + "&rt=c";

    var body = "f.req=" + encodeURIComponent(fReq) + "&at=" + encodeURIComponent(tokens.snlm0e) + "&";

    var response = fetch(streamUrl, {
        method: "POST",
        headers: gwBuildHeaders({
            "Content-Type": "application/x-www-form-urlencoded;charset=utf-8",
            "X-Same-Domain": "1"
        }, cookieStr),
        timeout: 180000,
        body: body
    });

    if (!response) {
        return Response.error("Không kết nối được tới máy chủ Gemini Web.");
    }
    if (!response.ok) {
        var st = response.status;
        if (st === 401 || st === 403) {
            return Response.error("Phiên đăng nhập Gemini Web đã hết hạn (HTTP " + st + "). Hãy mở gemini.google.com trong vBook để đăng nhập lại.");
        }
        return Response.error("Lỗi gọi Gemini Web (HTTP " + st + ").");
    }

    var rawText = "";
    try {
        rawText = response.text();
    } catch (e) {
        return Response.error("Không đọc được dữ liệu phản hồi từ Gemini Web.");
    }

    var parsed = gwParseStreamResponse(rawText);
    if (!parsed.images || parsed.images.length === 0) {
        if (autoDelete && parsed.cid) {
            gwDeleteConversationBestEffort(tokens, parsed.cid, cookieStr);
        }
        var mappedErr = parsed.errorCode ? gwMapErrorCode(parsed.errorCode) : "";
        if (mappedErr) {
            return Response.error(mappedErr);
        }
        if (parsed.text) {
            return Response.error("Gemini Web không tạo ảnh mà trả về văn bản: " + parsed.text.substring(0, 260));
        }
        return Response.error("Gemini Web không trả về ảnh. Hãy thử mô tả cảnh rõ hơn hoặc kiểm tra lại phiên đăng nhập gemini.google.com.");
    }

    safeEmitStatus("generating");

    // Tải ảnh sang Base64 trước khi dọn đoạn chat trên Gemini Web
    var primary = parsed.images[0];
    var normalizedUrl = gwNormalizeImageUrl(primary.url);
    var dl = gwDownloadViaFetchChain(normalizedUrl, primary.mime, cookieStr, true);
    if (!dl.ok) {
        dl = gwDownloadViaFetchChain(normalizedUrl, primary.mime, cookieStr, false);
    }

    var imgSrc = "";
    if (dl.ok && dl.dataUri) {
        imgSrc = dl.dataUri;
    } else {
        var candidateUrl = gwStripAlrParam(dl.finalUrl || normalizedUrl);
        var browserUri = gwDownloadViaBrowserFallback(candidateUrl);
        if (!browserUri && candidateUrl !== normalizedUrl) {
            browserUri = gwDownloadViaBrowserFallback(normalizedUrl);
        }
        if (browserUri) {
            imgSrc = browserUri;
        } else {
            imgSrc = candidateUrl || normalizedUrl;
        }
    }

    // Chỉ xóa đoạn chat nếu đã lưu hẳn ảnh (Base64) thành công để ảnh không bị chết
    var isEmbedded = imgSrc.indexOf("data:image/") === 0;
    var historyNote = "";
    if (autoDelete && parsed.cid) {
        if (isEmbedded) {
            var deleted = gwDeleteConversationBestEffort(tokens, parsed.cid, cookieStr);
            historyNote = deleted ? " · Đã xóa lịch sử" : " · Không xóa được lịch sử";
        } else {
            historyNote = " · Chưa lưu ảnh nên giữ lịch sử";
        }
    }

    var elapsed = Math.max(1, Math.round((new Date().getTime() - started) / 1000));
    var dimText = "";
    if (primary.dims && primary.dims.length >= 2 && primary.dims[0] && primary.dims[1]) {
        dimText = primary.dims[0] + "x" + primary.dims[1] + " · ";
    }
    var md = "![Ảnh minh họa](" + imgSrc + ")\n\n"
        + "`" + dimText + "Gemini Web · " + ratio + " · " + elapsed + "s" + historyNote + "`";
    ai.emitToken(md);
    return Response.success("");
}

// ============================================================================
// CHẾ ĐỘ 2: SMART FREE (GEMINI CHỮ FREE -> POLLINATIONS)
// ============================================================================

function translateSceneWithGeminiFree(novelText, keys) {
    var combinedPrompt = "You are a visual scene director for novel illustrations. "
        + "Read the Vietnamese novel excerpt below (even if it is mostly dialogue) and write ONE concise, vivid English image prompt (35 to 55 words) "
        + "describing the concrete physical scene: characters (gender, ethnicity/culture fitting the novel, clothing, expressions, actions), "
        + "setting, props, lighting, and camera shot. "
        + "Never include text, subtitles, speech bubbles, logos, or watermarks in the image. "
        + "Output ONLY the single-line English prompt, with no quotes or explanation.\n\n"
        + "Novel excerpt:\n" + novelText;

    var payload = JSON.stringify({
        contents: [
            {
                role: "user",
                parts: [{ text: combinedPrompt }]
            }
        ],
        generationConfig: {
            temperature: 0.5,
            maxOutputTokens: 200
        }
    });

    var lastErr = "";
    for (var m = 0; m < GEMINI_FREE_TEXT_MODELS.length; m++) {
        var textModel = GEMINI_FREE_TEXT_MODELS[m];
        for (var i = 0; i < keys.length; i++) {
            var response = fetch(GEMINI_BASE + "/" + textModel + ":generateContent", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "x-goog-api-key": keys[i]
                },
                timeout: 45000,
                body: payload
            });

            if (!response) {
                lastErr = "Không kết nối được Gemini.";
                continue;
            }
            if (!response.ok) {
                var st = response.status;
                try {
                    var ej = response.json();
                    lastErr = (ej && ej.error && ej.error.message) ? ej.error.message : ("HTTP " + st);
                } catch (e) {
                    lastErr = "HTTP " + st;
                }
                if (st === 404 || st === 503 || st === 500) break;
                continue;
            }

            try {
                var data = response.json();
                var cand = (data && data.candidates && data.candidates.length > 0) ? data.candidates[0] : null;
                var parts = (cand && cand.content && cand.content.parts) ? cand.content.parts : [];
                var out = "";
                for (var p = 0; p < parts.length; p++) {
                    if (parts[p] && parts[p].text && !parts[p].thought) {
                        out += parts[p].text;
                    }
                }
                out = out.replace(/[\r\n]+/g, " ").replace(/^["'\s]+|["'\s]+$/g, "").trim();
                if (out) {
                    return { ok: true, prompt: out, model: textModel };
                }
            } catch (e) {
                lastErr = "Lỗi đọc JSON từ Gemini.";
            }
        }
    }
    return { ok: false, error: lastErr || "Không gọi được Gemini chữ Free." };
}

function generateSmartFree(promptText, ratio, styleText) {
    var keys = parseKeys();
    var size = getPollinationsSize(ratio);
    var englishPrompt = "";
    var noteLine = "";

    if (keys.length > 0) {
        safeEmitStatus("thinking");
        var res = translateSceneWithGeminiFree(promptText, keys);
        if (res.ok) {
            englishPrompt = res.prompt;
            noteLine = "`" + size.w + "x" + size.h + " · " + res.model + " -> Pollinations Free · " + ratio + "`\n\n"
                + "*Prompt cảnh:* " + englishPrompt;
        } else {
            return Response.error("Không chuyển được mô tả cảnh bằng Gemini Free: " + res.error);
        }
    } else {
        englishPrompt = String(promptText || "").replace(/\s+/g, " ").trim();
        noteLine = "`" + size.w + "x" + size.h + " · Pollinations Free (chưa có Gemini Key để dịch cảnh) · " + ratio + "`";
    }

    var finalPrompt = englishPrompt;
    if (styleText) finalPrompt += ", " + styleText;
    if (finalPrompt.length > 750) finalPrompt = finalPrompt.substring(0, 750);

    var seed = Math.floor(Math.random() * 1000000000);
    var url = "https://image.pollinations.ai/prompt/" + encodeURIComponent(finalPrompt)
        + "?width=" + size.w
        + "&height=" + size.h
        + "&seed=" + seed
        + "&nologo=true";

    safeEmitStatus("generating");
    var md = "![Ảnh minh họa](" + url + ")\n\n" + noteLine;
    ai.emitToken(md);
    return Response.success("");
}

// ============================================================================
// CHẾ ĐỘ 3: GEMINI API (CÓ BILLING)
// ============================================================================

function generateWithGemini(promptText, ratio, styleText) {
    var keys = parseKeys();
    if (keys.length === 0) {
        return Response.error("Chưa nhập Google AI Studio API Key trong cài đặt tiện ích.");
    }

    var modelId = cfg(typeof gemini_model !== "undefined" ? gemini_model : "", "gemini-2.5-flash-image");
    var instruction = "Hãy vẽ một bức ảnh minh họa bám sát bối cảnh, nhân vật, cảm xúc và hành động trong đoạn truyện sau. Không chèn chữ hay phụ đề lên ảnh.";
    if (styleText) {
        instruction += "\nPhong cách: " + styleText;
    }
    instruction += "\n\nĐoạn truyện:\n" + promptText;

    var payload = JSON.stringify({
        contents: [{ role: "user", parts: [{ text: instruction }] }],
        generationConfig: {
            responseModalities: ["IMAGE", "TEXT"],
            imageConfig: { aspectRatio: ratio }
        }
    });

    var started = new Date().getTime();
    var lastError = "";
    safeEmitStatus("thinking");

    for (var i = 0; i < keys.length; i++) {
        var response = fetch(GEMINI_BASE + "/" + modelId + ":generateContent", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "x-goog-api-key": keys[i]
            },
            timeout: 180000,
            body: payload
        });

        if (!response) {
            lastError = "Không kết nối được tới máy chủ Gemini.";
            continue;
        }
        if (!response.ok) {
            var status = response.status;
            var errMsg = "";
            try {
                var ej = response.json();
                errMsg = (ej && ej.error && ej.error.message) ? ej.error.message : response.text();
            } catch (e) {
                try { errMsg = response.text(); } catch (e2) {}
            }
            lastError = "Lỗi Gemini (HTTP " + status + "): " + String(errMsg || "").substring(0, 300);
            if (status === 429 || status === 401 || status === 403) continue;
            return Response.error(lastError);
        }

        var data;
        try {
            data = response.json();
        } catch (e) {
            return Response.error("Phản hồi từ Gemini không phải JSON hợp lệ.");
        }

        var cand = (data && data.candidates && data.candidates.length > 0) ? data.candidates[0] : null;
        var parts = (cand && cand.content && cand.content.parts) ? cand.content.parts : [];
        var imgMime = "";
        var imgB64 = "";
        var textNote = "";

        for (var p = 0; p < parts.length; p++) {
            var part = parts[p];
            if (!part) continue;
            if (part.inlineData && part.inlineData.data) {
                imgMime = part.inlineData.mimeType || "image/png";
                imgB64 = part.inlineData.data;
            } else if (part.text) {
                textNote += part.text;
            }
        }

        if (!imgB64) {
            var reason = (cand && cand.finishReason) ? (" (" + cand.finishReason + ")") : "";
            return Response.error("Gemini không trả về ảnh" + reason + (textNote ? (": " + textNote.substring(0, 200)) : "."));
        }

        var elapsed = Math.max(1, Math.round((new Date().getTime() - started) / 1000));
        safeEmitStatus("generating");
        var md = "![Ảnh minh họa](data:" + imgMime + ";base64," + imgB64 + ")\n\n"
            + "`" + modelId + " · " + ratio + " · " + elapsed + "s`";
        ai.emitToken(md);
        return Response.success("");
    }

    return Response.error(lastError || "Tất cả API Key Gemini đều gặp lỗi hoặc hết hạn mức.");
}

// ============================================================================
// CHẾ ĐỘ 4: OPENAI COMPATIBLE
// ============================================================================

function generateWithOpenAiCompat(promptText, ratio, styleText) {
    var base = cfg(typeof api_base !== "undefined" ? api_base : "", "");
    var keys = parseKeys();
    var imgModel = cfg(typeof image_model !== "undefined" ? image_model : "", "gpt-image-1");

    if (!base) {
        return Response.error("Chưa nhập Custom API Base URL trong cài đặt tiện ích.");
    }
    base = base.replace(/\/+$/, "");
    var endpoint = base.indexOf("/images/generations") !== -1 ? base : (base + "/images/generations");

    var size = getOpenAiSize(ratio);
    var finalPrompt = String(promptText || "").replace(/\s+/g, " ").trim();
    if (styleText) finalPrompt += ", " + styleText;
    if (finalPrompt.length > 2000) finalPrompt = finalPrompt.substring(0, 2000);

    var payload = JSON.stringify({
        model: imgModel,
        prompt: finalPrompt,
        size: size,
        n: 1
    });

    var keyList = keys.length > 0 ? keys : [""];
    var started = new Date().getTime();
    var lastError = "";
    safeEmitStatus("thinking");

    for (var i = 0; i < keyList.length; i++) {
        var headers = { "Content-Type": "application/json" };
        if (keyList[i]) headers["Authorization"] = "Bearer " + keyList[i];

        var response = fetch(endpoint, {
            method: "POST",
            headers: headers,
            timeout: 180000,
            body: payload
        });

        if (!response || !response.ok) {
            var status = response ? response.status : 0;
            var errBody = "";
            try { errBody = response ? response.text() : ""; } catch (e) {}
            lastError = "Lỗi tạo ảnh (HTTP " + status + "): " + String(errBody || "").substring(0, 300);
            if (status === 429 || status === 401 || status === 403) continue;
            return Response.error(lastError);
        }

        var json;
        try {
            json = response.json();
        } catch (e) {
            return Response.error("Phản hồi API không phải JSON hợp lệ.");
        }

        var item = (json && json.data && json.data.length > 0) ? json.data[0] : null;
        if (!item) return Response.error("API không trả về dữ liệu ảnh.");

        var imgSrc = "";
        if (item.url) imgSrc = item.url;
        else if (item.b64_json) imgSrc = "data:image/png;base64," + item.b64_json;
        else return Response.error("Không tìm thấy url hoặc b64_json trong phản hồi.");

        var elapsed = Math.max(1, Math.round((new Date().getTime() - started) / 1000));
        safeEmitStatus("generating");
        var md = "![Ảnh minh họa](" + imgSrc + ")\n\n"
            + "`" + size + " · " + imgModel + " · " + elapsed + "s · " + ratio + "`";
        ai.emitToken(md);
        return Response.success("");
    }

    return Response.error(lastError || "Không thể gọi API tạo ảnh.");
}

// ============================================================================
// CHẾ ĐỘ 5: POLLINATIONS THUẦN
// ============================================================================

function generateWithPollinations(promptText, ratio, styleText) {
    var size = getPollinationsSize(ratio);
    var finalPrompt = String(promptText || "").replace(/\s+/g, " ").trim();
    if (styleText) finalPrompt += ", " + styleText;
    if (finalPrompt.length > 750) finalPrompt = finalPrompt.substring(0, 750);

    var seed = Math.floor(Math.random() * 1000000000);
    var url = "https://image.pollinations.ai/prompt/" + encodeURIComponent(finalPrompt)
        + "?width=" + size.w
        + "&height=" + size.h
        + "&seed=" + seed
        + "&nologo=true";

    safeEmitStatus("generating");
    var md = "![Ảnh minh họa](" + url + ")\n\n"
        + "`" + size.w + "x" + size.h + " · Pollinations Free · " + ratio + "`";
    ai.emitToken(md);
    return Response.success("");
}

function execute(messagesJson, selectedModel) {
    var promptText = "";
    try {
        promptText = extractUserPrompt(messagesJson);
    } catch (e) {
        return Response.error("Không đọc được nội dung tin nhắn.");
    }
    if (!promptText) {
        return Response.error("Hãy bôi đen một đoạn truyện hoặc nhập mô tả ảnh.");
    }

    var ratio = selectedModel || cfg(typeof model !== "undefined" ? model : "", "16:9");
    var prov = cfg(typeof provider !== "undefined" ? provider : "", "gemini_web");
    var styleText = cfg(typeof style !== "undefined" ? style : "", "");

    if (prov === "gemini_web") {
        return generateWithGeminiWeb(promptText, ratio, styleText);
    }
    if (prov === "smart_free") {
        return generateSmartFree(promptText, ratio, styleText);
    }
    if (prov === "gemini") {
        return generateWithGemini(promptText, ratio, styleText);
    }
    if (prov === "openai_compat") {
        return generateWithOpenAiCompat(promptText, ratio, styleText);
    }
    return generateWithPollinations(promptText, ratio, styleText);
}

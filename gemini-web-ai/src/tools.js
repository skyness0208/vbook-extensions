// Bridge to vBook host AI tools (`ai.*`) + text-based tool calling protocol for Gemini Web.
// Pure ES5 for Rhino runtime compatibility.

var TOOL_OPEN_TAG = "<vbook_tool_call>";
var TOOL_CLOSE_TAG = "</vbook_tool_call>";

function aiGetToolDeclarations() {
    try {
        if (typeof ai !== "undefined" && ai && typeof ai.getToolList === "function") {
            return ai.getToolList() || [];
        }
    } catch (e) {}
    return [];
}

function aiEmitStatusSafe(type, data) {
    try {
        if (typeof ai !== "undefined" && ai && typeof ai.emitStatus === "function") {
            var payload = { type: type };
            if (data) {
                for (var k in data) {
                    if (data.hasOwnProperty(k)) payload[k] = data[k];
                }
            }
            ai.emitStatus(JSON.stringify(payload));
        }
    } catch (e) {}
}

function aiEmitTokenSafe(token) {
    if (!token) return;
    try {
        if (typeof ai !== "undefined" && ai && typeof ai.emitToken === "function") {
            ai.emitToken(String(token));
        }
    } catch (e) {}
}

function aiExecuteToolSafe(name, args) {
    try {
        if (typeof ai !== "undefined" && ai && typeof ai.executeTool === "function") {
            var res = ai.executeTool(name, args || {});
            if (res === null || res === undefined) return { result: null };
            if (typeof res !== "object" || Object.prototype.toString.call(res) === "[object Array]") {
                return { result: res };
            }
            return res;
        }
    } catch (e) {
        return { error: String(e) };
    }
    return { error: "vBook tool API is unavailable." };
}

function aiBuildToolsInstruction(declarations) {
    if (!declarations || declarations.length === 0) return "";
    var lines = [];
    lines.push("[CÔNG CỤ VBOOK ĐANG BẬT]");
    lines.push("Bạn có quyền gọi các công cụ bên dưới để đọc thông tin truyện, mục lục, nội dung chương, tủ sách hoặc từ điển của người dùng trên vBook.");
    lines.push("Khi cần gọi một hoặc nhiều công cụ, HÃY CHỈ xuất các khối thẻ theo đúng cú pháp sau (KHÔNG viết thêm lời giải thích, KHÔNG bọc trong markdown code fence ```):");
    lines.push(TOOL_OPEN_TAG + "{\"name\":\"ten_cong_cu\",\"args\":{...}}" + TOOL_CLOSE_TAG);
    lines.push("Sau khi hệ thống trả về kết quả công cụ trong [KẾT QUẢ CÔNG CỤ], bạn mới trả lời người dùng bằng tiếng Việt tự nhiên (và KHÔNG xuất thẻ " + TOOL_OPEN_TAG + " nữa nếu đã đủ thông tin).");
    lines.push("Danh sách công cụ:");
    for (var i = 0; i < declarations.length; i++) {
        var t = declarations[i];
        if (!t || !t.name) continue;
        var desc = t.description ? String(t.description).replace(/\s+/g, " ").trim() : "";
        var paramsStr = "";
        try {
            if (t.parameters) paramsStr = JSON.stringify(t.parameters);
        } catch (e) {}
        lines.push("- " + t.name + (desc ? (": " + desc) : "") + (paramsStr ? (" | params: " + paramsStr) : ""));
    }
    return lines.join("\n");
}

// Kiem tra chuoi co the la tien to dang do cua "<vbook_tool_call>" (de giu lai khong lo ra khung chat)
function aiMightBePartialToolTag(text) {
    if (!text) return false;
    var trimmed = String(text).replace(/^\s+/, "");
    if (!trimmed) return true; // chi moi co khoang trang dau dong
    if (trimmed.indexOf(TOOL_OPEN_TAG) === 0) return true;
    if (trimmed.length < TOOL_OPEN_TAG.length && TOOL_OPEN_TAG.indexOf(trimmed) === 0) return true;
    return false;
}

// Kiem tra co the dang mo the "<vbook_tool_call>" o cuoi chuoi hay khong, tra ve do dai phan an toan co the stream ngay
function aiSafeStreamPrefixLength(text) {
    if (!text) return 0;
    var openIdx = text.indexOf(TOOL_OPEN_TAG);
    if (openIdx !== -1) return openIdx;

    // Kiem tra xem cuoi chuoi co dang go do "<vbook_tool_call>" khong
    var maxCheck = Math.min(text.length, TOOL_OPEN_TAG.length - 1);
    for (var len = maxCheck; len >= 1; len--) {
        if (text.substring(text.length - len) === TOOL_OPEN_TAG.substring(0, len)) {
            return text.length - len;
        }
    }
    return text.length;
}

// Tach tat ca cac lenh goi tool hop le trong phan hoi cua Gemini Web
function aiParseToolCalls(text) {
    var calls = [];
    if (!text) return calls;
    var src = String(text);
    var pos = 0;
    while (true) {
        var start = src.indexOf(TOOL_OPEN_TAG, pos);
        if (start === -1) break;
        var contentStart = start + TOOL_OPEN_TAG.length;
        var end = src.indexOf(TOOL_CLOSE_TAG, contentStart);
        if (end === -1) break;
        var rawJson = src.substring(contentStart, end).trim();
        pos = end + TOOL_CLOSE_TAG.length;
        if (!rawJson) continue;
        try {
            var parsed = JSON.parse(rawJson);
            if (parsed && typeof parsed.name === "string" && parsed.name.trim()) {
                var argsObj = (parsed.args && typeof parsed.args === "object")
                    ? parsed.args
                    : ((parsed.arguments && typeof parsed.arguments === "object") ? parsed.arguments : {});
                calls.push({
                    name: parsed.name.trim(),
                    args: argsObj
                });
            }
        } catch (e) {}
    }
    return calls;
}

function aiStripToolCallBlocks(text) {
    if (!text) return "";
    return String(text).replace(/<vbook_tool_call>[\s\S]*?<\/vbook_tool_call>/g, "").trim();
}

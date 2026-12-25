// Main entry for vBook AI Assistant (`type: "ai"`, `chatStream`).
// Runs 100% in Gemini Web Temporary Chat (`isTempChat = true`) with vBook tool loop.
// Uses proven standard fetch + res.text() by default (matching gemini-web-translate-pro).
// Pure ES5 for Rhino runtime compatibility.

load("gemini_web.js");
load("tools.js");

var MAX_TOOL_ROUNDS = 4;

function formatAiError(code, detail) {
    var c = code || "server";
    var d = detail ? String(detail).trim() : "";
    return d ? ("ai_error:" + c + " - " + d) : ("ai_error:" + c);
}

function isToggleEnabled(val, defaultOn) {
    var s = String(val === null || val === undefined ? "" : val).trim().toLowerCase();
    if (s === "true") return true;
    if (s === "false") return false;
    return defaultOn;
}

function normalizeMessageContent(content) {
    if (content === null || content === undefined) return "";
    if (typeof content === "string") return content;
    if (Object.prototype.toString.call(content) === "[object Array]") {
        var parts = [];
        for (var i = 0; i < content.length; i++) {
            var item = content[i];
            if (typeof item === "string") {
                parts.push(item);
            } else if (item && typeof item.text === "string") {
                parts.push(item.text);
            }
        }
        return parts.join("\n");
    }
    try {
        return JSON.stringify(content);
    } catch (e) {
        return String(content);
    }
}

function buildTempChatPrompt(messages, toolsInstruction, toolRoundsLog, maxHistoryChars) {
    var systemParts = [];
    var convo = [];

    for (var i = 0; i < messages.length; i++) {
        var m = messages[i];
        if (!m) continue;
        var role = String(m.role || "user").toLowerCase();
        var text = normalizeMessageContent(m.content).trim();
        if (!text) continue;
        if (role === "system") {
            systemParts.push(text);
        } else {
            convo.push({ role: role, content: text });
        }
    }

    var limit = parseInt(maxHistoryChars, 10);
    if (isNaN(limit) || limit < 4000) limit = 36000;

    var kept = [];
    var used = 0;
    for (var j = convo.length - 1; j >= 0; j--) {
        var entry = convo[j];
        var len = entry.content.length + 24;
        if (kept.length > 0 && (used + len) > limit) break;
        kept.unshift(entry);
        used += len;
    }

    var blocks = [];

    if (systemParts.length > 0) {
        blocks.push("[CHỈ DẪN HỆ THỐNG]\n" + systemParts.join("\n\n"));
    }

    if (toolsInstruction) {
        blocks.push(toolsInstruction);
    }

    if (kept.length > 1) {
        var histLines = [];
        for (var h = 0; h < kept.length - 1; h++) {
            var label = kept[h].role === "assistant" ? "Trợ lý" : "Người dùng";
            histLines.push(label + ":\n" + kept[h].content);
        }
        blocks.push("[LỊCH SỬ TRÒ CHUYỆN TRƯỚC ĐÓ]\n" + histLines.join("\n\n"));
    }

    if (kept.length > 0) {
        var latest = kept[kept.length - 1];
        blocks.push("[YÊU CẦU HIỆN TẠI CỦA NGƯỜI DÙNG]\n" + latest.content);
    }

    if (toolRoundsLog && toolRoundsLog.length > 0) {
        blocks.push("[KẾT QUẢ CÔNG CỤ ĐÃ GỌI]\n" + toolRoundsLog.join("\n\n"));
        blocks.push("Dựa vào kết quả công cụ trên, hãy tiếp tục trả lời yêu cầu hiện tại của người dùng (hoặc gọi thêm công cụ nếu thực sự còn thiếu dữ liệu).");
    }

    return blocks.join("\n\n---\n\n");
}

function callGeminiTempChatWithRetry(prompt, tokensRef, modelObj, thinkLevel, tierCode, callbacks, useStream) {
    try {
        return gwStreamTempChat(prompt, tokensRef.tokens, modelObj, thinkLevel, tierCode, callbacks, useStream);
    } catch (e) {
        if ((e && (e.aiCode === "key" || e.isEmptyResponse || e.httpStatus === 401 || e.httpStatus === 403)) && !tokensRef.refreshed) {
            tokensRef.refreshed = true;
            tokensRef.tokens = gwFetchSessionTokens(true);
            return gwStreamTempChat(prompt, tokensRef.tokens, modelObj, thinkLevel, tierCode, callbacks, useStream);
        }
        throw e;
    }
}

function execute(messagesJson, selectedModel) {
    try {
        var messages;
        try {
            messages = JSON.parse(messagesJson);
            if (Object.prototype.toString.call(messages) !== "[object Array]") {
                return Response.error(formatAiError("bad_request", "messagesJson không phải mảng hợp lệ."));
            }
        } catch (e) {
            return Response.error(formatAiError("bad_request", "messagesJson không hợp lệ."));
        }

        var configuredModel = gwGetConfig("model", AUTO_MODEL_LABEL);
        var effectiveModelChoice = (selectedModel && String(selectedModel).trim() !== "")
            ? String(selectedModel).trim()
            : configuredModel;
        var thinkLevel = gwGetConfig("think_level", "Mặc định");
        var enableStream = isToggleEnabled(gwGetConfig("enable_stream", "false"), false);
        var showReasoning = isToggleEnabled(gwGetConfig("show_reasoning", "true"), true);
        var enableTools = isToggleEnabled(gwGetConfig("enable_tools", "true"), true);
        var maxHistoryChars = gwGetConfig("max_history_chars", "36000");

        var tokens;
        var accountInfo;
        try {
            aiEmitStatusSafe("thinking");
            tokens = gwFetchSessionTokens(false);
            accountInfo = gwFastAccountInfo(tokens, effectiveModelChoice);
        } catch (eInit) {
            return Response.error(formatAiError(eInit.aiCode || "key", eInit.message || String(eInit)));
        }

        var modelObj = gwResolveSelectedModel(effectiveModelChoice, accountInfo);
        var tokensRef = { tokens: tokens, refreshed: false };

        var declarations = enableTools ? aiGetToolDeclarations() : [];
        var hasTools = declarations.length > 0;
        var toolRoundsLog = [];

        for (var round = 0; round <= MAX_TOOL_ROUNDS; round++) {
            var allowToolsThisRound = hasTools && (round < MAX_TOOL_ROUNDS);
            var toolsInstruction = allowToolsThisRound ? aiBuildToolsInstruction(declarations) : "";
            var prompt = buildTempChatPrompt(messages, toolsInstruction, toolRoundsLog, maxHistoryChars);

            aiEmitStatusSafe("thinking");

            var emittedLen = 0;
            var startedGenerating = false;

            var callbacks = enableStream ? {
                onThoughtDelta: function (delta) {
                    if (showReasoning && delta) {
                        aiEmitStatusSafe("reasoning", { text: delta });
                    }
                },
                onTextSnapshot: function (fullText) {
                    if (!fullText) return;
                    if (allowToolsThisRound) {
                        if (fullText.indexOf(TOOL_OPEN_TAG) !== -1) {
                            return;
                        }
                        if (emittedLen === 0 && aiMightBePartialToolTag(fullText)) {
                            return;
                        }
                        var safeLen = aiSafeStreamPrefixLength(fullText);
                        if (safeLen > emittedLen) {
                            if (!startedGenerating) {
                                startedGenerating = true;
                                aiEmitStatusSafe("generating");
                            }
                            aiEmitTokenSafe(fullText.substring(emittedLen, safeLen));
                            emittedLen = safeLen;
                        }
                    } else {
                        if (fullText.length > emittedLen) {
                            if (!startedGenerating) {
                                startedGenerating = true;
                                aiEmitStatusSafe("generating");
                            }
                            aiEmitTokenSafe(fullText.substring(emittedLen));
                            emittedLen = fullText.length;
                        }
                    }
                }
            } : null;

            var result;
            try {
                result = callGeminiTempChatWithRetry(prompt, tokensRef, modelObj, thinkLevel, accountInfo.tier, callbacks, enableStream);
            } catch (eCall) {
                return Response.error(formatAiError(eCall.aiCode || "server", eCall.message || String(eCall)));
            }

            if (!enableStream && showReasoning && result.thought) {
                aiEmitStatusSafe("reasoning", { text: result.thought });
            }

            var fullAnswer = result.text || "";
            var calls = allowToolsThisRound ? aiParseToolCalls(fullAnswer) : [];

            if (calls.length === 0) {
                var finalOut = allowToolsThisRound ? aiStripToolCallBlocks(fullAnswer) : fullAnswer;
                if (enableStream) {
                    if (finalOut.length > emittedLen) {
                        if (!startedGenerating) {
                            startedGenerating = true;
                            aiEmitStatusSafe("generating");
                        }
                        aiEmitTokenSafe(finalOut.substring(emittedLen));
                        emittedLen = finalOut.length;
                    }
                    if (emittedLen > 0) return Response.success("");
                } else if (finalOut) {
                    aiEmitStatusSafe("generating");
                    aiEmitTokenSafe(finalOut);
                    return Response.success("");
                }
                if (finalOut) return Response.success(finalOut);
                return Response.error(formatAiError("empty", "Gemini Web không trả về nội dung."));
            }

            var roundEntries = [];
            for (var c = 0; c < calls.length; c++) {
                var call = calls[c];
                var statusData = { tool: call.name };
                if (call.args) {
                    for (var ak in call.args) {
                        if (call.args.hasOwnProperty(ak)) statusData[ak] = call.args[ak];
                    }
                }
                aiEmitStatusSafe("tool_call", statusData);
                var toolRes = aiExecuteToolSafe(call.name, call.args);
                var resJson = "";
                try {
                    resJson = JSON.stringify(toolRes);
                } catch (eJson) {
                    resJson = String(toolRes);
                }
                if (resJson.length > 24000) {
                    resJson = resJson.substring(0, 24000) + "... [đã rút gọn]";
                }
                roundEntries.push("Công cụ: " + call.name + "\nTham số: " + JSON.stringify(call.args || {}) + "\nKết quả:\n" + resJson);
            }
            toolRoundsLog.push(roundEntries.join("\n\n"));
        }

        return Response.error(formatAiError("empty", "Vượt quá số vòng gọi công cụ tối đa."));
    } catch (eFatal) {
        return Response.error(formatAiError("server", String(eFatal && eFatal.message ? eFatal.message : eFatal)));
    }
}

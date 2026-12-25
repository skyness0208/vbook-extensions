// Action script: test Gemini Web Temporary Chat connection and report exact step timings or error.
load("gemini_web.js");

function execute() {
    var logs = [];
    var t0 = new Date().getTime();
    try {
        var tokens = gwFetchSessionTokens(false);
        var t1 = new Date().getTime();
        logs.push("1. Lấy token SNlM0e: OK (" + (t1 - t0) + " ms)");

        var configuredModel = gwGetConfig("model", AUTO_MODEL_LABEL);
        var thinkLevel = gwGetConfig("think_level", "Mặc định");
        var accountInfo = gwFastAccountInfo(tokens, configuredModel);
        var modelObj = gwResolveSelectedModel(configuredModel, accountInfo);
        logs.push("2. Model đang chọn: " + modelObj.name + (modelObj.id ? (" [" + modelObj.id + "]") : " [mode " + modelObj.mode + "]"));

        var t2 = new Date().getTime();
        var res = gwStreamTempChat("Trả lời đúng 2 từ: Xin chào", tokens, modelObj, thinkLevel, accountInfo.tier, null, false);
        var t3 = new Date().getTime();
        logs.push("3. Gửi Temporary Chat: OK (" + (t3 - t2) + " ms)");
        logs.push("4. Phản hồi: " + String(res.text || "").substring(0, 160));
        logs.push("Tổng thời gian: " + (t3 - t0) + " ms");
        return Response.success(logs.join("\n"));
    } catch (e) {
        var tErr = new Date().getTime();
        logs.push("LỖI sau " + (tErr - t0) + " ms: " + String(e && e.message ? e.message : e));
        return Response.error(logs.join("\n"));
    }
}

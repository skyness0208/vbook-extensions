// Action script: force-refresh session tokens and account models list.
load("gemini_web.js");

function execute() {
    try {
        var tokens = gwFetchSessionTokens(true);
        var info = gwDiscoverAccountInfo(tokens, true);
        var names = [];
        if (info && info.models) {
            for (var i = 0; i < info.models.length; i++) {
                names.push("- " + info.models[i].name + " (" + info.models[i].id + ")");
            }
        }
        var header = "Đã làm mới phiên đăng nhập Gemini Web.\nGói tài khoản: " + gwTierLabel(info.tier);
        if (names.length === 0) {
            return Response.success(header + "\nKhông tìm thấy model riêng biệt nào, sẽ dùng chế độ " + AUTO_MODEL_LABEL + ".");
        }
        return Response.success(header + "\nCác model quét được (" + names.length + "):\n" + names.join("\n"));
    } catch (e) {
        return Response.error(String(e && e.message ? e.message : e));
    }
}

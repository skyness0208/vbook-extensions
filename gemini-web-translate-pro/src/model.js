load("gemini_web.js");

function execute() {
    var items = [
        {
            id: "auto",
            name: "Tự động",
            description: "Thích ứng với nhu cầu của bạn (chuẩn app Gemini)",
            isNetworkRequired: true
        }
    ];

    try {
        var models = [];
        try {
            var tokens = gwFetchSessionTokens(false);
            models = gwDiscoverAccountModels(tokens, true);
        } catch (eFirst) {}

        if (!models || models.length === 0) {
            var freshTokens = gwFetchSessionTokens(true);
            models = gwDiscoverAccountModels(freshTokens, true);
        }

        for (var i = 0; i < models.length; i++) {
            var m = models[i];
            if (m && m.id && m.name) {
                items.push({
                    id: m.id,
                    name: m.name,
                    description: "Mô hình khả dụng trên tài khoản của bạn",
                    isNetworkRequired: true
                });
            }
        }
    } catch (e) {}

    return Response.success(items);
}
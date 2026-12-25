// Dynamic settings schema for Gemini Web AI (auto-discovers account models including Helium).
// Pure ES5 for Rhino runtime compatibility.

load("gemini_web.js");

function execute() {
    var modelValues = [AUTO_MODEL_LABEL];
    var modelSubtitle = "Tự động quét từ tài khoản Gemini Web của bạn";
    var tierText = "";

    try {
        var tokens = gwFetchSessionTokens(false);
        var info = gwDiscoverAccountInfo(tokens, false);
        if (info && info.models && info.models.length > 0) {
            for (var i = 0; i < info.models.length; i++) {
                var name = info.models[i].name;
                if (name && modelValues.indexOf(name) === -1) {
                    modelValues.push(name);
                }
            }
            tierText = gwTierLabel(info.tier);
            modelSubtitle = "Đã quét " + info.models.length + " model (Gói: " + tierText + "). Dùng mục Hành động nếu muốn quét lại.";
        }
    } catch (e) {
        modelSubtitle = "Chưa quét được model (hãy đăng nhập gemini.google.com trong trình duyệt vBook). Đang dùng danh sách mặc định.";
    }

    if (modelValues.length === 1) {
        modelValues.push("Gemini Helium");
        modelValues.push("Gemini 4 Neon");
        modelValues.push("Gemini 4 Carbon");
        modelValues.push("Gemini 3.5 Flash-Lite");
    }

    var schema = {};

    schema.model = {
        "title": "Model Gemini Web",
        "subtitle": modelSubtitle,
        "default": AUTO_MODEL_LABEL,
        "values": modelValues,
        "mode": "select",
        "format": "single"
    };

    schema.think_level = {
        "title": "Mức độ tư duy (Thinking)",
        "subtitle": "Áp dụng cho model hỗ trợ suy nghĩ (Helium / Neon / Carbon)",
        "default": "Mặc định",
        "values": [
            "Mặc định",
            "Thấp (Low)",
            "Trung bình (Medium)",
            "Cao (High)"
        ],
        "mode": "select",
        "format": "single"
    };

    schema.enable_stream = {
        "title": "Thử nghiệm: Hiện chữ từng nhịp (Streaming)",
        "subtitle": "Nên TẮT (mặc định) để dùng kiểu fetch ổn định giống gemini-web-translate-pro, tránh kẹt đọc luồng trên Gemini Web",
        "mode": "toggle",
        "default": "false"
    };

    schema.show_reasoning = {
        "title": "Hiển thị tóm tắt suy nghĩ",
        "subtitle": "Hiện khung suy nghĩ gập gọn phía trên câu trả lời (nếu model có trả về)",
        "mode": "toggle",
        "default": "true"
    };

    schema.enable_tools = {
        "title": "Bật công cụ đọc truyện vBook",
        "subtitle": "Cho phép AI tự đọc chương, mục lục, thông tin truyện, tủ sách... trong vBook",
        "mode": "toggle",
        "default": "true"
    };

    schema.max_history_chars = {
        "title": "Giới hạn ký tự lịch sử gửi kèm",
        "subtitle": "Tự cắt bớt tin nhắn quá cũ khi đoạn chat dài (khuyến nghị 24000 - 48000)",
        "mode": "input",
        "format": "number",
        "default": "36000"
    };

    return Response.success(schema);
}

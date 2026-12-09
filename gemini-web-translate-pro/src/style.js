function execute() {
    return Response.success([
        {
            id: "default",
            name: "Tư duy: Mặc định",
            description: "Để Gemini tự chọn mức tư duy theo mô hình"
        },
        {
            id: "low",
            name: "Tư duy: Thấp",
            description: "Phản hồi nhanh, suy luận ngắn gọn"
        },
        {
            id: "medium",
            name: "Tư duy: Trung bình",
            description: "Cân bằng giữa tốc độ và độ mượt văn phong"
        },
        {
            id: "high",
            name: "Tư duy: Cao",
            description: "Suy luận sâu nhất, chuẩn ngữ cảnh và xưng hô"
        }
    ]);
}

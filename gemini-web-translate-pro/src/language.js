function readLangConfigBool(varName, fallback) {
    try {
        var val = eval("typeof " + varName + " !== 'undefined' ? " + varName + " : null");
        if (val !== null && val !== undefined) {
            if (typeof val === "boolean") return val;
            return String(val).toLowerCase() === "true";
        }
    } catch (e) {}
    return fallback;
}

function readLangConfigString(varName, fallback) {
    try {
        var val = eval("typeof " + varName + " !== 'undefined' ? " + varName + " : null");
        if (val !== null && val !== undefined && String(val).trim() !== "") {
            return String(val);
        }
    } catch (e) {}
    return fallback;
}

function execute() {
    var list = [
        { id: "zh", name: "Tiếng Trung" },
        { id: "vi", name: "Tiếng Việt" },
        { id: "en", name: "Tiếng Anh" },
        { id: "ja", name: "Tiếng Nhật" },
        { id: "ko", name: "Tiếng Hàn" }
    ];

    var keepHistory = readLangConfigBool("keep_history", false);
    var rawSessions = readLangConfigString("session_list", "");

    if (keepHistory && rawSessions) {
        var lines = rawSessions.split(/\r?\n/);
        var seen = {};
        for (var i = 0; i < lines.length; i++) {
            var name = lines[i].trim();
            if (!name) continue;
            var key = name.toLowerCase();
            if (seen[key]) continue;
            seen[key] = true;
            list.push({
                id: "session:" + name,
                name: name
            });
        }
    }

    return Response.success(list);
}

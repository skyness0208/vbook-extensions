function readLangConfigRaw(varName) {
    try {
        if (typeof localConfig !== "undefined" && localConfig && typeof localConfig.getItem === "function") {
            var dynVal = localConfig.getItem(varName);
            if (dynVal !== null && dynVal !== undefined) {
                return dynVal;
            }
        }
    } catch (e) {}
    try {
        var staticVal = eval("typeof " + varName + " !== 'undefined' ? " + varName + " : null");
        if (staticVal !== null && staticVal !== undefined) {
            return staticVal;
        }
    } catch (e2) {}
    return null;
}

function readLangConfigBool(varName, fallback) {
    var val = readLangConfigRaw(varName);
    if (val !== null && val !== undefined) {
        if (typeof val === "boolean") return val;
        var s = String(val).trim().toLowerCase();
        if (s === "true") return true;
        if (s === "false") return false;
    }
    return fallback;
}

function readLangConfigString(varName, fallback) {
    var val = readLangConfigRaw(varName);
    if (val !== null && val !== undefined && String(val).trim() !== "") {
        return String(val);
    }
    return fallback;
}

function execute() {
    var list = [
        { id: "zh", name: "Tiếng Trung", type: "from" },
        { id: "vi", name: "Tiếng Việt", type: "to" }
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
                name: name,
                type: "to"
            });
        }
    }

    return Response.success(list);
}

// Stored profiles may predate the current schema or have been edited externally.
export function readMap(settings, key) {
    try {
        const data = JSON.parse(settings.get_string(key));
        if (data && typeof data === 'object' && !Array.isArray(data))
            return Object.assign(Object.create(null), data);
    } catch {}
    return Object.create(null);
}

export function validPair(pair) {
    return (
        Array.isArray(pair) &&
        pair.length === 2 &&
        pair.every(n => Number.isFinite(n) && n >= 0.05 && n <= 5)
    );
}
export function scrollRules(settings) {
    const rules = readMap(settings, 'scroll-rules');
    for (const [id, value] of Object.entries(rules)) if (!validPair(value)) delete rules[id];
    return rules;
}
export function layouts(settings) {
    const data = readMap(settings, 'layouts');
    for (const [name, profile] of Object.entries(data)) {
        if (!profile || typeof profile !== 'object' || Array.isArray(profile)) {
            delete data[name];
            continue;
        }
        for (const key of ['internal', 'external']) {
            const item = profile[key];
            if (!item || typeof item !== 'object' || Array.isArray(item)) delete profile[key];
        }
    }
    return data;
}

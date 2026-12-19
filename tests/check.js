import { reconcile } from '../background.js';
const apps = new Map([
    ['a.b.c', 'One'],
    ['a.b.d', 'Two'],
    ['a.b.e', 'Three'],
]);
const current = { 'a.b.c': ['yes'], 'a.b.d': ['no'], 'x.y.z': ['ask'] };
const original = JSON.stringify(current);
let on = true,
    exceptions = ['a.b.d'],
    stored = '{}';
const mock = {
    get_boolean: () => on,
    get_strv: () => exceptions,
    get_string: () => stored,
    set_string: (_, v) => (stored = v),
};
async function call(method, args) {
    const v = args.deepUnpack();
    if (method === 'Lookup') return [JSON.parse(JSON.stringify(current))];
    if (method === 'DeletePermission') delete current[v[2]];
    else if (method === 'SetPermission') current[v[3]] = v[4];
    else throw Error('unknown');
}
await reconcile(mock, apps, call);
print('blocked', JSON.stringify(current));
if (current['a.b.c'][0] !== 'no' || current['a.b.d'][0] !== 'yes' || current['a.b.e'][0] !== 'no')
    throw Error('filter');
on = false;
await reconcile(mock, new Map(), call);
if (JSON.stringify(current) !== original || stored !== '{}') throw Error('restore');
import { selected, plan } from '../monitors.js';
import { scrollRules, layouts } from '../preferences-data.js';

const assert = (condition, name) => {
    if (!condition) throw new Error(name);
};
stored = '{"a.b.c":{}}';
let refused = false;
try {
    await reconcile(mock, apps, call);
} catch {
    refused = true;
}
assert(refused && JSON.stringify(current) === original, 'invalid backups must not change permissions');
const data = value => ({ get_string: () => value });
assert(!Object.keys(layouts(data('invalid'))).length, 'bad profile');
const rules = scrollRules(data('{"bad":[1,33],"ok":[0.4,1.4],"empty":null}'));
assert(Object.keys(rules).join() === 'ok', 'scroll bounds');
const mode = (w, h, hz, ...scales) => ({ w, h, hz, id: [w, h, hz].join('-'), scales, scale: 1 });
const laptop = {
    role: 'internal',
    port: 'eDP',
    colors: [0],
    list: [mode(1920, 1080, 60, 1, 2), mode(1920, 1080, 120, 1, 2)],
};
const monitor = {
    role: 'external',
    port: 'DP',
    colors: [0, 1],
    list: [mode(3840, 2160, 60, 1, 2), mode(1920, 1080, 60, 1)],
};
const x = { displays: [laptop, monitor], layout: 1 };
assert(selected(laptop).mode.hz === 120, 'highest refresh rate');
assert(selected(laptop, { hz: 60 }).mode.hz === 60, 'manual refresh rate');
assert(plan(x, 'Laptop only')[0][5][0][0] === 'eDP', 'laptop only');
assert(plan(x, 'Monitor only')[0][5][0][1] === '3840-2160-60', 'highest resolution');
const duplicate = plan(x, 'Duplicate', { external: { scale: 2 } });
assert(
    duplicate.length === 1 &&
        duplicate[0][2] === 1 &&
        duplicate[0][5].every(r => r[1].startsWith('1920-1080')),
    'shared modes',
);
const extended = plan(x, 'Extend', { external: { scale: 2, hdr: true } });
assert(
    extended[1][0] === 1920 && extended[0][5][0][2]['color-mode'].unpack() === 1,
    'scaled offset and HDR',
);
for (const [state, name] of [
    [x, 'invalid'],
    [{ displays: [laptop] }, 'Extend'],
    [{ displays: [laptop, monitor, monitor] }, 'Duplicate'],
]) {
    let rejected = false;
    try {
        plan(state, name);
    } catch {
        rejected = true;
    }
    assert(rejected, 'reject unsafe configuration');
}
print('Passed Flatpak, settings and display checks');

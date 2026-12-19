import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

export const modes = ['Extend', 'Duplicate', 'Laptop only', 'Monitor only'];
const iface = 'org.gnome.Mutter.DisplayConfig';
export const path = '/org/gnome/Mutter/DisplayConfig';
function call(method, params = null) {
    return new Promise((resolve, reject) =>
        Gio.DBus.session.call(
            iface,
            path,
            iface,
            method,
            params,
            null,
            Gio.DBusCallFlags.NONE,
            5000,
            null,
            (bus, res) => {
                try {
                    resolve(bus.call_finish(res).deepUnpack());
                } catch (e) {
                    reject(e);
                }
            },
        ),
    );
}
export async function state() {
    const [serial, physical, logical, props] = await call('GetCurrentState');
    const displays = physical
        .filter(m => !m[2]['is-for-lease']?.unpack())
        .map(([spec, list, p]) => ({
            port: spec[0],
            role: p['is-builtin']?.unpack() ? 'internal' : 'external',
            label: p['display-name']?.unpack() || spec[0],
            colors: p['supported-color-modes']?.deepUnpack() ?? [0],
            color: p['color-mode']?.unpack() ?? 0,
            list: list.map(([id, w, h, hz, scale, scales, flags]) => ({
                id,
                w,
                h,
                hz,
                scale,
                scales,
                preferred: flags['is-preferred']?.unpack(),
                current: flags['is-current']?.unpack(),
            })),
        }));
    return { serial, displays, logical, layout: props['layout-mode']?.unpack() ?? 1 };
}
export function snapshot(x) {
    return x.logical.map(([a, b, s, t, p, specs]) => [
        a,
        b,
        s,
        t,
        p,
        specs.map(([port]) => {
            const d = x.displays.find(v => v.port === port);
            return [
                port,
                d.list.find(m => m.current).id,
                { 'color-mode': new GLib.Variant('u', d.color) },
            ];
        }),
    ]);
}
export const size = m => m.w + '×' + m.h;
export function selected(d, p = {}, forced = null) {
    if (!d.list.length) throw Error('No usable display modes are available.');
    const dims = forced || p.size;
    const pref = d.list.reduce((a, b) => (b.w * b.h > a.w * a.h ? b : a));
    const same = d.list.filter(m => size(m) === dims);
    const choices = same.length ? same : d.list.filter(m => size(m) === size(pref));
    const mode = choices.find(m => m.hz === p.hz) ?? choices.reduce((a, b) => (a.hz > b.hz ? a : b));
    return { mode, scale: mode.scales.includes(p.scale) ? p.scale : mode.scale };
}
export function plan(x, name, p = {}) {
    if (!modes.includes(name)) throw Error('Unknown display layout.');
    const inside = x.displays.find(d => d.role === 'internal');
    const out = x.displays.filter(d => d.role === 'external');
    if (!inside || out.length > 1) throw Error('Use the laptop with at most one external monitor.');
    const ext = out[0];
    if (!ext && name !== modes[2]) throw Error('Connect an external monitor first.');
    const mirror = name === modes[1];
    let dims;
    if (mirror) {
        const common = ext.list
            .filter(m => inside.list.some(a => size(a) === size(m)))
            .sort((a, b) => b.w * b.h - a.w * a.h);
        if (!common.length) throw Error('These screens have no shared resolution.');
        dims = common.some(m => size(m) === p.external?.size) ? p.external?.size : size(common[0]);
    }
    const screens =
        name === modes[2]
            ? [inside]
            : name === modes[3]
              ? [ext]
              : p.left
                ? [inside, ext]
                : [ext, inside];
    let offset = 0;
    const result = screens.map(d => {
        const opt = p[d.role] || {};
        const { mode, scale } = selected(d, opt, dims);
        const hdr = opt.hdr && d.colors.includes(1);
        const primary = screens.length === 1 || (p.laptopPrimary ? d === inside : d === ext);
        const row = [
            offset,
            0,
            x.layout === 2 ? 1 : scale,
            0,
            primary,
            [[d.port, mode.id, { 'color-mode': new GLib.Variant('u', hdr ? 1 : 0) }]],
        ];
        offset += Math.round(mode.w / row[2]);
        return row;
    });
    if (!mirror) return result;
    const supported = screens.map(d => selected(d, p[d.role], dims).mode.scales);
    const both = supported[0].filter(v => supported[1].includes(v));
    if (!both.length) throw Error('No shared scale available.');
    return [
        [
            0,
            0,
            x.layout === 2 ? 1 : both.includes(p.external?.scale) ? p.external.scale : both[0],
            0,
            true,
            result.flatMap(r => r[5]),
        ],
    ];
}
export function apply(x, rows, method) {
    return call(
        'ApplyMonitorsConfig',
        new GLib.Variant('(uua(iiduba(ssa{sv}))a{sv})', [x.serial, method, rows, {}]),
    );
}

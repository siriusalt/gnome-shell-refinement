import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

export async function flatpaks() {
    const process = Gio.Subprocess.new(
        ['flatpak', 'list', '--app', '--columns=application,name'],
        Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE,
    );
    const output = await new Promise((resolve, reject) =>
        process.communicate_utf8_async(null, null, (p, r) => {
            try {
                const [, out] = p.communicate_utf8_finish(r);
                if (!p.get_successful()) throw Error('Flatpak list failed');
                resolve(out);
            } catch (e) {
                reject(e);
            }
        }),
    );
    const apps = new Map();
    for (const line of output.split('\n')) {
        const [id, name] = line.split('\t');
        if (/^[\w-]+(?:\.[\w-]+){2,}$/.test(id)) apps.set(id, name || id);
    }
    return apps;
}
const iface = 'org.freedesktop.impl.portal.PermissionStore';
function request(method, args) {
    return new Promise((resolve, reject) =>
        Gio.DBus.session.call(
            iface,
            '/org/freedesktop/impl/portal/PermissionStore',
            iface,
            method,
            args,
            null,
            0,
            5000,
            null,
            (b, r) => {
                try {
                    resolve(b.call_finish(r).deepUnpack());
                } catch (e) {
                    reject(e);
                }
            },
        ),
    );
}
export async function reconcile(s, apps, call = request, valid = () => true) {
    const table = ['background', 'background'];
    let permissions = {};
    try {
        [permissions] = await call('Lookup', new GLib.Variant('(ss)', table));
    } catch (e) {
        if (!e.message.includes('NotFound')) throw e;
    }
    const block = s.get_boolean('block-background');
    const allowed = new Set(s.get_strv('background-exceptions'));
    // Never replace a malformed backup with a fresh set of already-blocked permissions.
    const records = JSON.parse(s.get_string('previous-permissions'));
    if (
        !records ||
        typeof records !== 'object' ||
        Array.isArray(records) ||
        Object.entries(records).some(
            ([id, r]) =>
                !/^([\w-]+\.){2,}[\w-]+$/.test(id) ||
                !(
                    r?.before === null ||
                    (Array.isArray(r?.before) && r.before.every(v => typeof v === 'string'))
                ),
        )
    )
        throw Error('Invalid saved Flatpak permission backup');
    const save = () => s.set_string('previous-permissions', JSON.stringify(records));
    for (const id of new Set([...apps.keys(), ...Object.keys(records)])) {
        if (!valid()) return;
        const current = permissions[id] ?? null;
        const active = block && apps.has(id);
        if (!active && !records[id]) continue;
        const target = active ? [allowed.has(id) ? 'yes' : 'no'] : records[id].before;
        if (active && !records[id]) {
            records[id] = { before: current };
            save();
        }
        if (JSON.stringify(target) !== JSON.stringify(current)) {
            if (target === null)
                await call('DeletePermission', new GLib.Variant('(sss)', [...table, id]));
            else
                await call(
                    'SetPermission',
                    new GLib.Variant('(sbssas)', ['background', true, 'background', id, target]),
                );
        }
        if (!valid()) return;
        if (!active) {
            delete records[id];
            save();
        }
    }
}
export function backgrounds(s, clean) {
    let alive = true,
        serial = 0,
        running = false,
        timer = 0;
    async function update() {
        if (running || !alive) return;
        const token = serial;
        running = true;
        try {
            const block = s.get_boolean('block-background');
            if (!block && s.get_string('previous-permissions') === '{}') {
                s.reset('permission-status');
                return;
            }
            s.set_string('permission-status', 'Updating permissions…');
            const apps = block ? await flatpaks() : new Map();
            if (alive && serial === token)
                await reconcile(s, apps, request, () => alive && serial === token);
            if (alive && serial === token)
                s.set_string(
                    'permission-status',
                    block
                        ? 'Applied to ' + apps.size + ' installed apps.'
                        : 'Previous permissions restored.',
                );
        } catch (e) {
            if (alive)
                s.set_string(
                    'permission-status',
                    'Could not update all permissions. Check Flatpak and try again.',
                );
            console.warn(e.message);
        } finally {
            running = false;
            if (alive && serial !== token) schedule();
        }
    }
    function schedule() {
        serial++;
        if (timer) GLib.Source.remove(timer);
        timer = GLib.timeout_add_once(GLib.PRIORITY_DEFAULT_IDLE, 650, () => {
            timer = 0;
            update();
        });
    }
    const monitor = Gio.AppInfoMonitor.get();
    for (const [obj, event] of [
        [monitor, 'changed'],
        [s, 'changed::block-background'],
        [s, 'changed::background-exceptions'],
    ]) {
        const id = obj.connect(event, () => {
            if (obj !== monitor || s.get_boolean('block-background')) schedule();
        });
        clean.push(() => obj.disconnect(id));
    }
    clean.push(() => {
        alive = false;
        if (timer) GLib.Source.remove(timer);
    });
    if (s.get_boolean('block-background') || s.get_string('previous-permissions') !== '{}') schedule();
}

import { layouts, readMap } from './preferences-data.js';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Clutter from 'gi://Clutter';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Quick from 'resource:///org/gnome/shell/ui/quickSettings.js';
import * as Modal from 'resource:///org/gnome/shell/ui/modalDialog.js';
import * as Dialog from 'resource:///org/gnome/shell/ui/dialog.js';
import * as D from './monitors.js';

function tile(title, icon, clean) {
    const indicator = new Quick.SystemIndicator();
    const button = new Quick.QuickMenuToggle({ title, iconName: icon, toggleMode: false });
    button.menu.setHeader(icon, title);
    indicator.quickSettingsItems.push(button);
    clean.push(() => {
        button.destroy();
        indicator.destroy();
    });
    Main.panel.statusArea.quickSettings.addExternalIndicator(indicator);
    return [button, indicator];
}
const close = () => Main.panel.statusArea.quickSettings.menu.close();
export function displays(s, clean, owner) {
    const [button] = tile('Displays', 'video-display-symbolic', clean);
    let alive = true,
        busy = false,
        ports = null,
        delay = 0,
        previous = null;
    const signature = x => JSON.stringify(x.displays.map(d => d.port).sort());
    const undo = button.menu.addAction('Undo display change', () => {
        close();
        change(null);
    });
    undo.visible = false;
    async function change(name, restore = false) {
        if (busy || !alive) return;
        busy = true;
        try {
            const x = await D.state();
            if (!alive) return;
            const old = {
                ports: signature(x),
                rows: D.snapshot(x),
                name: s.get_string('last-layout'),
                profile: readMap(s, 'confirmed-profile'),
            };
            if (!name && (!previous || previous.ports !== old.ports)) return;
            const profile = !name ? previous.profile : restore ? old.profile : (layouts(s)[name] ?? {});
            const next = name ? D.plan(x, name, profile) : previous.rows;
            await D.apply(x, next, 0);
            if (!alive) return;
            // Use Mutter's session method. Persistent mode opens a second
            // confirmation dialog. ShellRefinements stores the profile across sessions.
            await D.apply(x, next, 1);
            if (!alive) return;
            s.set_string('confirmed-profile', JSON.stringify(profile));
            s.set_string('last-layout', name || previous.name);
            previous = name ? old : null;
            if (alive) undo.visible = !!previous;
        } catch (e) {
            if (alive) Main.notifyError('Displays', e.message);
        } finally {
            busy = false;
        }
    }
    for (const name of D.modes)
        button.menu.addAction(name, () => {
            close();
            change(name);
        });
    button.menu.addAction('Configure displays…', () => {
        close();
        s.set_string('prefs-page', 'Displays');
        owner.openPreferences();
    });
    button.connect('clicked', () => button.menu.open());
    async function update() {
        try {
            const x = await D.state();
            if (!alive) return;
            const key = signature(x);
            const connected = x.displays.length === 2;
            const reconnect =
                ports !== key && connected && (ports !== null || Main.layoutManager._startingUp);
            if (previous && previous.ports !== key) {
                previous = null;
                undo.visible = false;
            }
            ports = key;
            button.subtitle =
                x.logical.length > 1
                    ? 'Extend'
                    : x.logical[0]?.[5].length > 1
                      ? 'Duplicate'
                      : x.displays.some(d => d.role === 'internal' && d.list.some(m => m.current))
                        ? 'Laptop only'
                        : 'Monitor only';
            button.checked = connected;
            const last = s.get_string('last-layout');
            if (
                reconnect &&
                !busy &&
                D.modes.includes(last) &&
                s.get_boolean('auto-restore') &&
                !Main.sessionMode.isLocked
            )
                change(last, true);
        } catch (e) {
            console.warn('ShellRefinements Displays: ' + e.message);
        }
    }
    const signal = Main.layoutManager.connect('monitors-changed', () => {
        if (delay) GLib.Source.remove(delay);
        delay = GLib.timeout_add_once(GLib.PRIORITY_DEFAULT, 900, () => {
            delay = 0;
            update();
        });
    });
    clean.push(() => {
        alive = false;
        Main.layoutManager.disconnect(signal);
        if (delay) GLib.Source.remove(delay);
    });
    update();
}

// GNOME session inhibitor flags.
const SLEEP = 4;
const IDLE = 8;
export function awake(s, clean) {
    const [button, indicator] = tile('Keep Awake', 'view-reveal-symbolic', clean);
    const icon = indicator._addIndicator();
    icon.icon_name = 'view-reveal-symbolic';
    let custom = null;
    let manual = false,
        timer = 0,
        alive = true,
        cookie = 0,
        held = 0,
        target = 0,
        pending = false,
        wanted = false,
        until = 0;
    const bus = Gio.DBus.session;
    const sm = 'org.gnome.SessionManager';
    const players = new Map();
    const queries = new Map();
    function release(id) {
        if (!id) return;
        bus.call(
            sm,
            '/org/gnome/SessionManager',
            sm,
            'Uninhibit',
            new GLib.Variant('(u)', [id]),
            null,
            0,
            5000,
            null,
            null,
        );
    }
    // Take the new inhibitor before dropping the old one, so there is never a gap.
    function inhibit() {
        if (pending || target === held) return;
        if (!target) {
            release(cookie);
            cookie = held = 0;
            return;
        }
        pending = true;
        const flags = target;
        bus.call(
            sm,
            '/org/gnome/SessionManager',
            sm,
            'Inhibit',
            new GLib.Variant('(susu)', ['Shell Refinements', 0, 'Keep Awake', flags]),
            null,
            0,
            5000,
            null,
            (b, r) => {
                pending = false;
                try {
                    const [next] = b.call_finish(r).deepUnpack();
                    release(cookie);
                    cookie = next;
                    held = flags;
                    inhibit();
                } catch (e) {
                    if (alive) {
                        icon.visible = false;
                        button.checked = false;
                        button.subtitle = 'Unavailable';
                        console.warn(e.message);
                    }
                }
            },
        );
    }
    function refresh() {
        if (!alive) return;
        const playing = s.get_boolean('awake-media') && [...players.values()].includes('Playing');
        const full =
            s.get_boolean('awake-fullscreen') && Main.layoutManager.monitors.some(m => m.inFullscreen);
        wanted = manual || playing || full;
        button.checked = wanted;
        button.subtitle = manual
            ? until
                ? 'Until ' +
                  new Date(until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                : 'Indefinite'
            : playing
              ? 'Media playing'
              : full
                ? 'Full screen'
                : 'Off';
        icon.visible = wanted && s.get_boolean('awake-indicator');
        // Watching something keeps the screen on. A manual timer only stops sleep
        // unless the user also asked for the screen to stay unlocked.
        const screen = playing || full || s.get_boolean('awake-screen');
        target = wanted ? (screen ? SLEEP | IDLE : SLEEP) : 0;
        inhibit();
    }
    function set(minutes) {
        if (timer) GLib.Source.remove(timer);
        timer = 0;
        manual = minutes !== null;
        until = minutes ? Date.now() + minutes * 60000 : 0;
        if (minutes)
            timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, minutes * 60, () => {
                timer = 0;
                set(null);
                return GLib.SOURCE_REMOVE;
            });
        refresh();
    }
    button.connect('clicked', () => {
        if (manual || !wanted) set(manual ? null : 0);
        else button.menu.open();
    });
    for (const [name, n] of [
        ['15 minutes', 15],
        ['30 minutes', 30],
        ['1 hour', 60],
        ['Indefinite', 0],
        ['Custom duration…', -1],
    ]) {
        button.menu.addAction(name, () => {
            close();
            if (n !== -1) {
                set(n);
                return;
            }
            const dialog = (custom = new Modal.ModalDialog());
            dialog.connect('closed', () => {
                custom = null;
            });
            dialog.contentLayout.add_child(
                new Dialog.MessageDialogContent({
                    title: 'Keep awake for',
                    description: 'Enter 1 to 1440 minutes',
                }),
            );
            const entry = new St.Entry({ text: String(s.get_int('custom-minutes')), can_focus: true });
            dialog.contentLayout.add_child(entry);
            const start = () => {
                const v = Number(entry.get_text());
                if (Number.isInteger(v) && v >= 1 && v <= 1440) {
                    s.set_int('custom-minutes', v);
                    set(v);
                    dialog.close();
                }
            };
            entry.clutter_text.connect('activate', start);
            dialog.setButtons([
                { label: 'Cancel', key: Clutter.KEY_Escape, action: () => dialog.close() },
                { label: 'Start', action: start },
            ]);
            dialog.setInitialKeyFocus(entry.clutter_text);
            if (!dialog.open()) {
                dialog.destroy();
                custom = null;
            }
        });
    }
    function option(key, title) {
        const row = button.menu.addAction(title, () => s.set_boolean(key, !s.get_boolean(key)));
        function sync() {
            row.label.text = (s.get_boolean(key) ? '✓  ' : '     ') + title;
            refresh();
        }
        const id = s.connect('changed::' + key, sync);
        clean.push(() => s.disconnect(id));
        sync();
    }
    option('awake-fullscreen', 'Full-screen apps');
    option('awake-media', 'Media playback');
    option('awake-screen', 'Keep screen unlocked');
    option('awake-indicator', 'Show status icon');
    const fullId = global.display.connect('in-fullscreen-changed', refresh);
    let subs = [],
        generation = 0;
    function monitor() {
        generation++;
        const current = generation;
        for (const id of subs) bus.signal_unsubscribe(id);
        subs = [];
        queries.clear();
        players.clear();
        refresh();
        if (!s.get_boolean('awake-media') || !alive) return;
        const db = 'org.freedesktop.DBus',
            mp = 'org.mpris.MediaPlayer2.Player',
            path = '/org/mpris/MediaPlayer2';
        function query(name) {
            if (!name.startsWith('org.mpris.MediaPlayer2.') || generation !== current) return;
            const token = Symbol();
            queries.set(name, token);
            bus.call(
                name,
                path,
                db + '.Properties',
                'Get',
                new GLib.Variant('(ss)', [mp, 'PlaybackStatus']),
                null,
                Gio.DBusCallFlags.NO_AUTO_START,
                3000,
                null,
                (b, r) => {
                    if (generation !== current || queries.get(name) !== token) return;
                    queries.delete(name);
                    try {
                        players.set(name, b.call_finish(r).deepUnpack()[0].unpack());
                    } catch {
                        players.delete(name);
                    }
                    refresh();
                },
            );
        }
        subs.push(
            bus.signal_subscribe(db, db, 'NameOwnerChanged', null, null, 0, (_b, _a, _p, _i, _n, v) => {
                const [name, , to] = v.deepUnpack();
                if (to) query(name);
                else {
                    queries.delete(name);
                    if (players.delete(name)) refresh();
                }
            }),
        );
        subs.push(
            bus.signal_subscribe(
                null,
                db + '.Properties',
                'PropertiesChanged',
                path,
                mp,
                0,
                (_b, _a, _p, _i, _n, v) => {
                    if (v.deepUnpack()[1].PlaybackStatus) for (const name of players.keys()) query(name);
                },
            ),
        );
        bus.call(db, '/org/freedesktop/DBus', db, 'ListNames', null, null, 0, 3000, null, (b, r) => {
            try {
                b.call_finish(r).deepUnpack()[0].forEach(query);
            } catch {}
        });
    }
    // Keep Awake keeps running on the lock screen, but cannot be changed there.
    function lock() {
        button.visible = !Main.sessionMode.isLocked;
        if (Main.sessionMode.isLocked) {
            // Drop the duration entry and its key handlers without a close animation.
            custom?.destroy();
            custom = null;
        }
    }
    const lockId = Main.sessionMode.connect('updated', lock);
    lock();
    const id = s.connect('changed::awake-media', monitor);
    clean.push(() => {
        alive = false;
        custom?.destroy();
        custom = null;
        monitor();
        s.disconnect(id);
        global.display.disconnect(fullId);
        Main.sessionMode.disconnect(lockId);
        if (timer) GLib.Source.remove(timer);
        target = 0;
        inhibit();
    });
    monitor();
}

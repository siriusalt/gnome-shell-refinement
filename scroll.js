import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import { scrollRules, validPair } from './preferences-data.js';
import { runHelper } from './subprocess.js';

// Locking and unlocking can overlap two instances. Never run their helpers together.
let turn = null;

export function scrolling(s, clean) {
    const path = GLib.find_program_in_path('wsf');
    if (!path) return;
    const cancellable = new Gio.Cancellable();
    const tracker = Shell.WindowTracker.get_default();
    let original = null,
        current = null,
        busy = false,
        alive = true,
        pending = false,
        timeout = 0,
        focus = 0;
    let rules = scrollRules(s);
    // The factors to restore survive a crash or logout that skipped cleanup.
    function saved() {
        try {
            const pair = JSON.parse(s.get_string('scroll-original'));
            return validPair(pair) ? pair : null;
        } catch {
            return null;
        }
    }
    const enabled = () => alive && s.get_boolean('scroll');

    function factors() {
        const w = global.display.focus_window;
        const keys = [
            tracker.focus_app?.get_id()?.replace(/\.desktop$/, ''),
            w?.get_wm_class(),
            w?.get_wm_class_instance(),
        ];
        for (const key of keys) {
            if (!key) continue;
            const rule = rules[key] ?? rules[key.toLowerCase()];
            if (rule) return rule;
        }
        return rules['*'] ?? [1, 1];
    }

    // Serialize helpers and restore the actual pre-extension factors on disable.
    async function apply() {
        if (busy) {
            pending = true;
            return;
        }
        busy = true;
        const before = turn;
        let done;
        const mine = new Promise(resolve => (done = resolve));
        turn = mine;
        await before;
        try {
            if (alive && !original && (enabled() || saved())) {
                const info = JSON.parse(await runHelper([path, 'get', '--json'], cancellable, true));
                if (!alive) return;
                if (!enabled() && !saved()) return;
                const pair = [info.scroll_vertical_factor, info.scroll_horizontal_factor];
                if (!validPair(pair)) throw Error('Cannot read current WSF factors');
                original = saved() ?? pair;
                current = pair;
                s.set_string('scroll-original', JSON.stringify(original));
            }
            if (!original) return;
            // A full reset clears both keys. Never restore stale WSF factors over it.
            const reset = alive && !enabled() && !s.get_user_value('scroll-rules');
            const next = enabled() ? factors() : reset ? [1, 1] : original;
            if (String(current) !== String(next)) {
                await runHelper([
                    path,
                    'set',
                    '--scroll-vertical',
                    String(next[0]),
                    '--scroll-horizontal',
                    String(next[1]),
                ], null);
                current = next;
            }
            if (!enabled() && (reset || String(current) === String(original))) {
                original = current = null;
                s.reset('scroll-original');
            }
        } catch (e) {
            if (alive || original) console.warn('Touchpad scrolling: ' + e.message);
        } finally {
            busy = false;
            if (turn === mine) turn = null;
            done();
            if (pending) {
                pending = false;
                apply();
            }
        }
    }
    function schedule() {
        if (timeout) GLib.Source.remove(timeout);
        timeout = GLib.timeout_add_once(GLib.PRIORITY_DEFAULT, 120, () => {
            timeout = 0;
            apply();
        });
    }
    function sync() {
        if (enabled()) {
            rules = scrollRules(s);
            if (!focus) focus = global.display.connect('notify::focus-window', schedule);
            schedule();
        } else {
            if (focus) global.display.disconnect(focus);
            if (timeout) GLib.Source.remove(timeout);
            focus = timeout = 0;
            apply();
        }
    }
    const ids = ['scroll', 'scroll-rules'].map(key => s.connect('changed::' + key, sync));
    clean.push(() => {
        alive = false;
        cancellable.cancel();
        for (const id of ids) s.disconnect(id);
        sync();
    });
    sync();
}

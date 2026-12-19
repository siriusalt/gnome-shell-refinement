import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import { scrollRules, validPair } from './preferences-data.js';

function run(path, args) {
    return new Promise((resolve, reject) => {
        const process = Gio.Subprocess.new(
            [path, ...args],
            Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE,
        );
        process.communicate_utf8_async(null, null, (p, result) => {
            try {
                const [, output] = p.communicate_utf8_finish(result);
                if (!p.get_successful()) throw Error('WSF command failed');
                resolve(output);
            } catch (e) {
                reject(e);
            }
        });
    });
}

export function scrolling(s, clean) {
    const path = GLib.find_program_in_path('wsf');
    if (!path) return;
    const tracker = Shell.WindowTracker.get_default();
    let original = null,
        current = null,
        busy = false,
        alive = true,
        pending = false,
        timeout = 0,
        focus = 0;
    let rules = scrollRules(s);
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
        return rules['*'] ?? [0.3, 1];
    }

    // Serialize helpers and restore the actual pre-extension factors on disable.
    async function apply() {
        if (busy) {
            pending = true;
            return;
        }
        busy = true;
        try {
            if (!original && enabled()) {
                const info = JSON.parse(await run(path, ['get', '--json']));
                if (!enabled()) return;
                const pair = [info.scroll_vertical_factor, info.scroll_horizontal_factor];
                if (!validPair(pair)) throw Error('Cannot read current WSF factors');
                original = current = pair;
            }
            if (!original) return;
            const next = enabled() ? factors() : original;
            if (String(current) !== String(next)) {
                await run(path, [
                    'set',
                    '--scroll-vertical',
                    String(next[0]),
                    '--scroll-horizontal',
                    String(next[1]),
                ]);
                current = next;
            }
            if (!enabled() && String(current) === String(original)) original = current = null;
        } catch (e) {
            console.warn('Touchpad scrolling: ' + e.message);
        } finally {
            busy = false;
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
        for (const id of ids) s.disconnect(id);
        sync();
    });
    sync();
}

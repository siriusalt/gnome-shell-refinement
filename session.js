import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import Clutter from 'gi://Clutter';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Modal from 'resource:///org/gnome/shell/ui/modalDialog.js';
import * as Dialog from 'resource:///org/gnome/shell/ui/dialog.js';

export function sessions(s, clean) {
    const system = Shell.AppSystem.get_default();
    const bus = Gio.DBus.session;
    const sources = new Set();
    let hooks = [],
        dialog = null,
        paused = false,
        leaving = false;
    const enabled = () => s.get_boolean('restore-apps');
    function later(ms, callback) {
        const id = GLib.timeout_add_once(GLib.PRIORITY_DEFAULT_IDLE, ms, () => {
            sources.delete(id);
            if (!leaving && enabled()) callback();
        });
        sources.add(id);
        return id;
    }
    function snapshot() {
        if (paused || leaving || !enabled() || Main.sessionMode.isLocked) return;
        const ids = system
            .get_running()
            .filter(
                app =>
                    app.get_app_info()?.should_show() &&
                    app
                        .get_windows()
                        .some(w => !w.skip_taskbar && w.get_window_type() === Meta.WindowType.NORMAL),
            )
            .map(app => app.get_id())
            .sort();
        const saved = [...new Set(ids)];
        if (JSON.stringify(saved) !== JSON.stringify(s.get_strv('saved-apps')))
            s.set_strv('saved-apps', saved);
    }
    let saveId = 0;
    function schedule() {
        if (paused || leaving) return;
        if (saveId) {
            GLib.Source.remove(saveId);
            sources.delete(saveId);
        }
        saveId = later(1250, () => {
            saveId = 0;
            snapshot();
        });
    }
    function missing(ids) {
        const running = new Set(system.get_running().map(a => a.get_id()));
        return [...new Set(ids)]
            .filter(id => id.endsWith('.desktop') && !id.includes('/') && !running.has(id))
            .map(id => system.lookup_app(id))
            .filter(a => a?.get_app_info()?.should_show() && a.state === Shell.AppState.STOPPED);
    }
    function prompt(ids, attempt = 0) {
        const apps = missing(ids);
        if (!apps.length || attempt > 5) {
            paused = false;
            schedule();
            return;
        }
        if (Main.sessionMode.isLocked || Main.layoutManager._startingUp) {
            later(2000, () => prompt(ids, attempt + 1));
            return;
        }
        const box = new Modal.ModalDialog();
        dialog = box;
        const names = apps
            .slice(0, 5)
            .map(a => a.get_name())
            .join(', ');
        box.contentLayout.add_child(
            new Dialog.MessageDialogContent({
                title: apps.length === 1 ? 'Reopen your last app?' : 'Reopen ' + apps.length + ' apps?',
                description:
                    names +
                    (apps.length > 5 ? ' and ' + (apps.length - 5) + ' more' : '') +
                    '\nOnly apps that are still closed will open.',
            }),
        );
        function decide(restore) {
            if (dialog !== box) return;
            dialog = null;
            box.close();
            const queue = restore ? apps.map(a => a.get_id()) : [];
            function step() {
                if (!queue.length || Main.sessionMode.isLocked) {
                    paused = false;
                    schedule();
                    return;
                }
                const app = missing([queue.shift()])[0];
                try {
                    app?.activate();
                } catch (e) {
                    console.warn('App restore: ' + e.message);
                }
                later(750, step);
            }
            later(300, step);
        }
        box.setButtons([
            { label: 'Start fresh', key: Clutter.KEY_Escape, action: () => decide(false) },
            { label: 'Restore', action: () => decide(true) },
        ]);
        if (!box.open()) {
            box.destroy();
            dialog = null;
            later(1500, () => prompt(ids, attempt + 1));
        }
    }
    function stop() {
        for (const id of sources) GLib.Source.remove(id);
        sources.clear();
        saveId = 0;
        for (const fn of hooks.splice(0)) fn();
        dialog?.destroy();
        dialog = null;
        paused = false;
    }
    function setup(startup) {
        stop();
        if (!enabled()) {
            s.reset('saved-apps');
            return;
        }
        for (const [obj, event] of [
            [system, 'app-state-changed'],
            [global.display, 'window-created'],
        ]) {
            const id = obj.connect(event, schedule);
            hooks.push(() => obj.disconnect(id));
        }
        const sub = bus.signal_subscribe(
            'org.gnome.Shell',
            'org.gnome.SessionManager.EndSessionDialog',
            null,
            '/org/gnome/SessionManager/EndSessionDialog',
            null,
            0,
            (_b, _a, _p, _i, name) => {
                if (name.startsWith('Confirmed')) {
                    snapshot();
                    leaving = true;
                }
            },
        );
        hooks.push(() => bus.signal_unsubscribe(sub));
        const ids = s.get_strv('saved-apps');
        if (startup && ids.length) {
            paused = true;
            later(4500, () => prompt(ids));
        } else schedule();
    }
    const id = s.connect('changed::restore-apps', () => setup(false));
    clean.push(() => {
        s.disconnect(id);
        stop();
    });
    setup(Main.layoutManager._startingUp);
}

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
        const layout = Object.create(null);
        for (const app of system.get_running()) {
            if (!app.get_app_info()?.should_show()) continue;
            const windows = app
                .get_windows()
                .filter(normal)
                .sort((a, b) => a.get_stable_sequence() - b.get_stable_sequence());
            if (windows.length)
                layout[app.get_id()] = windows.map(w =>
                    w.is_on_all_workspaces() ? -1 : (w.get_workspace()?.index() ?? -1),
                );
        }
        const saved = Object.keys(layout).sort();
        const value = new GLib.Variant('a{sai}', Object.fromEntries(saved.map(id => [id, layout[id]])));
        if (!s.get_value('saved-workspaces').equal(value)) s.set_value('saved-workspaces', value);
        if (JSON.stringify(saved) !== JSON.stringify(s.get_strv('saved-apps')))
            s.set_strv('saved-apps', saved);
    }

    const manager = global.workspace_manager;
    const normal = w => !w.skip_taskbar && w.get_window_type() === Meta.WindowType.NORMAL;
    const workspaceSignals = new Map();
    function trackWorkspaces() {
        const current = new Set();
        for (let i = 0; i < manager.n_workspaces; i++) {
            const ws = manager.get_workspace_by_index(i);
            current.add(ws);
            if (!workspaceSignals.has(ws))
                workspaceSignals.set(
                    ws,
                    ['window-added', 'window-removed'].map(name => ws.connect(name, schedule)),
                );
        }
        for (const [ws, signals] of workspaceSignals) {
            if (current.has(ws)) continue;
            for (const id of signals) ws.disconnect(id);
            workspaceSignals.delete(ws);
        }
        schedule();
    }

    // Give apps one launch each. Only place windows created by this restore,
    // and let each application decide which documents and windows to reopen.
    const pending = new Map();
    let mapId = 0;
    function endPlacement() {
        if (mapId) global.window_manager.disconnect(mapId);
        mapId = 0;
        pending.clear();
    }
    function place(_wm, actor) {
        const w = actor.meta_window;
        if (!w || !normal(w) || Main.sessionMode.isLocked || leaving) return;
        const app = Shell.WindowTracker.get_default().get_window_app(w);
        const targets = pending.get(app?.get_id());
        if (!targets?.length) return;
        const ws = targets.shift();
        if (!targets.length) pending.delete(app.get_id());
        if (ws && ws.index() >= 0 && !w.is_on_all_workspaces() && w.get_workspace() !== ws)
            w.change_workspace(ws);
    }
    function prepare(queue) {
        const layout = s.get_value('saved-workspaces').deepUnpack();
        const dynamic = new Gio.Settings({ schema_id: 'org.gnome.mutter' }).get_boolean(
            'dynamic-workspaces',
        );
        const indices = queue.flatMap(id => layout[id] ?? []).filter(i => i >= 0 && i < 36);
        if (!indices.length) return new Map();
        const last = Math.max(...indices);
        if (dynamic) {
            // GNOME otherwise collapses empty workspaces before slower apps map.
            for (let i = manager.n_workspaces; i <= last; i++)
                manager.append_new_workspace(false, global.get_current_time());
            for (let i = 0; i <= last && i < manager.n_workspaces; i++)
                Main.wm.keepWorkspaceAlive(
                    manager.get_workspace_by_index(i),
                    12000 + 750 * queue.length,
                );
        }
        mapId = global.window_manager.connect('map', place);
        later(12000 + 750 * queue.length, endPlacement);
        return new Map(
            queue.map(id => [
                id,
                (layout[id] ?? []).map(i =>
                    i >= 0 && i < manager.n_workspaces ? manager.get_workspace_by_index(i) : null,
                ),
            ]),
        );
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
                    '\nClosed apps will reopen on their previous workspaces when available.',
            }),
        );
        function decide(restore) {
            if (dialog !== box) return;
            dialog = null;
            box.close();
            const queue = restore ? apps.map(a => a.get_id()) : [];
            let targets = new Map();
            if (queue.length) {
                try {
                    targets = prepare(queue);
                } catch (error) {
                    endPlacement();
                    console.warn('Workspace restore: ' + error.message);
                }
            }
            function step() {
                if (!queue.length || Main.sessionMode.isLocked) {
                    paused = false;
                    schedule();
                    return;
                }
                const app = missing([queue.shift()])[0];
                try {
                    if (app) {
                        const spaces = targets.get(app.get_id());
                        if (spaces?.length) pending.set(app.get_id(), spaces);
                        const index = spaces?.[0]?.index() ?? -1;
                        if (index >= 0 && typeof app.activate_full === 'function')
                            app.activate_full(index, global.get_current_time());
                        else app.activate();
                    }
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
        endPlacement();
        for (const [ws, signals] of workspaceSignals) for (const id of signals) ws.disconnect(id);
        workspaceSignals.clear();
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
            s.reset('saved-workspaces');
            return;
        }
        for (const [obj, event] of [
            [system, 'app-state-changed'],
            [manager, 'workspaces-reordered'],
        ]) {
            const id = obj.connect(event, schedule);
            hooks.push(() => obj.disconnect(id));
        }
        const countId = manager.connect('notify::n-workspaces', trackWorkspaces);
        hooks.push(() => manager.disconnect(countId));
        trackWorkspaces();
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

import { sessions } from './session.js';
import { backgrounds } from './background.js';
import { appearance } from './appearance.js';
import Clipboard from './clipboard.js';
import { awake, displays } from './tiles.js';
import { scrolling } from './scroll.js';

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Layout from 'resource:///org/gnome/shell/ui/layout.js';
import { Urgency } from 'resource:///org/gnome/shell/ui/messageTray.js';

function clips(s, clean, owner) {
    let clip = null;
    function sync() {
        if (s.get_boolean('clipboard') && !clip) {
            clip = new Clipboard(owner);
            try {
                clip.enable();
            } catch (error) {
                clip.disable();
                clip = null;
                console.error('Clipboard unavailable', error);
            }
        } else if (!s.get_boolean('clipboard') && clip) {
            clip.disable();
            clip = null;
        }
    }
    clean.push(() => clip?.disable());
    listen(s, 'changed::clipboard', sync, clean);
    sync();
}
// Restore inherited methods without leaving shadow properties on Shell objects.
function wrap(obj, key, factory, cleanup) {
    const original = obj[key];
    if (typeof original !== 'function') throw Error('Missing Shell method ' + key);
    const own = Object.hasOwn(obj, key);
    const replacement = factory(original);
    obj[key] = replacement;
    cleanup.push(() => {
        if (obj[key] !== replacement) return;
        if (own) obj[key] = original;
        else delete obj[key];
    });
}

function listen(obj, signal, fn, cleanup) {
    const id = obj.connect(signal, fn);
    cleanup.push(() => obj.disconnect(id));
}

function menus(s, clean) {
    const m = Main.panel.menuManager;
    wrap(
        m,
        '_checkHoveredMenu',
        old =>
            function (sprite) {
                if (!s.get_boolean('click-only')) old.call(this, sprite);
            },
        clean,
    );
    // Shell closes the open menu on an outside press. Complete the switch
    // after the previous grab has been released.
    let pending = 0;
    let previous = m.activeMenu;
    const remember = (_menu, open) => {
        if (open) previous = _menu;
    };
    for (const menu of m._menus) {
        // Menus may be destroyed independently of this extension.
        const id = menu.connect('open-state-changed', remember);
        clean.push(() => {
            if (m._menus.includes(menu)) menu.disconnect(id);
        });
    }
    const id = m._clickGesture.connect_after('recognize', gesture => {
        if (!s.get_boolean('click-only') || pending) return;
        const event = gesture.get_point_event(0);
        if (!event || event.type() !== Clutter.EventType.BUTTON_PRESS || event.get_button() !== 1)
            return;
        const target = m._findMenuForSource(global.stage.get_event_actor(event));
        if (!target || target === previous) return;
        pending = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            pending = 0;
            if (!m.activeMenu && m._menus.includes(target) && target.sourceActor?.mapped) target.open();
            return GLib.SOURCE_REMOVE;
        });
    });
    clean.push(() => {
        m._clickGesture.disconnect(id);
        if (pending) GLib.Source.remove(pending);
    });
}

function banners(s, clean) {
    const tray = Main.messageTray;
    wrap(
        tray,
        '_onNotificationRequestBanner',
        old =>
            function (source, n) {
                if (
                    s.get_boolean('quiet') &&
                    source.constructor.name === 'WindowAttentionSource' &&
                    !source._window?.urgent &&
                    n.urgency !== Urgency.CRITICAL
                )
                    return;
                old.call(this, source, n);
            },
        clean,
    );
    wrap(
        tray,
        '_showNotificationCompleted',
        old =>
            function () {
                if (!s.get_boolean('timed') || this._notification.urgency === Urgency.CRITICAL)
                    return old.call(this);
                this._userActiveWhileNotificationShown = true;
                this._updateNotificationTimeout(1000 * s.get_int('seconds'));
            },
        clean,
    );
    wrap(
        tray,
        '_onIdleMonitorBecameActive',
        old =>
            function () {
                if (this._userActiveWhileNotificationShown && s.get_boolean('timed')) return;
                old.call(this);
            },
        clean,
    );
}

function edges(s, clean) {
    const lm = Main.layoutManager;
    let barriers = [];
    function clear() {
        for (const [pressure, barrier] of barriers) {
            pressure.removeBarrier(barrier);
            barrier.destroy();
            pressure.destroy();
        }
        barriers = [];
    }
    function rebuild() {
        clear();
        if (!s.get_boolean('edge')) return;
        for (const monitor of lm.monitors) {
            const y = monitor.y + monitor.height;
            let spans = [[monitor.x, monitor.x + monitor.width]];
            // Never obstruct travel into a screen below this one.
            for (const other of lm.monitors.filter(o => o.y === y))
                spans = spans
                    .flatMap(([a, b]) => [
                        [a, Math.min(b, other.x)],
                        [Math.max(a, other.x + other.width), b],
                    ])
                    .filter(([a, b]) => b > a);
            for (const [x1, x2] of spans) {
                const barrier = new Meta.Barrier({
                    backend: global.backend,
                    x1,
                    x2,
                    y1: y,
                    y2: y,
                    directions: Meta.BarrierDirection.NEGATIVE_Y,
                });
                const pressure = new Layout.PressureBarrier(
                    s.get_int('pressure'),
                    1000,
                    Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW,
                );
                barriers.push([pressure, barrier]);
                pressure.addBarrier(barrier);
                pressure.connect('trigger', () => {
                    const mask = Clutter.ModifierType;
                    if (
                        global.get_pointer()[2] &
                        (mask.BUTTON1_MASK |
                            mask.BUTTON2_MASK |
                            mask.BUTTON3_MASK |
                            mask.BUTTON4_MASK |
                            mask.BUTTON5_MASK)
                    )
                        return;
                    if (monitor.inFullscreen && !Main.overview.visible) return;
                    if (Main.overview.shouldToggleByCornerOrButton()) Main.overview.toggle();
                });
            }
        }
    }
    clean.push(clear);
    listen(lm, 'monitors-changed', rebuild, clean);
    for (const key of ['edge', 'pressure']) listen(s, 'changed::' + key, rebuild, clean);
    rebuild();
}

function audio(s, clean) {
    const qs = Main.panel.statusArea.quickSettings;
    // Shell loads the Quick Settings volume indicators asynchronously.
    if (!qs._volumeOutput?._output || !qs._volumeInput?._input) {
        let attempts = 0;
        let wait = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 200, () => {
            if (qs._volumeOutput?._output && qs._volumeInput?._input) {
                wait = 0;
                audio(s, clean);
                return GLib.SOURCE_REMOVE;
            }
            if (++attempts < 100) return GLib.SOURCE_CONTINUE;
            wait = 0;
            console.warn('Shell Refinements: volume indicators unavailable');
            return GLib.SOURCE_REMOVE;
        });
        clean.push(() => {
            if (wait) GLib.Source.remove(wait);
        });
        return;
    }
    for (const [key, slider] of [
        ['outputs', qs._volumeOutput._output],
        ['inputs', qs._volumeInput._input],
    ]) {
        const hidden = new WeakSet();
        function sync() {
            const names = [];
            const blocked = s.get_strv('hidden-' + key);
            for (const [id, item] of slider._deviceItems) {
                const device = slider._lookupDevice(id);
                if (!device) continue;
                const name = device.origin
                    ? device.description + ' – ' + device.origin
                    : device.description;
                if (!name) continue;
                names.push(name);
                if (s.get_boolean('audio') && blocked.includes(name)) {
                    if (item.visible) {
                        item.hide();
                        hidden.add(item);
                    }
                } else if (hidden.delete(item)) item.show();
            }
            if (JSON.stringify(names) !== JSON.stringify(s.get_strv(key))) s.set_strv(key, names);
        }
        clean.push(() => {
            for (const item of slider._deviceItems.values()) if (hidden.has(item)) item.show();
        });
        for (const method of ['_addDevice', '_removeDevice'])
            wrap(
                slider,
                method,
                old =>
                    function (id) {
                        if (method === '_removeDevice') hidden.delete(this._deviceItems.get(id));
                        old.call(this, id);
                        sync();
                    },
                clean,
            );
        for (const option of ['audio', 'hidden-' + key]) listen(s, 'changed::' + option, sync, clean);
        sync();
    }
}

export default class ShellRefinements extends Extension {
    enable() {
        this._clean = [];
        const settings = this.getSettings();
        for (const feature of [
            menus,
            banners,
            edges,
            audio,
            appearance,
            awake,
            displays,
            clips,
            scrolling,
            sessions,
            backgrounds,
        ]) {
            const hooks = [];
            try {
                feature(settings, hooks, this);
                this._clean.push(() => this._restore(hooks));
            } catch (err) {
                console.error('Shell Refinements: ' + feature.name, err);
                this._restore(hooks);
            }
        }
    }
    _restore(hooks) {
        for (const undo of hooks.reverse()) {
            try {
                undo();
            } catch (err) {
                console.error(err);
            }
        }
    }
    disable() {
        this._restore(this._clean);
        this._clean = [];
    }
}

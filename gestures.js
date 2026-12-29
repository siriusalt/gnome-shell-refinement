import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import Shell from 'gi://Shell';
import { AppSwitcherPopup } from 'resource:///org/gnome/shell/ui/altTab.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const FINGERS = 3;
// The travel GNOME uses to tell horizontal and vertical swipes apart. Matching
// it keeps this and the overview gesture from claiming the same swipe.
const THRESHOLD = 16;
const Phase = Clutter.TouchpadGesturePhase;

// GNOME's own app switcher, held open by fingers instead of the Alt key.
const SwipeSwitcher = GObject.registerClass(
class ShellRefinementsSwipeSwitcher extends AppSwitcherPopup {
    // Without a modifier key, Shell selects the app after 1.5 seconds.
    // Resting fingers send no events, so wait for them to lift instead.
    _resetNoModsTimeout() {}

    fadeAndDestroy() {
        this.closing = true;
        super.fadeAndDestroy();
    }

    // Shell waits briefly before showing the switcher, so a flick never flashes it.
    get shown() {
        return this.opacity > 0;
    }

    // Stops at both ends, so an overshoot never wraps to the other side.
    move(steps) {
        const last = this._items.length - 1;
        const next = Math.max(0, Math.min(last, this._selectedIndex + steps));
        if (next === this._selectedIndex) return;
        this._disableHover();
        this._select(next);
    }

    accept(time) {
        if (this._items.length) this._finish(time);
        else this.fadeAndDestroy();
    }
});

function appSwipe(s, clean) {
    // Shell's workspace swipe accepts three or more fingers. Masking its allowed
    // modes leaves "enabled" to Shell, which toggles it during animations.
    const native = Main.wm._workspaceAnimation?._swipeTracker?._touchpadGesture;
    if (typeof native?._allowedModes !== 'number') throw Error('Missing workspace swipe gesture');
    const modes = native._allowedModes;

    let tracking = false,
        popup = null,
        x = 0,
        y = 0;

    function close() {
        const old = popup;
        popup = null;
        old?.destroy();
    }

    function open(direction) {
        const next = new SwipeSwitcher();
        next.connect('destroy', () => {
            if (popup !== next) return;
            // A system dialog closed it. Do not reopen it during this swipe.
            popup = null;
            tracking = false;
        });
        // The switcher grabs input, so the rest of the swipe arrives there.
        next.connect('captured-event::touchpad', handle);
        popup = next;
        if (!next.show(direction < 0, 'switch-applications', 0)) close();
    }

    function handle(_actor, event) {
        if (event.type() !== Clutter.EventType.TOUCHPAD_SWIPE) return Clutter.EVENT_PROPAGATE;
        const phase = event.get_gesture_phase();

        if (phase === Phase.BEGIN) {
            close();
            x = y = 0;
            const ours = event.get_touchpad_gesture_finger_count() === FINGERS;
            native._allowedModes = ours ? 0 : modes;
            tracking = ours && Main.actionMode === Shell.ActionMode.NORMAL;
            return Clutter.EVENT_PROPAGATE;
        }
        if (phase !== Phase.UPDATE) native._allowedModes = modes;
        // Escape or a click closed the switcher. Ignore the rest of this swipe.
        if (popup?.closing) {
            popup = null;
            tracking = false;
        }
        if (!tracking) return Clutter.EVENT_PROPAGATE;

        if (phase === Phase.UPDATE) {
            const [dx, dy] = event.get_gesture_motion_delta_unaccelerated();
            x += dx;
            y += dy;
            if (!popup) {
                if (Math.hypot(x, y) < THRESHOLD) return Clutter.EVENT_PROPAGATE;
                if (Math.abs(x) <= Math.abs(y)) {
                    tracking = false;
                    return Clutter.EVENT_PROPAGATE;
                }
                open(Math.sign(x) * mirror());
                x = 0;
                tracking = !!popup;
                return Clutter.EVENT_STOP;
            }
            // A quick flick always lands on the previous app, however far it goes.
            if (!popup.shown) x = 0;
            const distance = s.get_int('swipe-distance');
            const steps = Math.trunc(x / distance);
            if (steps) {
                x -= steps * distance;
                popup.move(steps * mirror());
            }
            return Clutter.EVENT_STOP;
        }

        tracking = false;
        if (!popup) return Clutter.EVENT_PROPAGATE;
        // A cancel before the switcher appears means another finger landed. A later
        // one is usually fingers lifting unevenly, so treat it as letting go.
        if (phase === Phase.END || popup.shown) popup.accept(event.get_time());
        else popup.fadeAndDestroy();
        popup = null;
        return Clutter.EVENT_STOP;
    }

    const id = global.stage.connect('captured-event::touchpad', handle);
    clean.push(() => {
        global.stage.disconnect(id);
        native._allowedModes = modes;
        tracking = false;
        close();
    });
}

// App icons run right to left in right-to-left languages.
function mirror() {
    return Clutter.get_default_text_direction() === Clutter.TextDirection.RTL ? -1 : 1;
}

export function gestures(s, clean) {
    const hooks = [];
    const stop = () => {
        for (const undo of hooks.splice(0).reverse()) undo();
    };
    const sync = () => {
        const on = s.get_boolean('swipe-apps');
        if (on && !hooks.length) appSwipe(s, hooks);
        else if (!on) stop();
    };
    clean.push(stop);
    const id = s.connect('changed::swipe-apps', sync);
    clean.push(() => s.disconnect(id));
    sync();
}

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const [BEGIN, UPDATE, END, CANCEL] = [0, 1, 2, 3];

export async function gestures(s, part, {check, say, sleep, lock, unlock, uuid}) {
    const fifo = Gio.File.new_for_path(GLib.getenv('SR_SWIPES'));
    const pipe = fifo.append_to(0, null);
    const send = (...swipe) => pipe.write_all(swipe.join(' ') + '\n', null);
    const seat = global.stage.context.get_backend().get_default_seat();
    const keyboard = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);

    // Move in small steps, as a touchpad does.
    async function move(fingers, dx, dy = 0, ms = 8) {
        const n = Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / 10);
        for (let i = 0; i < n; i++) {
            send(UPDATE, fingers, dx / n, dy / n);
            await sleep(ms);
        }
        // Clutter delivers motion once per frame.
        if (ms > 2) await sleep(60);
    }
    async function flick(fingers, dx, dy = 0, last = END) {
        send(BEGIN, fingers, 0, 0);
        await move(fingers, dx, dy, 2);
        send(last, fingers, 0, 0);
        await sleep(700);
    }
    const popup = () => Main.uiGroup.get_children().find(a => a.constructor.name === 'ShellRefinementsSwipeSwitcher');
    const focus = () => global.display.focus_window?.get_wm_class()?.split('.').pop() ?? 'none';
    const workspace = () => global.workspace_manager.get_active_workspace_index();
    const tracker = Main.wm._workspaceAnimation._swipeTracker._touchpadGesture;
    const modes = tracker._allowedModes;

    const seen = [];
    const probe = global.stage.connect('captured-event::touchpad', (_a, e) => {
        seen.push([e.get_gesture_phase(), e.get_touchpad_gesture_finger_count(),
            ...e.get_gesture_motion_delta_unaccelerated()]);
        return Clutter.EVENT_PROPAGATE;
    });
    send(BEGIN, 2, 0, 0);
    send(UPDATE, 2, 5, -3);
    send(END, 2, 0, 0);
    await sleep(200);
    check('test swipes reach Shell', seen, [[0, 2, 0, 0], [1, 2, 5, -3], [2, 2, 0, 0]]);
    global.stage.disconnect(probe);

    const processes = [];
    for (const name of ['One', 'Two', 'Three', 'Four']) {
        const id = 'org.example.' + name;
        processes.push(Gio.Subprocess.new(['gjs', '-m', GLib.getenv('SR_TESTS') + '/window.js', id, '/dev/null'], 0));
        for (let i = 0; i < 120 && focus() !== name; i++) await sleep(100);
        await sleep(300);
    }
    check('four apps open', focus(), 'Four');

    check('app swipe starts disabled', s.get_boolean('swipe-apps'), false);
    await flick(3, -300);
    check('off: three fingers switch workspaces', [workspace(), !!popup()], [1, false]);
    await flick(3, 300);
    check('off: and back', workspace(), 0);
    await sleep(300);
    const order = () => global.display.get_tab_list(0, null).map(w => w.get_wm_class().split('.').pop());
    say('INFO recent order ' + order());
    s.set_boolean('swipe-apps', true);

    await (part === 'gestures' ? switching : limits)();
    for (const p of processes) p.force_exit();
    await sleep(800);
    await flick(3, 300);
    check('no open apps is harmless', [!!popup(), Main.modalCount], [false, 0]);
    pipe.close(null);

    async function switching() {
        let want = order()[1];
        await flick(3, 300);
        check('flick goes to the previous app', [focus(), workspace(), !!popup()], [want, 0, false]);
        want = order()[1];
        await flick(3, 300);
        check('second flick returns', focus(), want);
        want = order().at(-1);
        await flick(3, -300);
        check('left flick goes to the last app, like Shift+Alt+Tab', focus(), want);

        // Drag, hold and lift
        let list = order();
        const before = focus();
        send(BEGIN, 3, 0, 0);
        await move(3, 30);
        await sleep(350);
        check('switcher appears', [popup()?.shown, popup()?._selectedIndex], [true, 1]);
        await move(3, 80);
        check('one step along', popup()?._selectedIndex, 2);
        await sleep(2200);
        check('resting fingers keep it open', [popup()?.shown, focus()], [true, before]);
        if (GLib.getenv('SR_SWIPE_SHOT')) {
            const { default: Shell } = await import('gi://Shell');
            const stream = Gio.File.new_for_path(GLib.getenv('SR_SWIPE_SHOT')).replace(null, false, 0, null);
            await new Promise(r => new Shell.Screenshot().screenshot(false, stream, r));
            stream.close(null);
    }
    await move(3, 900);
    check('stops at the last app', popup()?._selectedIndex, 3);
    await move(3, -80);
    check('sliding back steps back', popup()?._selectedIndex, 2);
    send(END, 3, 0, 0);
    await sleep(600);
    check('lifting switches to the selection', [focus(), !!popup(), Main.modalCount], [list[2], false, 0]);

    s.set_int('swipe-distance', 200);
    send(BEGIN, 3, 0, 0);
    await move(3, 30);
    await sleep(350);
    await move(3, 150);
    check('longer distance setting applies', popup()?._selectedIndex, 1);
    const held = focus();
    await move(3, -360);
    check('sliding to the start selects the current app', popup()?._selectedIndex, 0);
    send(END, 3, 0, 0);
    await sleep(500);
    check('and lifting there stays put', focus(), held);
    s.reset('swipe-distance');

    // Changes of mind
    await flick(3, 40, 0, CANCEL);
    check('cancel before it shows does nothing', [focus(), !!popup(), Main.modalCount], [held, false, 0]);
    list = order();
    send(BEGIN, 3, 0, 0);
    await move(3, 30);
    await sleep(350);
    send(CANCEL, 3, 0, 0);
    await sleep(500);
    check('uneven lift still switches', focus(), list[1]);
    }

    async function limits() {
        let want;
        const stay = focus();
        send(BEGIN, 3, 0, 0);
        await move(3, 30);
        await sleep(350);
        for (const state of [Clutter.KeyState.PRESSED, Clutter.KeyState.RELEASED])
            keyboard.notify_keyval(GLib.get_monotonic_time(), Clutter.KEY_Escape, state);
        await sleep(30);
        await move(3, 200);
        await sleep(200);
        check('Escape closes it for the rest of the swipe', !!popup(), false);
        send(END, 3, 0, 0);
        await sleep(400);
        check('Escape keeps the current app', [focus(), Main.modalCount], [stay, 0]);

        // Four fingers, vertical swipes and the overview stay with GNOME
        await flick(4, -300);
        check('four fingers switch workspaces', [workspace(), !!popup()], [1, false]);
        await flick(4, 300);
        check('and back', workspace(), 0);
        send(BEGIN, 3, 0, 0);
        await move(3, 6, -300);
        check('vertical swipe opens no switcher', !!popup(), false);
        send(END, 3, 0, 0);
        await sleep(900);
        check('three fingers up opens the overview', Main.overview.visible, true);
        send(BEGIN, 3, 0, 0);
        await move(3, 60);
        await sleep(250);
        check('no switcher in the overview', !!popup(), false);
        send(END, 3, 0, 0);
        await sleep(500);
        Main.overview.hide();
        while (Main.overview.visible) await sleep(100);
        await sleep(300);
        check('workspace gesture free after each swipe', tracker._allowedModes, modes);

        // Teardown in the middle of a swipe
        const middle = async () => {
            send(BEGIN, 3, 0, 0);
            await move(3, 30);
            await sleep(350);
            return !!popup();
        };
        const clear = () => [!!popup(), Main.modalCount, tracker._allowedModes === modes];
        check('open before turning off', await middle(), true);
        s.set_boolean('swipe-apps', false);
        await sleep(100);
        check('turning it off cleans up', clear(), [false, 0, true]);
        send(END, 3, 0, 0);
        await sleep(200);
        s.set_boolean('swipe-apps', true);
        check('open before locking', await middle(), true);
        await lock();
        check('locking cleans up', [!!popup(), tracker._allowedModes === modes], [false, true]);
        send(END, 3, 0, 0);
        await unlock();
        want = order()[1];
        await flick(3, 300);
        check('works after unlocking', focus(), want);
        check('open before disabling', await middle(), true);
        Main.extensionManager.disableExtension(uuid);
        await sleep(500);
        check('disabling cleans up', clear(), [false, 0, true]);
        send(END, 3, 0, 0);
        await sleep(200);
        await flick(3, -300);
        check('disabled: GNOME default is back', workspace(), 1);
        await flick(3, 300);
        Main.extensionManager.enableExtension(uuid);
        await sleep(900);
        want = order()[1];
        await flick(3, 300);
        check('works after enabling again', focus(), want);
    }
}

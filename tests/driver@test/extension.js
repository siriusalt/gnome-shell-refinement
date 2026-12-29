import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const UUID = 'shell-refinements@shell-refinements';
const env = GLib.getenv;
const data = GLib.get_user_data_dir() + '/' + UUID;
const cache = GLib.get_user_cache_dir() + '/' + UUID;
const sleep = ms => new Promise(r => GLib.timeout_add_once(0, ms, r));
const say = m => console.log(m);
const check = (name, got, want) => {
    const ok = JSON.stringify(got) === JSON.stringify(want);
    say(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};
const read = p => {
    try {
        return new TextDecoder().decode(GLib.file_get_contents(p)[1]);
    } catch {
        return null;
    }
};
const write = (p, t) => GLib.file_set_contents(p, t);
const names = p => {
    try {
        return JSON.parse(read(p)).map(e => e.text ?? 'image');
    } catch {
        return null;
    }
};
const text = (i, t, pinned = false) => ({ id: `1-${i}`, type: 'text', text: t, pinned, timestamp: 1e12 + i });
const status = Main.panel.statusArea;
const lock = async () => {
    Main.sessionMode.pushMode('unlock-dialog');
    await sleep(700);
};
const unlock = async () => {
    Main.sessionMode.popMode('unlock-dialog');
    await sleep(900);
};

async function click(actor, pointer) {
    const [x, y] = actor.get_transformed_position();
    const [w, h] = actor.get_transformed_size();
    const now = () => GLib.get_monotonic_time();
    pointer.notify_absolute_motion(now(), x + w / 2, y + h / 2);
    await sleep(180);
    pointer.notify_button(now(), 1, Clutter.ButtonState.PRESSED);
    await sleep(50);
    pointer.notify_button(now(), 1, Clutter.ButtonState.RELEASED);
    await sleep(700);
}

// Records what the extension asks GNOME's session manager to block.
const held = new Map();
function fakeSessionManager() {
    const xml = `<node><interface name="org.gnome.SessionManager">
      <method name="Inhibit"><arg type="s" direction="in"/><arg type="u" direction="in"/><arg type="s" direction="in"/><arg type="u" direction="in"/><arg type="u" direction="out"/></method>
      <method name="Uninhibit"><arg type="u" direction="in"/></method></interface></node>`;
    let next = 1;
    const object = Gio.DBusExportedObject.wrapJSObject(xml, {
        Inhibit(_app, _xid, _reason, flags) {
            held.set(next, flags);
            return next++;
        },
        Uninhibit(id) {
            held.delete(id);
        },
    });
    object.export(Gio.DBus.session, '/org/gnome/SessionManager');
    const owner = Gio.DBus.session.own_name('org.gnome.SessionManager', 0, null, null);
    // Keep the D-Bus object alive through the second enable/disable cycle.
    return () => {
        object.unexport();
        Gio.bus_unown_name(owner);
    };
}
const flags = () => [...held.values()];

async function appOrder(s) {
    const view = Main.overview._overview.controls.appDisplay;
    const folders = new Gio.Settings({schema_id: 'org.gnome.desktop.app-folders'});
    const folder = new Gio.Settings({
        schema_id: 'org.gnome.desktop.app-folders.folder',
        path: folders.path + 'folders/testing/',
    });
    const members = ['sr-12.desktop', 'sr-11.desktop'];
    folder.set_string('name', 'B Folder');
    folder.set_strv('apps', members);
    folders.set_strv('folder-children', ['testing']);
    global.settings.set_strv('favorite-apps', ['sr-13.desktop']);
    const saved = new GLib.Variant('aa{sv}', [Object.fromEntries(
        ['sr-54.desktop', 'sr-2.desktop', 'testing'].map((id, i) =>
            [id, new GLib.Variant('a{sv}', {position: GLib.Variant.new_int32(i)})])
    )]);
    global.settings.set_value('app-picker-layout', saved);
    const icons = () => Array.from({length: view._grid.nPages}, (_, i) =>
        view._grid.getItemsAtPage(i)).flat().filter(a => a.visible);
    const ids = () => icons().map(i => i.id);
    const sorted = () => {
        const names = icons().map(i => i.name);
        const c = new Intl.Collator(undefined, {numeric: true, sensitivity: 'base'});
        return names.every((name, i) => i === 0 || c.compare(names[i - 1], name) <= 0);
    };
    Main.overview.showApps();
    await sleep(1100);
    check('multiple pages sorted A–Z', view._grid.nPages > 1 && sorted(), true);
    check('folder contents unchanged', icons().find(a => a.id === 'testing')?.getAppIds(), members);
    check('favorites and folder members stay out of the grid',
        ids().filter(id => id.startsWith('sr-')).length, 52);
    let moves = 0;
    const original = view._grid.moveItem;
    view._grid.moveItem = function (...args) {
        moves++;
        return original.apply(this, args);
    };
    try {
        view._redisplay();
        check('unchanged grid needs no icon moves', moves, 0);
    } finally {
        delete view._grid.moveItem;
    }
    const path = GLib.get_user_data_dir() + '/applications/sr-added.desktop';
    write(path, '[Desktop Entry]\nType=Application\nName=Aardvark\nExec=/bin/true\n');
    for (let i = 0; i < 100 && !ids().includes('sr-added.desktop'); i++) await sleep(100);
    check('new install goes into alphabetical position', ids().includes('sr-added.desktop') && sorted(), true);
    folder.set_string('name', 'Zulu');
    await sleep(600);
    check('renamed folder sorted', sorted(), true);
    view._savePages();
    check('manual layout preserved', global.settings.get_value('app-picker-layout').equal(saved), true);
    s.set_boolean('alphabetical-apps', false);
    await sleep(700);
    check('switch off restores manual order', ids().slice(0, 3), ['sr-54.desktop', 'sr-2.desktop', 'testing']);
    s.set_boolean('alphabetical-apps', true);
    await sleep(600);
    check('switch on restores A–Z', sorted(), true);
    check('page order agrees with keyboard navigation', view.getAllItems().map(a => a.id).join() === ids().join(), true);
    check('favorites still unchanged', global.settings.get_strv('favorite-apps'), ['sr-13.desktop']);
    Main.overview.hide();
    await sleep(700);
    if (Main.overview.visible) Main.overview.hide();
    await sleep(600);
}

async function desktop(s) {
    const seat = global.stage.context.get_backend().get_default_seat();
    const pointer = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
    pointer.notify_absolute_motion(GLib.get_monotonic_time(), 800, 450);
    await sleep(450);
    if (Main.overview.visible) Main.overview.hide();
    while (Main.overview.visible) await sleep(100);
    const {runHelper} = await import('../' + UUID + '/subprocess.js');
    const cancel = new Gio.Cancellable();
    const started = GLib.get_monotonic_time();
    const pending = runHelper(['sleep', '3'], cancel);
    cancel.cancel();
    check('helper stops promptly on cancellation',
        await pending.then(() => false, () => GLib.get_monotonic_time() - started < 2000000), true);
    const manager = Main.panel.menuManager;
    const open = () => Object.keys(status).find(k => status[k]?.menu && status[k].menu === manager.activeMenu) ?? 'none';
    check('clipboard starts disabled', s.get_boolean('clipboard'), false);
    check('no default clipboard shortcut', s.get_strv('toggle-shortcut'), []);
    s.set_strv('toggle-shortcut', ['<Super><Shift>F12']);
    const shortcut = () => !!JSON.parse(s.get_string('shortcut-status') || 'null')?.active.length;
    s.set_boolean('clipboard', true);
    await sleep(600);
    check('configured shortcut registered', shortcut(), true);
    s.set_strv('toggle-shortcut', ['<Alt>Tab']);
    await sleep(200);
    check('reserved shortcut reported unavailable', shortcut(), false);
    s.set_strv('toggle-shortcut', ['<Super>period']);
    await sleep(250);
    check('suggested shortcut registered', shortcut(), true);
    const keys = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
    async function pressShortcut() {
        for (const key of [Clutter.KEY_Super_L, Clutter.KEY_period])
            keys.notify_keyval(GLib.get_monotonic_time(), key, Clutter.KeyState.PRESSED);
        for (const key of [Clutter.KEY_period, Clutter.KEY_Super_L])
            keys.notify_keyval(GLib.get_monotonic_time(), key, Clutter.KeyState.RELEASED);
        await sleep(450);
    }
    await pressShortcut();
    check('Super + period opens clipboard', open(), UUID);
    await pressShortcut();
    check('Super + period closes clipboard', open(), 'none');
    s.reset('toggle-shortcut');
    await sleep(200);
    check('clearing releases shortcut', shortcut(), false);
    s.set_strv('toggle-shortcut', ['<Super><Shift>F12']);
    await sleep(250);
    const clip = status[UUID];
    for (const [name, actor, want] of [
        ['open Quick Settings', status.quickSettings, 'quickSettings'],
        ['switch to calendar in one click', status.dateMenu, 'dateMenu'],
        ['switch to clipboard in one click', clip, UUID],
        ['same icon closes the menu', clip, 'none'],
        ['reopen clipboard', clip, UUID],
        ['switch back to Quick Settings', status.quickSettings, 'quickSettings'],
        ['same icon closes Quick Settings', status.quickSettings, 'none'],
    ]) {
        await click(actor, pointer);
        check(name, open(), want);
    }

    // Settings window, run by the same service GNOME uses
    const service = Gio.Subprocess.new(['gjs', '-m', '/usr/share/gnome-shell/org.gnome.Shell.Extensions'], 0);
    await sleep(1500);
    s.set_string('prefs-page', 'About');
    Main.extensionManager.lookup(UUID).stateObj.openPreferences();
    for (let i = 0; i < 80 && !global.display.focus_window; i++) await sleep(100);
    await sleep(800);
    check('settings window opens', global.display.focus_window?.title, 'Shell Refinements');
    check('About page request handled', s.get_string('prefs-page'), '');
    if (env('SR_SHOT')) {
        const { default: Shell } = await import('gi://Shell');
        const stream = Gio.File.new_for_path(env('SR_SHOT')).replace(null, false, 0, null);
        await new Promise(r => new Shell.Screenshot().screenshot(false, stream, r));
        stream.close(null);
    }
    service.force_exit();
    await sleep(300);

    const stopSessionManager = fakeSessionManager();
    await sleep(300);
    const grid = status.quickSettings.menu._grid.get_children();
    const tile = grid.find(a => a.title === 'Keep Awake');
    check('nothing blocked at first', flags(), []);
    tile.emit('clicked', 0);
    await sleep(300);
    check('timer blocks sleep only', flags(), [4]);
    s.set_boolean('awake-screen', true);
    await sleep(300);
    check('option also blocks the lock timer', flags(), [12]);
    s.set_boolean('awake-screen', false);
    await sleep(300);
    check('option off returns to sleep only', flags(), [4]);
    const modalCount = Main.modalCount;
    const custom = tile.menu._getMenuItems().find(item => item.label?.text === 'Custom duration…');
    custom.activate(null);
    await sleep(400);
    check('custom duration takes keyboard focus', Main.modalCount, modalCount + 1);
    await lock();
    check('duration dialog releases keyboard on lock', Main.modalCount, modalCount);
    check('extension stays active when locked', Main.extensionManager.lookup(UUID).state, 1);
    check('Keep Awake survives the lock screen', flags(), [4]);
    check('tile hidden on the lock screen', tile.visible, false);
    check('clipboard off on the lock screen', status[UUID] ?? null, null);
    check('clipboard shortcut removed on lock', shortcut(), false);
    check('clipboard watcher released on lock', clip._extension.watcher, null);
    await unlock();
    check('shortcut restored on unlock', shortcut(), true);
    check('Keep Awake still on after unlock', flags(), [4]);
    check('tile back after unlock', tile.visible, true);
    check('clipboard back after unlock', !!status[UUID], true);
    tile.emit('clicked', 0);
    await sleep(300);
    check('turning it off releases sleep', flags(), []);

    await appOrder(s);
    const wsf = () => read(env('SR_WSF'))?.trim();
    write(env('SR_WSF'), '0.05 1\n'); // Left behind by a crash
    s.set_string('scroll-original', '[2,2]');
    s.set_string('scroll-rules', '{"*":[0.5,1]}');
    s.set_boolean('scroll', true);
    await sleep(900);
    check('scroll rule applied', wsf(), '0.5 1');
    s.set_boolean('scroll', false);
    await sleep(900);
    check('original speed restored after a crash', wsf(), '2 2');
    check('saved original cleared', s.get_string('scroll-original'), '');
    s.set_boolean('scroll', true);
    await sleep(900);
    await lock();
    check('original speed on the lock screen', wsf(), '2 2');
    await unlock();
    check('scroll rule back after unlock', wsf(), '0.5 1');
    const view = Main.overview._overview.controls.appDisplay;
    Main.extensionManager.disableExtension(UUID);
    await sleep(900);
    check('original speed after disabling', wsf(), '2 2');
    check('app grid methods restored', ['_loadApps', '_getItemPosition', '_savePages', '_moveItem']
        .some(key => Object.hasOwn(view, key)), false);
    check('shortcut removed on disable', shortcut(), false);
    check('nothing left in the panel', status[UUID] ?? null, null);
    Main.extensionManager.enableExtension(UUID);
    await sleep(900);
    const nextTile = status.quickSettings.menu._grid.get_children().find(a => a.title === 'Keep Awake');
    nextTile.emit('clicked', 0);
    await sleep(300);
    await lock();
    check('inhibitor active before disabling while locked', flags(), [4]);
    Main.extensionManager.disableExtension(UUID);
    await sleep(700);
    check('full disable while locked releases inhibitor', flags(), []);
    await unlock();
    check('unlock after disabling leaves shortcut off', shortcut(), false);
    stopSessionManager();
}

async function previews(s) {
    s.set_boolean('clipboard', true);
    await sleep(750);
    const menu = status[UUID];
    const rows = menu._rowsOf('image');
    const loaded = () => rows.filter(row => row._preview.child?.content);
    check('no thumbnails decoded in background', loaded().length, 0);
    menu.menu.open();
    await sleep(350);
    menu._setActiveTab('images');
    await sleep(800);
    const stamp = new Date(rows[0].entry.timestamp);
    const pad = n => String(n).padStart(2, '0');
    const caption = stamp.getDate() + 'th Nov, ' +
        [stamp.getHours(), stamp.getMinutes(), stamp.getSeconds()].map(pad).join(':');
    check('existing date and time naming', rows[0].label_actor.text, caption);
    check('legacy image dimensions detected', rows[2].entry.width, 1200);
    check('image rows leave space around each preview', rows[0].height >= 100, true);
    check('only nearby previews loaded', loaded().length >= 3 && loaded().length <= 6, true);
    for (const row of rows.slice(0, 3)) {
        const actor = row._preview.child;
        const { width, height } = row.entry;
        const [, w, h] = actor.content.get_preferred_size();
        check('display keeps aspect ratio', Math.abs(actor.width / actor.height - width / height) < 0.04, true);
        check('texture preserves ' + width + ' × ' + height, Math.abs(w / h - width / height) < 0.04, true);
        check('preview fits the entire image', actor.content_gravity, Clutter.ContentGravity.RESIZE_ASPECT);
        check('resolution shown separately', row._resolution.text, width + ' × ' + height);
    }
    if (env('SR_PREVIEW')) {
        const {default: Shell} = await import('gi://Shell');
        const stream = Gio.File.new_for_path(env('SR_PREVIEW')).replace(null, false, 0, null);
        await new Promise(r => new Shell.Screenshot().screenshot(false, stream, r));
        stream.close(null);
    }
    const scroll = menu._scrollView.vadjustment;
    scroll.value = scroll.upper;
    await sleep(700);
    check('last preview loads after scroll', !!rows.at(-1)._preview.child?.content, true);
    check('first preview released after scroll', !!rows[0]._preview.child, false);
    menu._searchEntry.grab_key_focus();
    await sleep(100);
    menu._searchEntry.set_text('720x1280');
    await sleep(400);
    check('filtered previews loaded', loaded().map(r => r.entry.width), [720, 720, 720]);
    menu.menu.close();
    await sleep(300);
    s.set_boolean('clipboard', false);
    await sleep(300);
    check('image menu safely removed', !!status[UUID], false);
}

async function clipboard(s) {
    // Apps see a keyboard only once one exists, and may only copy after input.
    const seat = global.stage.context.get_backend().get_default_seat();
    const keyboard = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
    const board = St.Clipboard.get_default();
    const copy = async t => {
        board.set_text(St.ClipboardType.CLIPBOARD, t);
        await sleep(350);
    };
    const on = async () => {
        s.set_boolean('clipboard', true);
        await sleep(700);
    };
    const off = async () => {
        s.set_boolean('clipboard', false);
        await sleep(300);
    };
    const index = data + '/history.json';
    const backup = data + '/history.backup.json';

    // Move out of the cache directory
    GLib.mkdir_with_parents(cache + '/images', 0o700);
    const pixel = GLib.base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==');
    write(cache + '/images/1-9.png', pixel);
    const old = JSON.stringify([
        text(1, 'old'),
        text(2, 'old pinned', true),
        { id: '1-9', type: 'image', imagePath: cache + '/images/1-9.png', mimeType: 'image/png', pinned: true, timestamp: 1e12 + 9 },
    ]);
    write(cache + '/history.json', old);
    await on();
    check('old history imported', names(index), ['old', 'old pinned', 'image']);
    check('image copied and path updated', [JSON.parse(read(index))[2].imagePath, GLib.file_test(data + '/images/1-9.png', GLib.FileTest.EXISTS)], [data + '/images/1-9.png', true]);
    check('old files untouched', [read(cache + '/history.json') === old, GLib.file_test(cache + '/images/1-9.png', GLib.FileTest.EXISTS)], [true, true]);
    check('first import immediately backed up', read(index) === read(backup), true);
    const store = status[UUID]._store;
    const dir = GLib.get_home_dir() + '/Pictures/Screenshots';
    GLib.mkdir_with_parents(dir, 0o700);
    const at = Date.now();
    const stamp = GLib.DateTime.new_from_unix_local(Math.floor(at / 1000))
        .format('%Y-%m-%d %H-%M-%S');
    const screenshot = dir + '/Screenshot From ' + stamp + '.png';
    write(screenshot, pixel);
    const imageBytes = new GLib.Bytes(pixel);
    const probe = data + '/images/clone-test.png';
    // Even tmpfs runs check fallback. A Btrfs run also exercises the actual clone.
    let required = true;
    try {
        const cp = Gio.Subprocess.new(['cp', '--reflink=always', screenshot, probe],
            Gio.SubprocessFlags.STDERR_SILENCE);
        required = cp.wait_check(null);
    } catch {
        required = false;
    }
    GLib.unlink(probe);
    const cloned = await store._cloneScreenshot(probe, imageBytes, at);
    check('matching screenshot gets a reflink where supported', cloned, required);
    if (cloned) {
        const mode = Gio.File.new_for_path(probe).query_info('unix::mode', 0, null)
            .get_attribute_uint32('unix::mode') & 0o777;
        check('reflink remains private', mode, 0o600);
        write(screenshot, new Uint8Array(pixel.length));
        check('reflink bytes survive edits to screenshot', new GLib.Bytes(GLib.file_get_contents(probe)[1])
            .equal(imageBytes), true);
        GLib.unlink(probe);
    } else write(screenshot, new Uint8Array(pixel.length));
    const fallback = await new Promise(resolve =>
        store.saveImageAsync('2-0', imageBytes, 'image/png', at, resolve));
    check('same-size nonmatching image saves original clipboard bytes',
        new GLib.Bytes(GLib.file_get_contents(fallback)[1]).equal(imageBytes), true);
    GLib.unlink(fallback);
    GLib.unlink(screenshot);

    const menu = status[UUID];
    const pin = menu._rows.get('1-1')._pinButton;
    pin.checked = true;
    pin.emit('clicked', 1);
    await sleep(250);
    check('new pin protected in backup', JSON.parse(read(backup))[0].pinned, true);
    check('pinned items have no delete button', menu._rows.get('1-1')._deleteButton.visible, false);
    menu._onDeleteRequested(menu._entries[0]);
    check('direct delete cannot remove a pin', menu._entries.length, 3);
    pin.checked = false;
    pin.emit('clicked', 1);
    await sleep(250);
    check('unpin updates backup too', JSON.parse(read(backup))[0].pinned, false);

    check('emoji not built at startup', !!menu._picker, false);
    menu.menu.open();
    await sleep(300);
    menu._setActiveTab('emoji');
    const picker = menu._picker;
    for (let i = 0; i < 80 && !picker.cells; i++) await sleep(50);
    check('Unicode 18 catalog', picker.data.entries.size, 3972);
    check('ten Unicode groups', picker.data.sections.map(g => g.items.length),
        [172, 2430, 9, 161, 132, 221, 85, 268, 224, 270]);
    const cells = picker.cells.slice();
    const reachable = new Set();
    for (let i = 1; i < picker.categories.length; i++) {
        picker.categories[i].emit('clicked', 1);
        const choices = picker.toneBar.visible ? picker.tones : [null];
        for (const choice of choices) {
            choice?.emit('clicked', 1);
            for (const item of picker.items) reachable.add(item.glyph);
        }
    }
    check('all emoji reachable by browsing', reachable.size, 3972);
    picker.next.emit('clicked', 1);
    check('next page of flags', picker.cells[0].label, picker.items[40].glyph);
    picker.prev.emit('clicked', 1);
    check('previous page of flags', picker.cells[0].label, picker.items[0].glyph);
    for (const [word, glyph] of [['nepal', '🇳🇵'], ['party', '🎉'], ['thumbs up medium skin tone', '👍🏽'],
        ['astronaut', '👩‍🚀'], ['love', '❤️'], ['cracking face', '🫫'], ['👨‍👩‍👧', '👨‍👩‍👧']]) {
        menu._searchEntry.set_text(word);
        check('emoji search ' + word, picker.items.some(item => item.glyph === glyph), true);
    }
    check('emoji page reuses 40 buttons', cells.length === 40 && cells.every((c, i) => c === picker.cells[i]), true);
    menu._searchEntry.set_text('missingword');
    check('empty emoji search hides results', picker.message.visible && picker.cells.every(c => !c.reactive), true);
    picker.categories[1].emit('clicked', 1);
    await sleep(350);
    if (env('SR_EMOJI')) {
        const {default: Shell} = await import('gi://Shell');
        const stream = Gio.File.new_for_path(env('SR_EMOJI')).replace(null, false, 0, null);
        await new Promise(r => new Shell.Screenshot().screenshot(false, stream, r));
        stream.close(null);
    }
    menu._searchEntry.grab_key_focus();
    await sleep(100);
    menu._searchEntry.set_text('nepal');
    await sleep(150);
    picker.cells[0].emit('clicked', 1);
    await sleep(500);
    check('emoji selection saved to recents', s.get_strv('recent-emoji')[0], '🇳🇵');
    picker.categories[0].emit('clicked', 1);
    check('recent flag kept intact', picker.cells[0].label, '🇳🇵');
    menu._setActiveTab('symbols');
    menu._searchEntry.set_text('rupee');
    check('symbol search still works', menu._symbolsBox._hasItems, true);
    menu._setActiveTab('kaomoji');
    menu._searchEntry.set_text('shrug');
    check('kaomoji search still works', menu._kaomojiBox._hasItems, true);
    menu._setActiveTab('text');
    await copy('one');
    await copy('two');
    await off();
    check('catalog and results released on disable', !picker.data && !picker.items, true);
    await on();
    check('import runs only once', names(index), ['two', 'one', 'old', 'old pinned', 'image']);

    // Damage
    await off();
    write(index, read(index).slice(0, -1));
    await on();
    await copy('after damage');
    check('damaged file restored from backup', names(index), ['after damage', 'one', 'old', 'old pinned', 'image']);
    const kept = [...Gio.File.new_for_path(data).enumerate_children('standard::name', 0, null)].map(i => i.get_name()).filter(n => n.includes('damaged'));
    check('damaged file kept', kept.length, 1);
    await off();
    const partial = JSON.parse(read(index));
    partial.find(item => item.pinned && item.type === 'text').text = null;
    write(index, JSON.stringify(partial));
    await on();
    check('damaged row recovers a missing pin', JSON.parse(read(index))
        .filter(item => item.pinned).map(item => item.id).sort(), ['1-2', '1-9']);
    status[UUID]._clearHistory();
    status[UUID]._setActiveTab('images');
    status[UUID]._clearHistory();
    await sleep(350);
    check('clearing both tabs keeps pinned text and images', JSON.parse(read(index))
        .map(item => item.id).sort(), ['1-2', '1-9']);
    check('pinned image still exists', GLib.file_test(data + '/images/1-9.png', GLib.FileTest.EXISTS), true);
    await off();
    write(index, '[broken');
    write(backup, '[broken');
    await on();
    await copy('fresh start');
    check('no usable backup starts empty but keeps the file', names(index), ['fresh start']);
    await off();
    GLib.chmod(index, 0);
    await on();
    await copy('must not be saved');
    await off();
    GLib.chmod(index, 0o600);
    check('unreadable file is never overwritten', names(index), ['fresh start']);

    // Deleting forgets, disabling keeps
    await on();
    await copy('secret');
    status[UUID]._onDeleteRequested(status[UUID]._entries.find(e => e.text === 'secret'));
    await sleep(300);
    check('deleted entry gone from the backup too', [read(index), read(backup)].some(t => t.includes('secret')), false);
    board.set_text(St.ClipboardType.CLIPBOARD, 'just before lock');
    await sleep(75);
    await lock();
    check('copy just before locking is saved', names(index), ['just before lock', 'fresh start']);
    await unlock();

    // Rows
    const shown = () => status[UUID]._textSection._getMenuItems().map(r => r.entry.text);
    await copy('fresh start');
    check('copying again moves the row to the top', shown(), ['fresh start', 'just before lock']);
    status[UUID].menu.open();
    await sleep(300);
    await copy('while open');
    check('open menu updates', shown(), ['while open', 'fresh start', 'just before lock']);
    status[UUID]._searchEntry.grab_key_focus();
    await sleep(120);
    status[UUID]._searchEntry.set_text('just');
    await sleep(100);
    check('search filters rows', status[UUID]._textSection._getMenuItems().filter(r => r.visible).map(r => r.entry.text), ['just before lock']);
    status[UUID].menu.close();
    s.set_int('max-history-size', 10);
    for (let i = 0; i < 9; i++) await copy('n' + i);
    check('limit still applies', shown().length, 10);
    await off();

    s.set_int('max-history-size', 500);
    for (const n of [30, 500]) {
        write(index, JSON.stringify(Array.from({ length: n }, (_, i) => text(i, i + 'x'.repeat(200)))));
        s.set_boolean('clipboard', true);
        const loading = status[UUID];
        for (let i = 0; i < 150 && loading._loading; i++) await sleep(10);
        const before = loading._rows.size;
        loading.menu.open();
        check('opening during ' + n + '-item load builds at most four more rows',
            loading._rows.size - before <= 4, true);
        loading.menu.close();
        for (let i = 0; i < 250 && loading._pendingRows; i++) await sleep(30);
        const indicator = status[UUID];
        const start = GLib.get_monotonic_time();
        indicator._onTextCopied('timing ' + n);
        indicator._syncRows(1);
        say(`INFO one copy with ${n} items: ${((GLib.get_monotonic_time() - start) / 1000).toFixed(1)} ms`);
        check(`all ${n + 1 > 500 ? 500 : n + 1} rows built`, shown().length, Math.min(500, n + 1));
        await off();
    }

    // Real windows
    await on();
    const log = GLib.get_home_dir() + '/keys';
    const start = async (id, ...more) => {
        const p = Gio.Subprocess.new(['gjs', '-m', env('SR_TESTS') + '/window.js', id, log, ...more], 0);
        const began = GLib.get_monotonic_time();
        for (let i = 0; i < 120 && global.display.focus_window?.get_wm_class() !== id; i++) await sleep(100);
        say(`INFO ${id} focused after ${Math.round((GLib.get_monotonic_time() - began) / 1000)} ms`);
        await sleep(400);
        return p;
    };
    const paste = async image => {
        write(log, '');
        const target = global.display.focus_window;
        if (!target) return 'no focused window';
        status[UUID]._extension.schedulePaste(50, image);
        await sleep(500);
        return read(log);
    };
    let p = await start('org.example.Editor', cache + '/images/1-9.png');
    for (const state of [Clutter.KeyState.PRESSED, Clutter.KeyState.RELEASED])
        keyboard.notify_keyval(GLib.get_monotonic_time(), Clutter.KEY_c, state);
    for (let i = 0; i < 40; i++) {
        if (names(index)?.slice(0, 2).includes('image') && names(index)?.includes('cell text')) break;
        await sleep(50);
    }
    check('text and image from one copy both kept', names(index).slice(0, 2).sort(), ['cell text', 'image']);
    const captured = JSON.parse(read(index)).slice(0, 2).find(e => e.type === 'image');
    check('real clipboard PNG survives async screenshot lookup',
        !!captured && new GLib.Bytes(GLib.file_get_contents(captured.imagePath)[1]).equal(imageBytes), true);
    check('normal app gets Ctrl+V', await paste(false), 'Ctrl+V');
    p.force_exit();
    await sleep(400);
    p = await start('org.gnome.Ptyxis');
    check('terminal gets Ctrl+Shift+V', await paste(false), 'Ctrl+Shift+V');
    check('image into terminal gets Ctrl+V', await paste(true), 'Ctrl+V');
    s.set_int('terminal-paste', 1);
    check('setting changes terminal to Ctrl+V', await paste(false), 'Ctrl+V');
    p.force_exit();
}

export default class {
    enable() {
        if (globalThis.srStarted) return;
        globalThis.srStarted = true;
        this.run()
            .catch(e => say('ERROR ' + e + '\n' + e.stack))
            .finally(() => say('INFO finished'));
    }
    disable() {}
    async run() {
        while (Main.layoutManager._startingUp) await sleep(100);
        await sleep(1000);
        Main.overview.hide();
        while (Main.overview.visible) await sleep(100);
        await sleep(500);
        if (env('SR_PART') === 'usage') {
            const {usage} = await import('./usage.js');
            await usage(UUID);
            return;
        }
        const extension = Main.extensionManager.lookup(UUID);
        const swipes = async s => {
            const {gestures} = await import('./gestures.js');
            await gestures(s, env('SR_PART'), {check, say, sleep, lock, unlock, uuid: UUID});
        };
        check('extension loads', [extension?.state, extension?.error ?? ''], [1, '']);
        const settings = extension.stateObj.getSettings();
        await ({desktop, clipboard, previews, gestures: swipes, 'gesture-limits': swipes})[env('SR_PART')](settings);
    }
}

import { layouts as readLayouts, scrollRules } from './preferences-data.js';
import { runHelper } from './subprocess.js';
import { flatpaks } from './background.js';
import * as D from './monitors.js';
import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gdk from 'gi://Gdk';
import Gtk from 'gi://Gtk';
import { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

function clipboardShortcut(window, settings, group) {
    const key = 'toggle-shortcut';
    const row = new Adw.ActionRow({ title: 'Clipboard shortcut', activatable: true, use_markup: false });
    const button = new Gtk.Button({ valign: Gtk.Align.CENTER });
    row.add_suffix(button);
    row.activatable_widget = button;
    group.add(row);

    function refresh() {
        const keys = settings.get_strv(key);
        const enabled = settings.get_boolean('clipboard');
        let status;
        try {
            status = JSON.parse(settings.get_string('shortcut-status') || 'null');
        } catch {}
        const [valid, value, modifiers] = Gtk.accelerator_parse(keys[0] ?? '');
        button.label = keys.length ? (valid ? Gtk.accelerator_get_label(value, modifiers) : keys[0]) : 'Set shortcut…';
        if (!enabled) row.subtitle = 'Turn on Clipboard history to use this shortcut.';
        else if (!keys.length) row.subtitle = 'Open or close the panel. Suggested shortcut: Super + .';
        else if (JSON.stringify(status?.keys) !== JSON.stringify(keys))
            row.subtitle = 'Saved. Waiting for GNOME Shell to check the shortcut.';
        else if (status.active?.includes(keys[0]))
            row.subtitle = 'Active. Press the shortcut to open or close the panel.';
        else row.subtitle = 'Unavailable. Another action may use this shortcut. Choose a different combination.';
    }
    const ids = [key, 'clipboard', 'shortcut-status'].map(name =>
        settings.connect('changed::' + name, refresh));
    window.connect('close-request', () => {
        for (const id of ids.splice(0)) settings.disconnect(id);
        return false;
    });
    refresh();
    button.connect('clicked', () => {
        const dialog = new Adw.AlertDialog({
            heading: 'Clipboard shortcut',
            body: 'Press a combination with Super, Ctrl or Alt, or choose the suggested shortcut. Escape cancels.',
        });
        dialog.add_response('cancel', 'Cancel');
        if (settings.get_strv(key).length) dialog.add_response('clear', 'Clear shortcut');
        dialog.add_response('set', 'Use Super + .');
        dialog.set_response_appearance('set', Adw.ResponseAppearance.SUGGESTED);
        dialog.close_response = 'cancel';
        let candidate = '<Super>period';
        const controller = new Gtk.EventControllerKey({ propagation_phase: Gtk.PropagationPhase.CAPTURE });
        controller.connect('key-pressed', (control, value, _code, state) => {
            if (value === Gdk.KEY_Escape) return false;
            const mods = state & Gtk.accelerator_get_default_mod_mask();
            const mask = Gdk.ModifierType;
            if (control.get_current_event()?.is_modifier()) return true;
            if (!(mods & (mask.SUPER_MASK | mask.CONTROL_MASK | mask.ALT_MASK))) {
                if ([Gdk.KEY_Tab, Gdk.KEY_ISO_Left_Tab, Gdk.KEY_Return, Gdk.KEY_space].includes(value))
                    return false;
                dialog.body = 'Include Super, Ctrl or Alt to avoid intercepting ordinary typing.';
                dialog.set_response_enabled('set', false);
                return true;
            }
            value = Gdk.keyval_to_lower(value);
            if (!Gtk.accelerator_valid(value, mods)) {
                dialog.body = 'Try another combination.';
                dialog.set_response_enabled('set', false);
                return true;
            }
            candidate = Gtk.accelerator_name(value, mods);
            dialog.body = 'Use ' + Gtk.accelerator_get_label(value, mods) + ' to open and close the clipboard panel?';
            dialog.set_response_label('set', 'Set shortcut');
            dialog.set_response_enabled('set', true);
            return true;
        });
        dialog.add_controller(controller);
        dialog.connect('response', (_, response) => {
            if (response === 'clear') settings.reset(key);
            if (response === 'set') settings.set_strv(key, [candidate]);
        });
        dialog.present(window);
    });
}

export default class ShellRefinementsPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const s = this.getSettings();
        window.set_default_size(720, 680);
        window.set_resizable(true);
        window.search_enabled = true;
        window.set_modal(false);
        window.set_transient_for(null);
        function page(title, icon) {
            const p = new Adw.PreferencesPage({ name: title, title, icon_name: icon });
            window.add(p);
            return p;
        }
        function group(p, title, description = '') {
            const g = new Adw.PreferencesGroup({ title, description });
            p.add(g);
            return g;
        }
        function toggle(g, key, title, subtitle) {
            const row = new Adw.SwitchRow({ title, subtitle });
            s.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
            g.add(row);
            return row;
        }
        function number(g, key, active, title, subtitle, min, max, step) {
            const row = new Adw.SpinRow({
                title,
                subtitle,
                adjustment: new Gtk.Adjustment({
                    lower: min,
                    upper: max,
                    step_increment: step,
                    page_increment: step,
                }),
            });
            s.bind(key, row, 'value', Gio.SettingsBindFlags.DEFAULT);
            s.bind(active, row, 'sensitive', Gio.SettingsBindFlags.GET);
            g.add(row);
        }
        const desktop = page('Desktop', 'preferences-desktop-symbolic');
        const panel = group(desktop, 'Overview and top bar');
        toggle(
            panel,
            'alphabetical-apps',
            'Sort apps alphabetically',
            'Show apps and folders A–Z, including new installs. Folder contents and favorites keep their order. Turn off to use your saved layout.',
        );
        toggle(
            panel,
            'click-only',
            'Click to switch menus',
            'Click another top bar icon to switch menus. Moving the pointer across the bar leaves the current menu open.',
        );
        const notifications = group(desktop, 'Notifications');
        toggle(
            notifications,
            'timed',
            'Dismiss banners automatically',
            'Hide notification banners after the time below, even while you’re away. Critical alerts stay visible.',
        );
        number(
            notifications,
            'seconds',
            'timed',
            'Banner duration',
            'Time in seconds before a banner fades.',
            2,
            10,
            1,
        );
        toggle(
            notifications,
            'quiet',
            'Hide “app is ready” banners',
            'When a background app asks for attention, show the alert only in the notification list. Urgent alerts still appear.',
        );
        const edge = group(desktop, 'Activities overview');
        toggle(
            edge,
            'edge',
            'Hot bottom edge',
            'Push the pointer against the bottom edge to open or close the overview. This pauses in full screen and while dragging.',
        );
        number(
            edge,
            'pressure',
            'edge',
            'Edge pressure',
            'Lower values need a lighter push.',
            20,
            400,
            10,
        );
        const sound = page('Audio', 'audio-volume-high-symbolic');
        toggle(
            group(sound, 'Quick Settings'),
            'audio',
            'Filter audio devices',
            'Choose which speakers and microphones appear in Quick Settings. Hidden devices still work in apps.',
        );
        function combo(g, title, items, index, change) {
            const row = new Adw.ComboRow({
                title,
                model: Gtk.StringList.new(items),
                selected: Math.max(0, index),
            });
            row.connect('notify::selected', () => {
                if (row.selected < items.length) change(row.selected);
            });
            g.add(row);
            return row;
        }
        const appearance = group(desktop, 'Appearance');
        toggle(
            appearance,
            'hide-access',
            'Hide accessibility icon',
            'Hide the accessibility menu in the top bar. Your accessibility settings still apply.',
        );
        toggle(
            appearance,
            'hide-bell',
            'Hide notification indicator',
            'Hide the icon beside the clock. Click the clock to see your notifications.',
        );
        toggle(appearance, 'hide-airplane', 'Hide Airplane Mode', 'Hide the tile in Quick Settings without changing your wireless connections.');
        toggle(
            appearance,
            'hide-backlight',
            'Hide keyboard backlight',
            'Hide the keyboard brightness control in Quick Settings. Keyboard shortcuts still work.',
        );
        const sizes = [0, 16, 22, 24, 32, 40, 48, 56, 64];
        combo(
            appearance,
            'Dash icon size',
            sizes.map(n => (n ? n + ' px' : 'System')),
            sizes.indexOf(s.get_int('dash')),
            i => s.set_int('dash', sizes[i]),
        ).subtitle = 'Size of app icons in the dock at the bottom of the overview.';
        const pos = [
            'Top left',
            'Top center',
            'Top right',
            'Bottom left',
            'Bottom center',
            'Bottom right',
        ];
        combo(notifications, 'Banner position', pos, s.get_int('banner'), i => s.set_int('banner', i));
        combo(
            appearance,
            'Volume and brightness pop-ups',
            ['System', ...pos, 'Center left', 'Center', 'Center right'],
            s.get_int('osd'),
            i => s.set_int('osd', i),
        ).subtitle = 'Where the on-screen level appears when you use the volume or brightness keys.';
        const tools = page('Utilities', 'applications-utilities-symbolic');
        const login = group(tools, 'Power menu');
        const logout = new Adw.SwitchRow({
            title: 'Always show Log Out',
            subtitle: 'Show Log Out in the power menu even with one user account.',
        });
        new Gio.Settings({ schema_id: 'org.gnome.shell' }).bind(
            'always-show-log-out',
            logout,
            'active',
            Gio.SettingsBindFlags.DEFAULT,
        );
        login.add(logout);
        const bg = group(
            tools,
            'Flatpak permissions',
            'Choose which Flatpak apps can keep running after you close their windows. Blocking an app can stop downloads, sync and notifications.',
        );
        toggle(
            bg,
            'block-background',
            'Block background activity',
            'Block current and future Flatpaks except those allowed below. Turn this off before removing the extension to restore earlier permissions.',
        );
        const status = new Adw.ActionRow({ title: 'Background access' });
        bg.add(status);
        const exceptions = new Adw.ExpanderRow({
            title: 'Allowed apps',
            subtitle: 'Allow selected apps to run after their windows close.',
        });
        bg.add(exceptions);
        s.bind('block-background', exceptions, 'sensitive', Gio.SettingsBindFlags.GET);
        const cancellable = new Gio.Cancellable();
        let closed = false,
            loaded = false;
        function refresh() {
            const on = s.get_boolean('block-background');
            status.subtitle =
                s.get_string('permission-status') ||
                (on ? 'Waiting for the extension…' : 'Managed by GNOME Settings');
        }
        refresh();
        const idsBg = ['permission-status', 'block-background'].map(k =>
            s.connect('changed::' + k, refresh),
        );
        exceptions.connect('notify::expanded', async () => {
            if (!exceptions.expanded || loaded) return;
            loaded = true;
            try {
                const apps = await flatpaks(cancellable);
                if (closed) return;
                const allowed = new Set(s.get_strv('background-exceptions'));
                for (const [id, label] of [...apps].sort((a, b) => a[1].localeCompare(b[1]))) {
                    const row = new Adw.SwitchRow({
                        title: GLib.markup_escape_text(label, -1),
                        subtitle: GLib.markup_escape_text(id, -1),
                        active: allowed.has(id),
                    });
                    row.connect('notify::active', () => {
                        if (row.active) allowed.add(id);
                        else allowed.delete(id);
                        s.set_strv('background-exceptions', [...allowed]);
                    });
                    exceptions.add_row(row);
                }
                exceptions.subtitle = apps.size
                    ? 'Turn on the apps you want to allow.'
                    : 'No Flatpak apps installed.';
            } catch {
                if (closed) return;
                loaded = false;
                exceptions.subtitle = 'Unable to list apps. Check your Flatpak installation.';
            }
        });
        window.connect('close-request', () => {
            closed = true;
            cancellable.cancel();
            for (const id of idsBg.splice(0)) s.disconnect(id);
            return false;
        });
        const awake = group(
            tools,
            'Keep Awake',
            'Click Keep Awake in Quick Settings to prevent automatic sleep, even while locked. Use the arrow to set a timer. Closing the lid can still put the laptop to sleep.',
        );
        toggle(
            awake,
            'awake-screen',
            'Keep screen unlocked',
            'Keep the display on and pause automatic locking during a timer or indefinite session. You can still lock the screen manually.',
        );
        toggle(
            awake,
            'awake-fullscreen',
            'Full-screen apps',
            'Stay awake and keep the screen on while any monitor is in full screen.',
        );
        toggle(
            awake,
            'awake-media',
            'Media playback',
            'Keep the screen on automatically while GNOME detects music or video playback.',
        );
        toggle(awake, 'awake-indicator', 'Show Keep Awake icon', 'Show an eye in the top bar while automatic sleep is paused.');
        const clip = group(
            tools,
            'Clipboard',
            'Click the clipboard icon in the top bar to search and paste saved items or insert emoji, kaomoji and symbols. Star an item to keep it.',
        );
        toggle(
            clip,
            'clipboard',
            'Clipboard history',
            'Saves unencrypted text and images locally. Apps may copy passwords without marking them sensitive. Disabling history keeps saved items.',
        );
        clipboardShortcut(window, s, clip);
        const capture = toggle(
            clip,
            'enable-image-support',
            'Capture images',
            'Save images and show thumbnails. A copy that includes text and an image saves both separately.',
        );
        number(clip, 'max-history-size', 'clipboard', 'Unpinned history limit', 'Text and images share this limit. New copies replace the oldest unpinned items.', 10, 500, 5);
        const paste = combo(
            clip,
            'Terminal paste shortcut',
            ['Ctrl + Shift + V', 'Ctrl + V'],
            s.get_int('terminal-paste'),
            i => s.set_int('terminal-paste', i),
        );
        for (const row of [capture, paste])
            s.bind('clipboard', row, 'sensitive', Gio.SettingsBindFlags.GET);
        paste.subtitle = 'Choose the shortcut your terminal uses for text. Other apps and images use Ctrl + V.';
        const display = page('Displays', 'video-display-symbolic');
        const dg = group(
            display,
            'Display layouts',
            'Edit a layout here, then select it under Displays in Quick Settings to apply it. Choose Undo display change there to switch back.',
        );
        toggle(
            dg,
            'auto-restore',
            'Restore after reconnect',
            'Apply the last layout you used when you sign in with a monitor attached or reconnect it.',
        );
        let current = D.modes.includes(s.get_string('last-layout'))
            ? s.get_string('last-layout')
            : D.modes[0];
        const layouts = readLayouts(s);
        const save = () => s.set_string('layouts', JSON.stringify(layouts));
        let rows = [],
            generation = 0;
        combo(dg, 'Edit layout', D.modes, D.modes.indexOf(current), i => {
            current = D.modes[i];
            render();
        });
        const reload = new Adw.ActionRow({ title: 'Refresh connected screens', activatable: true });
        reload.add_suffix(new Gtk.Image({ icon_name: 'view-refresh-symbolic' }));
        reload.connect('activated', () => render());
        dg.add(reload);
        async function render() {
            const gen = ++generation;
            let state;
            try {
                state = await D.state();
            } catch (e) {
                if (gen === generation) reload.subtitle = e.message;
                return;
            }
            if (gen !== generation) return;
            for (const r of rows) display.remove(r);
            rows = [];
            const layout = (layouts[current] ??= {});
            const dup = current === 'Duplicate';
            const internal = state.displays.find(d => d.role === 'internal');
            const external = state.displays.find(d => d.role === 'external');
            const newGroup = (a, b) => {
                const g = group(display, a, b);
                rows.push(g);
                return g;
            };
            reload.subtitle = state.displays.length > 2 ? 'Use one external monitor at a time.' : '';
            if (current === 'Extend') {
                const g = newGroup('Arrangement', 'Displays are aligned along the top.');
                combo(g, 'Laptop position', ['Right', 'Left'], Number(!!layout.left), i => {
                    layout.left = !!i;
                    save();
                });
                combo(g, 'Primary screen', ['External', 'Laptop'], Number(!!layout.laptopPrimary), i => {
                    layout.laptopPrimary = !!i;
                    save();
                });
            }
            let shared;
            for (const role of ['external', 'internal']) {
                if (
                    (current === 'Laptop only' && role === 'external') ||
                    (current === 'Monitor only' && role === 'internal')
                )
                    continue;
                const d = role === 'external' ? external : internal;
                const opt = (layout[role] ??= {});
                const g = newGroup(
                    role === 'external' ? 'External monitor' : 'Laptop',
                    d ? GLib.markup_escape_text(d.label, -1) : 'Connect a display to see its modes.',
                );
                if (!d) continue;
                const options = d.list.filter(
                    m =>
                        !dup ||
                        [internal, external].every(dev => dev?.list.some(z => D.size(z) === D.size(m))),
                );
                if (!options.length) {
                    g.description = 'Connect both screens with a common resolution.';
                    continue;
                }
                const dims = [...new Set(options.sort((a, b) => b.w * b.h - a.w * a.h).map(D.size))];
                if (dup && !shared) shared = dims.includes(opt.size) ? opt.size : dims[0];
                const { mode } = D.selected(d, opt, shared);
                if (!dup || role === 'external') {
                    combo(
                        g,
                        dup ? 'Shared resolution' : 'Resolution',
                        dims,
                        dims.indexOf(D.size(mode)),
                        i => {
                            opt.size = dims[i];
                            delete opt.hz;
                            delete opt.scale;
                            save();
                            render();
                        },
                    );
                    const scales = mode.scales.filter(
                        v =>
                            !dup ||
                            D.selected(internal, layout.internal, shared).mode.scales.includes(v),
                    );
                    combo(
                        g,
                        dup ? 'Shared scale' : 'Scale',
                        ['Automatic', ...scales.map(v => Math.round(v * 100) + '%')],
                        scales.indexOf(opt.scale) + 1,
                        i => {
                            opt.scale = scales[i - 1];
                            save();
                        },
                    );
                } else g.description += ' · Shared resolution and scale';
                const hz = [
                    ...new Set(options.filter(m => D.size(m) === D.size(mode)).map(m => m.hz)),
                ].sort((a, b) => b - a);
                combo(
                    g,
                    'Refresh rate',
                    hz.map(v => Number(v.toFixed(3)) + ' Hz'),
                    hz.indexOf(mode.hz),
                    i => {
                        opt.hz = hz[i];
                        save();
                        render();
                    },
                );
                const hdr = new Adw.SwitchRow({
                    title: 'HDR',
                    active: !!opt.hdr && d.colors.includes(1),
                    sensitive: d.colors.includes(1),
                });
                hdr.connect('notify::active', () => {
                    opt.hdr = hdr.active;
                    save();
                });
                g.add(hdr);
            }
        }
        render();
        window.connect('close-request', () => {
            generation++;
            return false;
        });
        const touch = page('Touchpad', 'input-touchpad-symbolic');
        const swipes = group(
            touch,
            'App switching',
            'Slide three fingers left or right to move through open apps, then lift to switch. A quick flick to the right returns to the previous app.',
        );
        toggle(
            swipes,
            'swipe-apps',
            'Switch apps with three fingers',
            'Use four fingers to switch workspaces. Swiping up or down still opens the overview.',
        );
        number(swipes, 'swipe-distance', 'swipe-apps', 'Swipe distance per app', 'Lower values move through apps with less finger travel. The default is 75.', 30, 200, 5);
        const wsf = GLib.find_program_in_path('wsf');
        if (!wsf) {
            const guide = group(
                touch,
                'Install Wayland Scroll Factor',
                'Touchpad speed controls require WSF on GNOME Wayland. Fedora Workstation users can install it from the project’s third-party COPR repository.',
            );
            const steps = [
                [
                    '1. Install WSF',
                    'sudo dnf install dnf-plugins-core\nsudo dnf copr enable daniel-g-carrasco/wayland-scroll-factor\nsudo dnf install wayland-scroll-factor',
                ],
                ['2. Enable for your account', 'wsf enable'],
                [
                    '3. Sign out and back in',
                    'Run wsf doctor in Terminal to check the setup. Then reopen these preferences.',
                ],
            ];
            for (const [title, subtitle] of steps) {
                const row = new Adw.ActionRow({ title, subtitle, subtitle_selectable: true });
                guide.add(row);
            }
            const link = new Gtk.LinkButton({
                uri: 'https://github.com/daniel-g-carrasco/wayland-scroll-factor#install',
                label: 'Installation guide for other distributions',
                halign: Gtk.Align.START,
            });
            guide.add(link);
        }
        const top = group(
            touch,
            'Scroll speed',
            'Off by default. Below 1× scrolls slower and above 1× scrolls faster. Try a new two-finger swipe after changing a value.',
        );
        const scrolling = toggle(top, 'scroll', 'Custom scrolling', 'Set vertical and horizontal speeds for two-finger scrolling. App overrides apply when the app has focus.');
        const rules = scrollRules(s);
        const commit = () => s.set_string('scroll-rules', JSON.stringify(rules));
        const apps = Gio.AppInfo.get_all()
            .filter(a => a.should_show() && a.get_id())
            .sort((a, b) => a.get_display_name().localeCompare(b.get_display_name()));
        const names = new Map(
            apps.map(a => [a.get_id().replace(/\.desktop$/, ''), a.get_display_name()]),
        );

        const groups = new Map();
        const defaults = [];
        function speeds(id) {
            const base = id === '*';
            const values = (rules[id] ??= [1, 1]);
            const g = group(
                touch,
                base ? 'All applications' : GLib.markup_escape_text(names.get(id) || id, -1),
                base ? '' : GLib.markup_escape_text(id, -1),
            );

            if (!base) groups.set(id, g);
            s.bind('scroll', g, 'sensitive', Gio.SettingsBindFlags.GET);
            for (const [i, title] of ['Vertical', 'Horizontal'].entries()) {
                const steps = [0.05, 0.1, 0.2, 0.3, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 5];
                const index = steps.indexOf(values[i]);
                const custom = new Adw.SpinRow({
                    title: 'Custom ' + title.toLowerCase() + ' factor',
                    subtitle: '0.05× to 5×',
                    digits: 2,
                    visible: index < 0,
                    adjustment: new Gtk.Adjustment({
                        lower: 0.05,
                        upper: 5,
                        value: values[i],
                        step_increment: 0.01,
                        page_increment: 0.1,
                    }),
                });
                const row = combo(
                    g,
                    title,
                    [...steps.map(v => v === 1 ? '1× (default)' : v + '×'), 'Custom'],
                    index < 0 ? steps.length : index,
                    j => {
                        custom.visible = j === steps.length;
                        if (!custom.visible) custom.value = steps[j];
                        values[i] = Number(custom.value.toFixed(2));
                        commit();
                        row.subtitle = custom.visible ? values[i] + '×' : '';
                    },
                );
                if (index < 0) row.subtitle = values[i] + '×';
                custom.connect('notify::value', () => {
                    if (custom.visible) {
                        values[i] = Number(custom.value.toFixed(2));
                        row.subtitle = values[i] + '×';
                        commit();
                    }
                });
                if (base) defaults.push(() => {
                    row.selected = steps.indexOf(1);
                    custom.value = 1;
                    values[i] = 1;
                });
                g.add(custom);
            }
            if (!base) {
                const remove = new Gtk.Button({
                    icon_name: 'user-trash-symbolic',
                    tooltip_text: 'Use defaults',
                    css_classes: ['flat'],
                });
                remove.connect('clicked', () => {
                    groups.delete(id);
                    delete rules[id];
                    commit();
                    touch.remove(g);
                    refreshAdd();
                });
                g.header_suffix = remove;
            }
        }
        speeds('*');
        scrolling.connect('notify::active', () => {
            if (scrolling.active && !s.get_user_value('scroll-rules')) commit();
        });
        const addGroup = group(
            touch,
            'App overrides',
            'Choose an app and select Add override to give it its own speeds. Other apps use the values above.',
        );
        s.bind('scroll', addGroup, 'sensitive', Gio.SettingsBindFlags.GET);
        const search = new Gtk.SearchEntry({
            placeholder_text: 'Search applications and overrides',
            margin_top: 8, margin_bottom: 8, margin_start: 10, margin_end: 10,
        });
        addGroup.add(search);
        const appId = app => app.get_id().replace(/\.desktop$/, '');
        let matches = apps;
        const pick = combo(
            addGroup, 'Application',
            ['Choose an application…', ...apps.map(a => a.get_display_name())],
            0, () => refreshAdd(),
        );
        function filterApps() {
            const normalize = text => text.toLowerCase().replace(/[\s._-]+/g, '');
            const query = normalize(search.text);
            const match = id => normalize(names.get(id) ?? '').includes(query) ||
                normalize(id).includes(query);
            matches = apps.filter(app => match(appId(app)));
            pick.model = Gtk.StringList.new([
                matches.length ? 'Choose an application…' : 'No matching applications',
                ...matches.map(a => a.get_display_name()),
            ]);
            pick.selected = query && matches.length ? 1 : 0;
            pick.sensitive = matches.length > 0;
            for (const [id, group] of groups) group.visible = match(id);
            refreshAdd();
        }
        search.connect('notify::text', filterApps);
        const add = new Adw.ActionRow({ title: 'Add override', activatable: true });
        add.add_suffix(new Gtk.Image({ icon_name: 'list-add-symbolic' }));
        addGroup.add(add);
        function refreshAdd() {
            const id = matches[pick.selected - 1]?.get_id().replace(/\.desktop$/, '');
            add.sensitive = !!id && !rules[id];
            add.subtitle = id && rules[id] ? 'An override already exists.' : '';
        }
        refreshAdd();
        add.connect('activated', () => {
            const id = matches[pick.selected - 1]?.get_id().replace(/\.desktop$/, '');
            if (!id || rules[id]) return;
            rules[id] = [...rules['*']];
            commit();
            speeds(id);
            search.text = '';
            pick.selected = 0;
        });
        for (const id of Object.keys(rules)) if (id !== '*') speeds(id);

        const reset = new Adw.ActionRow({
            title: 'Reset scrolling',
            subtitle: 'Turn off custom scrolling, set both directions to 1× and remove all app overrides.',
            activatable: true,
        });
        reset.add_suffix(new Gtk.Image({ icon_name: 'edit-undo-symbolic' }));
        top.add(reset);
        reset.connect('activated', () => {
            const dialog = new Adw.AlertDialog({
                heading: 'Reset scrolling?',
                body: reset.subtitle,
            });
            dialog.add_response('cancel', 'Cancel');
            dialog.add_response('reset', 'Reset');
            dialog.set_response_appearance('reset', Adw.ResponseAppearance.DESTRUCTIVE);
            dialog.close_response = 'cancel';
            dialog.default_response = 'cancel';
            dialog.connect('response', (_, response) => {
                if (response !== 'reset') return;
                for (const [id, g] of groups) {
                    touch.remove(g);
                    delete rules[id];
                }
                groups.clear();
                search.text = '';
                pick.selected = 0;
                refreshAdd();
                defaults.forEach(resetAxis => resetAxis());
                s.reset('scroll-rules');
                s.reset('scroll');
                s.reset('scroll-original');
                if (!wsf) return;
                // Let Shell finish restoring any pre-existing WSF profile first.
                GLib.timeout_add_once(GLib.PRIORITY_DEFAULT, 350, () => {
                    if (s.get_boolean('scroll')) return;
                    runHelper([wsf, 'set', '--scroll-vertical', '1', '--scroll-horizontal', '1'], null)
                        .catch(() => {
                            if (!closed) window.add_toast(new Adw.Toast({
                                title: 'Could not reset Wayland Scroll Factor',
                            }));
                        });
                });
            });
            dialog.present(window);
        });

        const about = page('About', 'help-about-symbolic');
        const version = this.metadata['version-name'] ?? this.metadata.version;
        const project = group(about, this.metadata.name,
            (version ? 'Version ' + version : 'Development build') +
            ' · GNOME Shell ' + this.metadata['shell-version'].join(', ') + ' · GPL-3.0-only');
        function credit(section, title, subtitle, url) {
            const row = new Adw.ActionRow({ title, subtitle, use_markup: false });
            if (url) {
                row.activatable = true;
                row.add_suffix(new Gtk.Image({ icon_name: 'adw-external-link-symbolic' }));
                row.connect('activated', () => {
                    const launcher = new Gtk.UriLauncher({ uri: url });
                    launcher.launch(window, cancellable, (source, result) => {
                        try {
                            source.launch_finish(result);
                        } catch {
                            if (!closed) window.add_toast(new Adw.Toast({ title: 'Could not open link' }));
                        }
                    });
                });
            }
            section.add(row);
        }
        credit(project, 'Shell Refinements on GitHub',
            'Project by siriusalt · Source code and issue tracker', this.metadata.url);
        const credits = group(about, 'Credits');
        credit(credits, 'Just Perfection',
            'Appearance controls and styles by Javad Rahmatzadeh · GPL-3.0-only',
            'https://gitlab.gnome.org/jrahmatzadeh/just-perfection');
        credit(credits, 'Clipboard History',
            'Clipboard code and styles by Manouchehr Ghalevand · GPL-2.0-or-later',
            'https://github.com/M-ghalevand/gnome-shell-extension-clipboard-history');
        credit(credits, 'Unicode Emoji 18.0',
            'Emoji names, groups and sequences © Unicode, Inc. · Unicode License v3',
            'https://www.unicode.org/license.txt');
        credit(credits, 'Wayland Scroll Factor',
            'Optional external helper for touchpad scrolling',
            'https://github.com/daniel-g-carrasco/wayland-scroll-factor');
        const requested = s.get_string('prefs-page');
        if (requested === 'Displays' || requested === 'About') {
            window.set_visible_page_name(requested);
            s.reset('prefs-page');
        }

        const ids = [];
        for (const key of ['outputs', 'inputs']) {
            const g = group(
                sound,
                key === 'outputs' ? 'Outputs' : 'Inputs',
                'Turn off a device here to hide it from Quick Settings.',
            );
            s.bind('audio', g, 'sensitive', Gio.SettingsBindFlags.GET);
            let rows = [];
            function refresh() {
                for (const r of rows) g.remove(r);
                rows = [];
                const connected = s.get_strv(key);
                const hidden = s.get_strv('hidden-' + key);
                for (const name of new Set([...connected, ...hidden])) {
                    const row = new Adw.SwitchRow({
                        title: GLib.markup_escape_text(name, -1),
                        subtitle: connected.includes(name) ? '' : 'Disconnected',
                        active: !hidden.includes(name),
                    });
                    row.connect('notify::active', () => {
                        const list = new Set(s.get_strv('hidden-' + key));
                        if (row.active) list.delete(name);
                        else list.add(name);
                        s.set_strv('hidden-' + key, [...list]);
                    });
                    rows.push(row);
                    g.add(row);
                }
                if (!rows.length) {
                    const empty = new Adw.ActionRow({ title: 'No devices detected', sensitive: false });
                    rows.push(empty);
                    g.add(empty);
                }
            }
            refresh();
            ids.push(s.connect('changed::' + key, refresh));
        }
        window.connect('close-request', () => {
            for (const id of ids.splice(0)) s.disconnect(id);
            return false;
        });
    }
}

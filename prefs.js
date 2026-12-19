import { layouts as readLayouts, scrollRules } from './preferences-data.js';
import { flatpaks } from './background.js';
import * as D from './monitors.js';
import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';
import { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

export default class ShellRefinementsPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const s = this.getSettings();
        window.set_default_size(720, 680);
        window.set_resizable(true);
        window.search_enabled = true;
        window.set_modal(false);
        window.set_transient_for(null);
        // Only change this window's controls, never the desktop button layout.
        function controls(widget) {
            if (widget instanceof Adw.HeaderBar || widget instanceof Gtk.HeaderBar)
                widget.set_decoration_layout(':minimize,maximize,close');
            for (let child = widget.get_first_child(); child; child = child.get_next_sibling())
                controls(child);
        }
        window.connect('map', () => {
            window.set_modal(false);
            controls(window);
        });
        function page(title, icon) {
            const p = new Adw.PreferencesPage({ title, icon_name: icon });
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
        const panel = group(desktop, 'Top bar');
        toggle(
            panel,
            'click-only',
            'Click to switch menus',
            'Keep the current menu open when the pointer moves across the bar.',
        );
        const notifications = group(desktop, 'Notifications');
        toggle(
            notifications,
            'timed',
            'Dismiss banners automatically',
            'Works while idle. Critical alerts stay visible.',
        );
        number(
            notifications,
            'seconds',
            'timed',
            'Banner duration',
            'Seconds before a banner fades',
            2,
            10,
            1,
        );
        toggle(
            notifications,
            'quiet',
            'Hide “app is ready” banners',
            'Keep these alerts in the notification list without showing a banner.',
        );
        const edge = group(desktop, 'Activities');
        toggle(
            edge,
            'edge',
            'Hot bottom edge',
            'Push against the bottom of the screen to open Activities. Disabled in full screen and while dragging.',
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
            'Only changes the menu. Audio routing stays the same.',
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
        toggle(appearance, 'desktop-start', 'Start on the desktop', 'Skip the overview at sign-in.');
        toggle(
            appearance,
            'hide-access',
            'Hide accessibility icon',
            'Keep your text scaling unchanged.',
        );
        toggle(
            appearance,
            'hide-bell',
            'Hide notification indicator',
            'Keep the calendar and notification list.',
        );
        toggle(appearance, 'hide-airplane', 'Hide Airplane Mode', 'Remove the Quick Settings tile.');
        toggle(
            appearance,
            'hide-backlight',
            'Hide keyboard backlight',
            'Remove the Quick Settings control.',
        );
        const sizes = [0, 16, 22, 24, 32, 40, 48, 56, 64];
        combo(
            appearance,
            'Dash icons',
            sizes.map(n => (n ? n + ' px' : 'System')),
            sizes.indexOf(s.get_int('dash')),
            i => s.set_int('dash', sizes[i]),
        );
        const durations = [1, 0, 2, 3, 4, 5, 9, 10, 11, 6, 12, 13, 7, 14, 8];
        const duration = combo(
            appearance,
            'Animation duration',
            [
                'Default',
                '0.001×',
                '0.01×',
                '0.2×',
                '0.6×',
                '0.8×',
                '1×',
                '1.1×',
                '1.2×',
                '1.3×',
                '1.4×',
                '1.5×',
                '1.6×',
                '2×',
                '2.8×',
            ],
            durations.indexOf(s.get_int('animation')),
            i => s.set_int('animation', durations[i]),
        );
        duration.subtitle = 'Below 1× is faster. Above 1× is slower.';
        const pos = [
            'Top left',
            'Top center',
            'Top right',
            'Bottom left',
            'Bottom center',
            'Bottom right',
        ];
        combo(appearance, 'Banners', pos, s.get_int('banner'), i => s.set_int('banner', i));
        combo(
            appearance,
            'Volume and brightness',
            ['System', ...pos, 'Center left', 'Center', 'Center right'],
            s.get_int('osd'),
            i => s.set_int('osd', i),
        );
        const tools = page('Utilities', 'applications-utilities-symbolic');
        const login = group(tools, 'Sign-in and power');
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
        toggle(
            login,
            'restore-apps',
            'Ask to reopen apps at sign-in',
            'Remember open apps by name and offer to reopen them after a restart or logout. Apps handle their own documents and tabs.',
        );
        const bg = group(
            tools,
            'Flatpak permissions',
            'Uses the same background permission as GNOME Settings. Blocking can interrupt notifications, downloads and sync.',
        );
        toggle(
            bg,
            'block-background',
            'Block background activity',
            'Apply to installed and newly added Flatpaks. Turn this off before uninstalling to restore previous permissions.',
        );
        const status = new Adw.ActionRow({ title: 'Background access' });
        bg.add(status);
        const exceptions = new Adw.ExpanderRow({
            title: 'Allowed apps',
            subtitle: 'Allow selected apps to run after their windows close.',
        });
        bg.add(exceptions);
        s.bind('block-background', exceptions, 'sensitive', Gio.SettingsBindFlags.GET);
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
                const apps = await flatpaks();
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
            for (const id of idsBg.splice(0)) s.disconnect(id);
            return false;
        });
        const awake = group(
            tools,
            'Keep Awake',
            'Choose 15 minutes, 30 minutes, an hour, indefinite or a custom timer in Quick Settings.',
        );
        toggle(
            awake,
            'awake-fullscreen',
            'Full-screen apps',
            'Stay awake while any monitor is in full screen.',
        );
        toggle(
            awake,
            'awake-media',
            'Media playback',
            'Follow players that publish playback status to GNOME.',
        );
        toggle(awake, 'awake-indicator', 'Status icon', 'Show a sun in the top bar while active.');
        const clip = group(
            tools,
            'Clipboard',
            'Use the panel icon to search text and images or insert emoji, kaomoji and symbols. Pinned items stay until you remove them.',
        );
        toggle(
            clip,
            'clipboard',
            'Clipboard history',
            'Saves unencrypted text and images locally. Apps may copy passwords without marking them sensitive. Disabling history keeps saved items.',
        );
        toggle(
            clip,
            'enable-image-support',
            'Capture images',
            'Save copied images and show thumbnails.',
        );
        number(clip, 'max-history-size', 'clipboard', 'History size', 'Unpinned entries', 10, 500, 5);
        const display = page('Displays', 'video-display-symbolic');
        const dg = group(
            display,
            'Display layouts',
            'Choose a layout in Quick Settings to apply it immediately. Select Undo display change to go back.',
        );
        toggle(
            dg,
            'auto-restore',
            'Restore after reconnect',
            'Apply the last layout at sign-in and when an external display connects.',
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
        if (s.get_string('prefs-page') === 'Displays') {
            window.visible_page = display;
            s.set_string('prefs-page', '');
        }
        const touch = page('Touchpad', 'input-touchpad-symbolic');
        if (!GLib.find_program_in_path('wsf')) {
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
            'Requires Wayland Scroll Factor. Disable custom scrolling to restore your previous speeds.',
        );
        toggle(top, 'scroll', 'Custom scrolling', 'Adjust each direction independently.');
        const rules = scrollRules(s);
        const commit = () => s.set_string('scroll-rules', JSON.stringify(rules));
        const apps = Gio.AppInfo.get_all()
            .filter(a => a.should_show() && a.get_id())
            .sort((a, b) => a.get_display_name().localeCompare(b.get_display_name()));
        const names = new Map(
            apps.map(a => [a.get_id().replace(/\.desktop$/, ''), a.get_display_name()]),
        );

        function speeds(id) {
            const base = id === '*';
            const values = (rules[id] ??= [0.3, 1]);
            const g = group(
                touch,
                base ? 'Default' : GLib.markup_escape_text(names.get(id) || id, -1),
                base ? '' : GLib.markup_escape_text(id, -1),
            );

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
                    [...steps.map(v => v + '×'), 'Custom'],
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
                g.add(custom);
            }
            if (!base) {
                const remove = new Gtk.Button({
                    icon_name: 'user-trash-symbolic',
                    tooltip_text: 'Use defaults',
                    css_classes: ['flat'],
                });
                remove.connect('clicked', () => {
                    delete rules[id];
                    commit();
                    touch.remove(g);
                    refreshAdd();
                });
                g.header_suffix = remove;
            }
        }
        speeds('*');
        const addGroup = group(
            touch,
            'App overrides',
            'Apps without an override use the default speeds.',
        );
        const pick = combo(
            addGroup,
            'Application',
            ['Choose an application…', ...apps.map(a => a.get_display_name())],
            0,
            () => refreshAdd(),
        );
        pick.enable_search = true;
        const add = new Adw.ActionRow({ title: 'Add override', activatable: true });
        add.add_suffix(new Gtk.Image({ icon_name: 'list-add-symbolic' }));
        addGroup.add(add);
        function refreshAdd() {
            const id = apps[pick.selected - 1]?.get_id().replace(/\.desktop$/, '');
            add.sensitive = !!id && !rules[id];
            add.subtitle = id && rules[id] ? 'An override already exists.' : '';
        }
        refreshAdd();
        add.connect('activated', () => {
            const id = apps[pick.selected - 1]?.get_id().replace(/\.desktop$/, '');
            if (!id || rules[id]) return;
            rules[id] = [...rules['*']];
            commit();
            speeds(id);
            pick.selected = 0;
        });
        for (const id of Object.keys(rules)) if (id !== '*') speeds(id);

        const ids = [];
        for (const key of ['outputs', 'inputs']) {
            const g = group(
                sound,
                key === 'outputs' ? 'Outputs' : 'Inputs',
                'Turn off a device to hide it from the menu.',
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

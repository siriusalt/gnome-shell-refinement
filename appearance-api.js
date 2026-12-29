// Modified for Shell Refinements in December 2026. Retain selected controls and restore prior UI state.
/**
 * API Library
 *
 * @author     Javad Rahmatzadeh <j.rahmatzadeh@gmail.com>
 * @copyright  2020-2026
 * @license    GPL-3.0-only
 */

const XY_POSITION = {
    TOP_START: 0,
    TOP_CENTER: 1,
    TOP_END: 2,
    BOTTOM_START: 3,
    BOTTOM_CENTER: 4,
    BOTTOM_END: 5,
    CENTER_START: 6,
    CENTER_CENTER: 7,
    CENTER_END: 8,
};

const DASH_ICON_SIZES = [16, 22, 24, 32, 40, 48, 56, 64];

/**
 * API to avoid calling GNOME Shell directly
 * and make all parts compatible with different GNOME Shell versions
 */
export class API {
    #originals = {};

    constructor(dependencies) {
        this._main = dependencies['Main'] || null;
        this._clutter = dependencies['Clutter'] || null;
    }

    close() {
        this.#stopAllOnQuickSettingsPropertyCalls();
    }

    #xyAlignGet(pos) {
        if (XY_POSITION.TOP_START === pos) {
            return [this._clutter.ActorAlign.START, this._clutter.ActorAlign.START];
        }

        if (XY_POSITION.TOP_CENTER === pos) {
            return [this._clutter.ActorAlign.CENTER, this._clutter.ActorAlign.START];
        }

        if (XY_POSITION.TOP_END === pos) {
            return [this._clutter.ActorAlign.END, this._clutter.ActorAlign.START];
        }

        if (XY_POSITION.CENTER_START === pos) {
            return [this._clutter.ActorAlign.START, this._clutter.ActorAlign.CENTER];
        }

        if (XY_POSITION.CENTER_CENTER === pos) {
            return [this._clutter.ActorAlign.CENTER, this._clutter.ActorAlign.CENTER];
        }

        if (XY_POSITION.CENTER_END === pos) {
            return [this._clutter.ActorAlign.END, this._clutter.ActorAlign.CENTER];
        }

        if (XY_POSITION.BOTTOM_START === pos) {
            return [this._clutter.ActorAlign.START, this._clutter.ActorAlign.END];
        }

        if (XY_POSITION.BOTTOM_CENTER === pos) {
            return [this._clutter.ActorAlign.CENTER, this._clutter.ActorAlign.END];
        }

        if (XY_POSITION.BOTTOM_END === pos) {
            return [this._clutter.ActorAlign.END, this._clutter.ActorAlign.END];
        }
    }

    #getAPIClassname(type) {
        return 'shell-refinements-' + type;
    }

    UIStyleClassAdd(classname) {
        this._main.layoutManager.uiGroup.add_style_class_name(classname);
    }

    UIStyleClassRemove(classname) {
        this._main.layoutManager.uiGroup.remove_style_class_name(classname);
    }

    accessibilityMenuShow() {
        const actor = this._main.panel.statusArea.a11y?.container;
        if (actor && this.#originals.access !== undefined) actor.visible = this.#originals.access;
        delete this.#originals.access;
    }

    accessibilityMenuHide() {
        const actor = this._main.panel.statusArea.a11y?.container;
        if (!actor) return;
        this.#originals.access ??= actor.visible;
        actor.hide();
    }

    panelNotificationIconEnable() {
        this.UIStyleClassRemove(this.#getAPIClassname('no-panel-notification-icon'));
    }

    panelNotificationIconDisable() {
        this.UIStyleClassAdd(this.#getAPIClassname('no-panel-notification-icon'));
    }

    dashIconSizeSetDefault() {
        let classnameStarter = this.#getAPIClassname('dash-icon-size');

        DASH_ICON_SIZES.forEach(size => {
            this.UIStyleClassRemove(classnameStarter + size);
        });
    }

    dashIconSizeSet(size) {
        this.dashIconSizeSetDefault();

        if (!DASH_ICON_SIZES.includes(size)) {
            return;
        }

        let classnameStarter = this.#getAPIClassname('dash-icon-size');

        this.UIStyleClassAdd(classnameStarter + size);
    }

    notificationBannerPositionSet(pos) {
        let messageTray = this._main.messageTray;
        let bannerBin = messageTray._bannerBin;

        if (this.#originals['bannerAlignmentX'] === undefined) {
            this.#originals['bannerAlignmentX'] = messageTray.bannerAlignment;
        }

        if (this.#originals['bannerAlignmentY'] === undefined) {
            this.#originals['bannerAlignmentY'] = bannerBin.get_y_align();
        }

        const [x, y] = this.#xyAlignGet(pos);
        messageTray.bannerAlignment = x;
        bannerBin.set_y_align(y);
        if (x === this._clutter.ActorAlign.CENTER)
            bannerBin.remove_style_class_name('shell-refinements-banner');
        else
            bannerBin.add_style_class_name('shell-refinements-banner');
    }

    notificationBannerPositionSetDefault() {
        if (
            this.#originals['bannerAlignmentX'] === undefined ||
            this.#originals['bannerAlignmentY'] === undefined
        ) {
            return;
        }

        let messageTray = this._main.messageTray;
        let bannerBin = messageTray._bannerBin;

        bannerBin.remove_style_class_name('shell-refinements-banner');
        messageTray.bannerAlignment = this.#originals['bannerAlignmentX'];
        bannerBin.set_y_align(this.#originals['bannerAlignmentY']);
    }

    // Track each monitor independently. Never replace GNOME's shared show method.
    #alignments = new WeakMap();
    osdPositionSetDefault() {
        if (this._osdSignal) {
            this._main.layoutManager.disconnect(this._osdSignal);
            this._osdSignal = 0;
        }
        for (const actor of this._main.osdWindowManager._osdWindows) {
            const original = this.#alignments.get(actor);
            if (!original) continue;
            [actor.x_align, actor.y_align] = original;
            actor._hbox.remove_style_class_name('shell-refinements-osd');
            actor._hbox.remove_style_class_name('shell-refinements-osd-top');
        }
        this.#alignments = new WeakMap();
    }
    osdPositionSet(pos) {
        this.osdPositionSetDefault();
        const align = this.#xyAlignGet(pos);
        const update = () => {
            for (const actor of this._main.osdWindowManager._osdWindows) {
                if (!this.#alignments.has(actor))
                    this.#alignments.set(actor, [actor.x_align, actor.y_align]);
                [actor.x_align, actor.y_align] = align;
                if (align[0] !== this._clutter.ActorAlign.CENTER)
                    actor._hbox.add_style_class_name('shell-refinements-osd');
                if (align[1] === this._clutter.ActorAlign.START)
                    actor._hbox.add_style_class_name('shell-refinements-osd-top');
            }
        };
        this._osdSignal = this._main.layoutManager.connect_after('monitors-changed', update);
        update();
    }

    quickSettingsAirplaneModeToggleShow() {
        this.#onQuickSettingsPropertyCall('_rfkill', rfkill => {
            if (this._rfkillToggleShowSignal) {
                rfkill._rfkillToggle.disconnect(this._rfkillToggleShowSignal);
                this._rfkillToggleShowSignal = 0;
            }

            if (this.#originals['rfkilToggleVisibleDefaultStatus'] !== undefined) {
                rfkill._rfkillToggle.visible = this.#originals['rfkilToggleVisibleDefaultStatus'];
                rfkill._sync();
                delete this.#originals['rfkilToggleVisibleDefaultStatus'];
            }
        });
    }

    quickSettingsAirplaneModeToggleHide() {
        this.#onQuickSettingsPropertyCall('_rfkill', rfkill => {
            if (this.#originals['rfkilToggleVisibleDefaultStatus'] === undefined) {
                this.#originals['rfkilToggleVisibleDefaultStatus'] = rfkill._rfkillToggle.visible;
            }

            rfkill._rfkillToggle.hide();
            rfkill._sync();

            if (!this._rfkillToggleShowSignal) {
                this._rfkillToggleShowSignal = rfkill._rfkillToggle.connect('show', () => {
                    rfkill._rfkillToggle.hide();
                    rfkill._sync();
                });
            }
        });
    }

    quickSettingsBacklightToggleShow() {
        this.#onQuickSettingsPropertyCall('_backlight', backlight => {
            let item = backlight.quickSettingsItems[0];

            if (this._backlightToggleShowSignal) {
                item.disconnect(this._backlightToggleShowSignal);
                this._backlightToggleShowSignal = 0;
            }
            if (this.#originals['backlightToggleVisibleDefaultStatus'] !== undefined) {
                item.visible = this.#originals['backlightToggleVisibleDefaultStatus'];
                delete this.#originals['backlightToggleVisibleDefaultStatus'];
            }
        });
    }

    quickSettingsBacklightToggleHide() {
        this.#onQuickSettingsPropertyCall('_backlight', backlight => {
            let item = backlight.quickSettingsItems[0];

            if (this.#originals['backlightToggleVisibleDefaultStatus'] === undefined) {
                this.#originals['backlightToggleVisibleDefaultStatus'] = item.visible;
            }

            item.hide();

            if (!this._backlightToggleShowSignal) {
                this._backlightToggleShowSignal = item.connect('show', () => {
                    item.hide();
                });
            }
        });
    }

    #onQuickSettingsPropertyCall(propertyName, func) {
        const quickSettings = this._main.panel.statusArea.quickSettings;
        const indicators = quickSettings._indicators;

        if (quickSettings[propertyName]) {
            func(quickSettings[propertyName]);
            return;
        }

        if (!this._quickSettingsCallSignals) {
            this._quickSettingsCallSignals = {};
        }

        if (this._quickSettingsCallSignals[propertyName]) {
            indicators.disconnect(this._quickSettingsCallSignals[propertyName]);
        }

        this._quickSettingsCallSignals[propertyName] = indicators.connect('child-added', () => {
            if (!quickSettings[propertyName]) {
                return;
            }

            if (this._quickSettingsCallSignals[propertyName]) {
                indicators.disconnect(this._quickSettingsCallSignals[propertyName]);
                delete this._quickSettingsCallSignals[propertyName]; // ShellRefinements: already disconnected
            }

            func(quickSettings[propertyName]);
        });
    }

    #stopAllOnQuickSettingsPropertyCalls() {
        if (!this._quickSettingsCallSignals) {
            return;
        }

        const indicators = this._main.panel.statusArea.quickSettings._indicators;

        for (let [_name, id] of Object.entries(this._quickSettingsCallSignals)) {
            if (id) {
                indicators.disconnect(id);
            }
        }

        delete this._quickSettingsCallSignals;
    }
}

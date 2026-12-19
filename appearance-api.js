// ShellRefinements adaptation: clear completed Quick Settings signal IDs on disconnect.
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

const SHELL_STATUS = {
    NONE: 0,
    OVERVIEW: 1,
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
        this._overviewControls = dependencies['OverviewControls'] || null;

        this._st = dependencies['St'] || null;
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

    animationSpeedSetDefault() {
        if (this.#originals['StSlowDownFactor'] === undefined) {
            return;
        }

        this._st.Settings.get().slow_down_factor = this.#originals['StSlowDownFactor'];
        delete this.#originals.StSlowDownFactor;
    }

    animationSpeedSet(factor) {
        if (this.#originals['StSlowDownFactor'] === undefined) {
            this.#originals['StSlowDownFactor'] = this._st.Settings.get().slow_down_factor;
        }

        this._st.Settings.get().slow_down_factor = factor;
    }

    startupStatusSet(status) {
        let sessionMode = this._main.sessionMode;
        let layoutManager = this._main.layoutManager;

        if (!layoutManager._startingUp) {
            return;
        }

        if (this.#originals['sessionModeHasOverview'] === undefined) {
            this.#originals['sessionModeHasOverview'] = sessionMode.hasOverview;
            this.#originals.startInOverview = layoutManager.startInOverview;
            this.#originals.state = this._main.overview._overview.controls._stateAdjustment.value;
        }

        let ControlsState = this._overviewControls.ControlsState;
        let Controls = this._main.overview._overview.controls;

        switch (status) {
            case SHELL_STATUS.NONE:
                sessionMode.hasOverview = false;
                layoutManager.startInOverview = false;
                Controls._stateAdjustment.value = ControlsState.HIDDEN;
                break;

            case SHELL_STATUS.OVERVIEW:
            default:
                sessionMode.hasOverview = true;
                layoutManager.startInOverview = true;
                break;
        }

        if (!this._startupCompleteSignal) {
            this._startupCompleteSignal = layoutManager.connect('startup-complete', () => {
                this.startupStatusSetDefault();
            });
        }
    }

    startupStatusSetDefault() {
        if (this.#originals['sessionModeHasOverview'] === undefined) {
            return;
        }

        this._main.sessionMode.hasOverview = this.#originals.sessionModeHasOverview;
        this._main.layoutManager.startInOverview = this.#originals.startInOverview;
        if (this._main.layoutManager._startingUp)
            this._main.overview._overview.controls._stateAdjustment.value = this.#originals.state;
        delete this.#originals.sessionModeHasOverview;
        if (this._startupCompleteSignal) {
            this._main.layoutManager.disconnect(this._startupCompleteSignal);
            this._startupCompleteSignal = 0;
        }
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

        bannerBin.set_y_align(this._clutter.ActorAlign.START);

        if (pos === XY_POSITION.TOP_START) {
            messageTray.bannerAlignment = this._clutter.ActorAlign.START;
            return;
        }

        if (pos === XY_POSITION.TOP_END) {
            messageTray.bannerAlignment = this._clutter.ActorAlign.END;
            return;
        }

        if (pos === XY_POSITION.TOP_CENTER) {
            messageTray.bannerAlignment = this._clutter.ActorAlign.CENTER;
            return;
        }

        // BOTTOM

        bannerBin.set_y_align(this._clutter.ActorAlign.END);

        if (pos === XY_POSITION.BOTTOM_START) {
            messageTray.bannerAlignment = this._clutter.ActorAlign.START;
            return;
        }

        if (pos === XY_POSITION.BOTTOM_END) {
            messageTray.bannerAlignment = this._clutter.ActorAlign.END;
            return;
        }

        if (pos === XY_POSITION.BOTTOM_CENTER) {
            messageTray.bannerAlignment = this._clutter.ActorAlign.CENTER;
            return;
        }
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
            if (original) [actor.x_align, actor.y_align] = original;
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

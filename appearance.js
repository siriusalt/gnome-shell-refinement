/**
 * Extension
 *
 * @author     Javad Rahmatzadeh <j.rahmatzadeh@gmail.com>
 * @copyright  2020-2026
 * @license    GPL-3.0-only
 */

import Clutter from 'gi://Clutter';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as OverviewControls from 'resource:///org/gnome/shell/ui/overviewControls.js';

import { API } from './appearance-api.js';
// ShellRefinements adaptation: activate only the selected appearance changes.
export function appearance(s, clean) {
    const api = new API({ Main, OverviewControls, St, Clutter });
    clean.push(() => api.close());
    function bind(key, apply, reset) {
        clean.push(reset);
        const update = () => apply(s.get_value(key).deepUnpack());
        const id = s.connect('changed::' + key, update);
        clean.push(() => s.disconnect(id));
        update();
    }
    for (const [k, hide, show] of [
        ['hide-access', 'accessibilityMenuHide', 'accessibilityMenuShow'],
        ['hide-airplane', 'quickSettingsAirplaneModeToggleHide', 'quickSettingsAirplaneModeToggleShow'],
        ['hide-backlight', 'quickSettingsBacklightToggleHide', 'quickSettingsBacklightToggleShow'],
        ['hide-bell', 'panelNotificationIconDisable', 'panelNotificationIconEnable'],
    ])
        bind(
            k,
            v => api[v ? hide : show](),
            () => api[show](),
        );
    bind(
        'dash',
        v => (v ? api.dashIconSizeSet(v) : api.dashIconSizeSetDefault()),
        () => api.dashIconSizeSetDefault(),
    );
    bind(
        'banner',
        v => api.notificationBannerPositionSet(v),
        () => api.notificationBannerPositionSetDefault(),
    );
    bind(
        'osd',
        v => (v ? api.osdPositionSet(v - 1) : api.osdPositionSetDefault()),
        () => api.osdPositionSetDefault(),
    );
    bind(
        'desktop-start',
        v => (v ? api.startupStatusSet(0) : api.startupStatusSetDefault()),
        () => api.startupStatusSetDefault(),
    );
    bind(
        'animation',
        v =>
            v === 1
                ? api.animationSpeedSetDefault()
                : api.animationSpeedSet(
                      [0.001, 1, 0.01, 0.2, 0.6, 0.8, 1.3, 1.6, 2.8, 1, 1.1, 1.2, 1.4, 1.5, 2][v],
                  ),
        () => api.animationSpeedSetDefault(),
    );
}

// Only invoked by tests/session.py in a private headless Shell. Measure the
// change in the same compositor's private resident pages, not its total RSS.
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const wait = ms => new Promise(resolve => GLib.timeout_add_once(0, ms, resolve));
function memory() {
    const text = new TextDecoder().decode(GLib.file_get_contents('/proc/self/smaps_rollup')[1]);
    const kb = name => Number(text.match(new RegExp(name + ':\\s+(\\d+)'))[1]);
    return kb('Private_Clean') + kb('Private_Dirty');
}

export async function usage(uuid) {
    if (Main.extensionManager.lookup(uuid)?.state === 1) throw Error('Expected disabled extension');
    // Warm the panel and overview before sampling.
    Main.panel.statusArea.dateMenu.menu.open();
    await wait(450);
    Main.panel.statusArea.dateMenu.menu.close();
    await wait(1800);
    let baseline = 0;
    async function sample(name, n = 12) {
        const values = [];
        for (let i = 0; i < n; ++i) {
            await wait(100);
            values.push(memory() - baseline);
        }
        console.log('USAGE ' + name + ' ' + JSON.stringify(values));
        return values.reduce((a, b) => a + b, 0) / n;
    }
    baseline = await sample('baseline');
    Main.extensionManager.enableExtension(uuid);
    for (let i = 0; i < 100 && Main.extensionManager.lookup(uuid)?.state !== 1; i++) await wait(50);
    const ext = Main.extensionManager.lookup(uuid);
    if (ext?.state !== 1) throw Error('Extension failed to start');
    const s = ext.stateObj.getSettings();
    await wait(900);
    await sample('core');
    s.set_boolean('clipboard', true);
    await wait(850);
    const menu = Main.panel.statusArea[uuid];
    if (menu._entries.length !== 33) throw Error('Missing fixture');
    await sample('idle');
    menu.menu.open();
    await sample('text');
    menu._setActiveTab('images');
    await sample('images');
    menu._scrollView.vadjustment.value = menu._scrollView.vadjustment.upper;
    await sample('scroll');
    menu._setActiveTab('emoji');
    await sample('emoji');
    menu.menu.close();
    await wait(500);
    await sample('closed');
    s.set_int('max-history-size', 500);
    for (let i = 0; i < 470; i++) menu._onTextCopied('sample ' + i + 'x'.repeat(200));
    for (let i = 0; i < 200 && menu._pendingRows; i++) await wait(50);
    if (menu._entries.length !== 503) throw Error('Incorrect stress fixture');
    menu._setActiveTab('text');
    menu.menu.open();
    await sample('stress');
    menu.menu.close();
}

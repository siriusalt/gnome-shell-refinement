// A small window with a chosen app ID that reports the shortcuts it receives.
// With "offer", pressing another key puts text and an image on the clipboard together.
import Gdk from 'gi://Gdk?version=4.0';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
const [id, log, offer] = ARGV;
const app = new Gtk.Application({ application_id: id, flags: 1 << 5 });
app.connect('activate', () => {
    const win = new Gtk.ApplicationWindow({ application: app, title: id });
    const copy = () => {
        const part = (m, b) => Gdk.ContentProvider.new_for_bytes(m, new GLib.Bytes(b));
        win.get_clipboard().set_content(Gdk.ContentProvider.new_union([
            part('image/png', GLib.file_get_contents(offer)[1]),
            part('text/plain;charset=utf-8', new TextEncoder().encode('cell text')),
        ]));
    };
    const keys = new Gtk.EventControllerKey({ propagation_phase: Gtk.PropagationPhase.CAPTURE });
    keys.connect('key-pressed', (_c, key, _code, state) => {
        if (Gdk.keyval_name(key).toLowerCase() === 'v')
            GLib.file_set_contents(log, `${state & 4 ? 'Ctrl+' : ''}${state & 1 ? 'Shift+' : ''}V`);
        else if (offer) copy();
        return false;
    });
    win.add_controller(keys);
    win.present();
});
app.run([]);

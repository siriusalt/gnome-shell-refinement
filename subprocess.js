// Run fixed argument vectors without a shell. Wait for exit even on cancellation,
// so a stopped screenshot clone cannot recreate a temporary file after cleanup.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

export async function runHelper(argv, cancellable, capture = false) {
    if (cancellable?.is_cancelled()) throw Error('Helper cancelled');
    const output = capture ? Gio.SubprocessFlags.STDOUT_PIPE : Gio.SubprocessFlags.STDOUT_SILENCE;
    const child = Gio.Subprocess.new(argv, output | Gio.SubprocessFlags.STDERR_SILENCE);
    let timeout = 0;
    function stop() {
        if (timeout) GLib.Source.remove(timeout);
        timeout = 0;
        child.force_exit();
    }
    // Reads and temporary copies are disposable. WSF writes must finish in
    // order, including the final restoration after the extension is disabled.
    if (cancellable) {
        timeout = GLib.timeout_add_once(GLib.PRIORITY_DEFAULT, 10000, () => {
            timeout = 0;
            stop();
        });
    }
    const id = cancellable?.connect(stop);
    try {
        return await new Promise((resolve, reject) => {
            child.communicate_utf8_async(null, null, (process, result) => {
                try {
                    const [, stdout] = process.communicate_utf8_finish(result);
                    if (!process.get_successful()) throw Error(GLib.path_get_basename(argv[0]) + ' failed');
                    resolve(stdout);
                } catch (error) {
                    reject(error);
                }
            });
        });
    } finally {
        if (id) cancellable.disconnect(id);
        if (timeout) GLib.Source.remove(timeout);
    }
}

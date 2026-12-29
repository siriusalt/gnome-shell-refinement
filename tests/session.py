"""Start one isolated headless GNOME Shell and run a part of the driver in it."""
import os, shutil, socket, subprocess, sys, threading, time

here, work, part = sys.argv[1:4]
UUID = 'shell-refinements@shell-refinements'
dirs = {k: f'{work}/{k}' for k in ('home', 'config', 'data', 'cache', 'state', 'run', 'bin')}
for d in dirs.values():
    os.makedirs(d, mode=0o700)
if part == 'desktop':
    apps = dirs['data'] + '/applications'
    os.makedirs(apps)
    for i in range(55):
        with open(f'{apps}/sr-{i}.desktop', 'w') as f:
            f.write(f'[Desktop Entry]\nType=Application\nName=Sample {i}\nExec=/bin/true\n')
if part in ('usage', 'previews'):
    import json
    import gi
    gi.require_version('GdkPixbuf', '2.0')
    from gi.repository import GdkPixbuf
    folder = dirs['data'] + '/' + UUID
    os.makedirs(folder + '/images')
    entries = []
    for i in range(33):
        row = dict(id=f'2-{i}', timestamp=1700000000000-i*60000, pinned=i in (9, 10, 11))
        if i < 8:
            width, height = [(1920, 1080), (720, 1280), (1200, 900)][i % 3]
            path = f"{folder}/images/2-{i}.png"
            pixbuf = GdkPixbuf.Pixbuf.new(GdkPixbuf.Colorspace.RGB, False, 8, width, height)
            pixbuf.fill(0x5577aaff + i * 0x10000000)
            # Four corner markers make any cropping visible in the test capture.
            edge = min(width, height) // 6
            for x in [0, width-edge]:
                for y in [0, height-edge]:
                    pixbuf.new_subpixbuf(x, y, edge, edge).fill(0xfce58aff)
            pixbuf.savev(path, 'png', [], [])
            row.update(type='image', imagePath=path, mimeType='image/png', width=width, height=height)
        else:
            row.update(type='text', text=str(i) + 'x' * 1000)
        if part == 'previews' and i == 2:
            # One legacy image does not have dimensions in history.json.
            del row['width'], row['height']
        entries.append(row)
    del pixbuf
    with open(folder + '/history.json', 'w') as f:
        json.dump(entries, f)
with open(dirs['config'] + '/user-dirs.dirs', 'w') as f:
    f.write('XDG_PICTURES_DIR="$HOME/Pictures"\n')
extensions = dirs['data'] + '/gnome-shell/extensions'
# Exercise the exact files shipped by build.sh in a private session.
import zipfile
with zipfile.ZipFile(f'{here}/../{UUID}.shell-extension.zip') as package:
    package.extractall(f'{extensions}/{UUID}')
subprocess.run(['glib-compile-schemas', '--strict', f'{extensions}/{UUID}/schemas'], check=True)
shutil.copytree(here + '/driver@test', extensions + '/driver@test')
shutil.copy(here + '/fake-wsf', dirs['bin'] + '/wsf')
os.chmod(dirs['bin'] + '/wsf', 0o700)

with open(work + '/bus.conf', 'w') as f:
    f.write('<busconfig><type>session</type><listen>unix:tmpdir=/tmp</listen>'
            '<policy context="default"><allow send_destination="*" eavesdrop="true"/>'
            '<allow eavesdrop="true"/><allow own="*"/></policy></busconfig>')

env = {k: v for k, v in os.environ.items()
       if k not in ('WAYLAND_DISPLAY', 'DISPLAY') and not k.startswith('XDG_SESSION')}
env.update(HOME=dirs['home'], XDG_CONFIG_HOME=dirs['config'], XDG_DATA_HOME=dirs['data'],
           XDG_CACHE_HOME=dirs['cache'], XDG_STATE_HOME=dirs['state'], XDG_RUNTIME_DIR=dirs['run'],
           PATH=dirs['bin'] + ':' + env['PATH'], GSETTINGS_BACKEND='keyfile',
           SR_PART=part, SR_TESTS=here, SR_WSF=work + '/wsf.log')


def bus(name):
    path = f"{dirs['run']}/{name}"
    s = socket.socket(socket.AF_UNIX)
    s.bind(path)
    s.listen(64)
    pid = os.fork()
    if pid == 0:
        os.dup2(s.fileno(), 3)
        os.set_inheritable(3, True)
        env.update(LISTEN_PID=str(os.getpid()), LISTEN_FDS='1')
        os.execvpe('dbus-broker-launch', ['dbus-broker-launch', '--scope', 'user',
                                          '--config-file', work + '/bus.conf'], env)
    return pid, 'unix:path=' + path


# One private bus stands in for both the session and the system bus.
pid, address = bus('bus')
env.update(DBUS_SESSION_BUS_ADDRESS=address, DBUS_SYSTEM_BUS_ADDRESS=address)
time.sleep(0.5)
try:
    enabled = ['driver@test'] if part == 'usage' else [UUID, 'driver@test']
    for key, value in (('enabled-extensions', str(enabled)),
                       ('welcome-dialog-last-shown-version', "'99'")):
        subprocess.run(['gsettings', 'set', 'org.gnome.shell', key, value], env=env)
    if part.startswith('gesture'):
        env['SR_SWIPES'] = work + '/swipes'
        os.mkfifo(env['SR_SWIPES'], 0o600)
        subprocess.run(['cc', '-shared', '-fPIC', '-o', work + '/swipe.so', here + '/swipe-input.c'], check=True)
        env['LD_PRELOAD'] = work + '/swipe.so'
    shell = subprocess.Popen(['gnome-shell', '--headless', '--wayland', '--no-x11',
                              '--virtual-monitor', '1600x900'], env=env,
                             stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    timer = threading.Timer(70, shell.terminate)
    timer.start()
    for line in shell.stdout:
        print(line, end='', flush=True)
        if 'INFO finished' in line:
            shell.terminate()
    shell.wait()
    timer.cancel()
finally:
    os.kill(pid, 15)

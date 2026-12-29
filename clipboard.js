// Modified for Shell Refinements, December 2026: storage, pin recovery,
// screenshot previews, offline picker, preferences and terminal paste.
/* clipboard.js — Clipboard History
 *
 * SPDX-FileCopyrightText: 2025 Manouchehr Ghalevand
 * SPDX-License-Identifier: GPL-2.0-or-later
 *
 * Clipboard and character picker for GNOME Shell.
 *
 * Layout of this file:
 *   ClipboardWatcher          Listens for clipboard owner changes; no polling
 *   HistoryStore              In-memory history plus async persistence to disk
 *   ShellRefinementsHistoryItem               A single popup menu row (text or image)
 *   ShellRefinementsClipboardIndicator Panel button and menu (list, search, pin, delete)
 *   Extension (default)       enable()/disable(), keybinding and paste handling
 *
 * One architectural constraint drives much of the code below: GJS is single
 * threaded and shares that thread with the whole Mutter compositor. No
 * expensive or blocking work — disk reads and writes, image decoding — may
 * therefore run synchronously, and the asynchronous variants of the Gio and
 * GdkPixbuf APIs (the _async/_finish pairs) are used throughout.
 */

import { runHelper } from './subprocess.js';
import { EmojiPicker } from './emoji.js';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import GdkPixbuf from 'gi://GdkPixbuf';
import Meta from 'gi://Meta';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';
import { dgettext } from 'gettext';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as Signals from 'resource:///org/gnome/shell/misc/signals.js';

// ----------------------------------------------------------------------
// Constants
// ----------------------------------------------------------------------

// Many applications change the clipboard owner several times for a single
// Ctrl+C — once for text/plain and again for a rich format, for instance.
// This window coalesces such bursts of owner-changed events.
const CLIPBOARD_DEBOUNCE_MS = 50;

// After the extension itself puts content on the clipboard, in order to
// paste a history entry, the owner-changed event caused by that write is
// ignored for this long, so the entry is not recorded again as a new copy.
const SELF_WRITE_GUARD_MS = 400;

// Delay between closing the menu and synthesising Ctrl+V, which gives
// keyboard focus time to return to the previously focused window. Some
// applications — Electron and Java ones especially — are slower to take
// focus back; raise this value if pastes occasionally land too early.
const PASTE_DELAY_MS = 250;

// Bound per-item memory use. Oversized selections stay on the system clipboard.
const MAX_TEXT_LENGTH = 128 * 1024;
const MAX_IMAGE_BYTES = 16 * 1024 * 1024;

const MAX_PREVIEW_CHARS = 400;
const PREVIEW_WIDTH = 144;
const PREVIEW_HEIGHT = 81;

const IMAGE_MIME_TYPES = ['image/png', 'image/jpeg', 'image/tiff', 'image/bmp'];

// An established convention across the GNOME and KDE ecosystems: password
// managers such as KeePassXC, Bitwarden and KWallet advertise this MIME type
// to mark clipboard content as sensitive, so that clipboard managers know not
// to record it.
const SENSITIVE_MIME_TYPES = ['x-kde-passwordManagerHint'];

const TEXT_MIME_TYPES = ['text/plain;charset=utf-8', 'UTF8_STRING', 'text/plain', 'STRING'];

// Terminals reserve Ctrl+V, so text is pasted there with Ctrl+Shift+V by default.
// Matched against the app ID and window class, in lower case.
const TERMINALS = new Set([
    'app.devsuite.ptyxis',
    'org.gnome.ptyxis',
    'org.gnome.ptyxis.devel',
    'org.gnome.console',
    'org.gnome.terminal',
    'gnome-terminal-server',
    'com.raggesilver.blackbox',
    'com.gexperts.tilix',
    'com.mitchellh.ghostty',
    'com.system76.cosmicterm',
    'dev.warp.warp',
    'io.elementary.terminal',
    'org.kde.konsole',
    'org.kde.yakuake',
    'org.wezfurlong.wezterm',
    'alacritty',
    'foot',
    'footclient',
    'guake',
    'kitty',
    'konsole',
    'lxterminal',
    'mate-terminal',
    'qterminal',
    'terminator',
    'tilda',
    'tilix',
    'xfce4-terminal',
    'yakuake',
]);

const VERTICAL_BOX = { orientation: Clutter.Orientation.VERTICAL };

// Text emoticons for the Kaomoji tab, mirroring the section that sits below
// the emoji in the Windows Win+. panel. These strings are considerably
// longer, so they are not laid out on a fixed-width grid; see
// _buildKaomojiPage.
const KAOMOJI_LIST = [
    '¯\\_(ツ)_/¯',
    '(╯°□°)╯︵ ┻━┻',
    '┬─┬ノ( º _ ºノ)',
    '(ノ°益°)ノ',
    '(⌐■_■)',
    '(◕‿◕)',
    '(¬‿¬)',
    '(≧◡≦)',
    'ಠ_ಠ',
    'ಠ‿ಠ',
    '(⊙_⊙)',
    '(¬_¬)',
    '(-_-)',
    '(^_^)',
    '(T_T)',
    '(;_;)',
    '(ಥ_ಥ)',
    '(◔_◔)',
    '٩(◕‿◕)۶',
    '(*≧ω≦*)',
    '(´・ω・`)',
    '(╥﹏╥)',
    '(-_-)zzz',
    '＼(^o^)／',
    '٩(^‿^)۶',
    '(∩｀-´)⊃━☆ﾟ.*',
    '(☞ﾟヮﾟ)☞',
    "(ง'̀-'́)ง",
    '凸(-_-)凸',
    'ヽ(´▽`)/',
    '(≖_≖ )',
    '٩(-_-)۶',
    '(づ｡◕‿‿◕｡)づ',
    'o(*////▽////*)q',
    '(っ˘̩╭╮˘̩)っ',
];

// Symbols for the Symbols tab, mirroring the equivalent sub-tab of the
// Windows Win+. panel.
const SYMBOL_CATEGORIES = [
    {
        name: 'Arrows',
        emojis: [
            '←',
            '→',
            '↑',
            '↓',
            '↔',
            '↕',
            '⇐',
            '⇒',
            '⇑',
            '⇓',
            '⇔',
            '⇕',
            '↖',
            '↗',
            '↘',
            '↙',
            '➜',
            '➔',
            '➤',
            '↩',
            '↪',
        ],
    },
    {
        name: 'Math',
        emojis: [
            '±',
            '×',
            '÷',
            '=',
            '≠',
            '≈',
            '≤',
            '≥',
            '∞',
            '√',
            '∑',
            '∏',
            '∫',
            '∂',
            '∆',
            'π',
            'µ',
            '²',
            '³',
            '½',
            '¼',
            '¾',
            '%',
            '‰',
        ],
    },
    {
        name: 'Currency',
        emojis: ['$', '€', '£', '¥', '₩', '₹', '₽', '¢', '₺', '₴', '₦', '฿'],
    },
    {
        name: 'Punctuation',
        emojis: [
            '©',
            '®',
            '™',
            '§',
            '¶',
            '†',
            '‡',
            '•',
            '…',
            '‹',
            '›',
            '«',
            '»',
            '“',
            '”',
            '‘',
            '’',
            '–',
            '—',
            '°',
            '′',
            '″',
        ],
    },
    {
        name: 'Shapes & Misc',
        emojis: [
            '★',
            '☆',
            '♠',
            '♣',
            '♥',
            '♦',
            '●',
            '○',
            '■',
            '□',
            '▲',
            '△',
            '▶',
            '◀',
            '✓',
            '✗',
            '✔',
            '✘',
            '♪',
            '♫',
            '☂',
            '☀',
            '☁',
            '☃',
            '⚡',
            '☎',
            '✉',
            '⌘',
            '⌥',
            '⌫',
        ],
    },
];

// ----------------------------------------------------------------------
const CHAR_NAMES = {
    '←': 'leftwards arrow',
    '→': 'rightwards arrow',
    '↑': 'upwards arrow',
    '↓': 'downwards arrow',
    '↔': 'left right arrow',
    '↕': 'up down arrow',
    '⇐': 'leftwards double arrow',
    '⇒': 'rightwards double arrow',
    '⇑': 'upwards double arrow',
    '⇓': 'downwards double arrow',
    '⇔': 'left right double arrow',
    '⇕': 'up down double arrow',
    '↖': 'north west arrow',
    '↗': 'north east arrow',
    '↘': 'south east arrow',
    '↙': 'south west arrow',
    '➜': 'heavy round-tipped rightwards arrow',
    '➔': 'heavy wide-headed rightwards arrow',
    '➤': 'black rightwards arrowhead',
    '↩': 'leftwards arrow with hook',
    '↪': 'rightwards arrow with hook',
    '±': 'plus-minus sign',
    '×': 'multiplication sign',
    '÷': 'division sign',
    '=': 'equals sign',
    '≠': 'not equal to',
    '≈': 'almost equal to',
    '≤': 'less-than or equal to',
    '≥': 'greater-than or equal to',
    '∞': 'infinity',
    '√': 'square root',
    '∑': 'n-ary summation',
    '∏': 'n-ary product',
    '∫': 'integral',
    '∂': 'partial differential',
    '∆': 'increment',
    π: 'greek small letter pi',
    µ: 'micro sign',
    '²': 'superscript two',
    '³': 'superscript three',
    '½': 'vulgar fraction one half',
    '¼': 'vulgar fraction one quarter',
    '¾': 'vulgar fraction three quarters',
    '%': 'percent sign',
    '‰': 'per mille sign',
    $: 'dollar sign',
    '€': 'euro sign',
    '£': 'pound sign',
    '¥': 'yen sign',
    '₩': 'won sign',
    '₹': 'indian rupee sign',
    '₽': 'ruble sign',
    '¢': 'cent sign',
    '₺': 'turkish lira sign',
    '₴': 'hryvnia sign',
    '₦': 'naira sign',
    '฿': 'thai currency symbol baht',
    '©': 'copyright sign',
    '®': 'registered sign',
    '™': 'trade mark sign',
    '§': 'section sign',
    '¶': 'pilcrow sign',
    '†': 'dagger',
    '‡': 'double dagger',
    '•': 'bullet',
    '…': 'horizontal ellipsis',
    '‹': 'single left-pointing angle quotation mark',
    '›': 'single right-pointing angle quotation mark',
    '«': 'left-pointing double angle quotation mark',
    '»': 'right-pointing double angle quotation mark',
    '“': 'left double quotation mark',
    '”': 'right double quotation mark',
    '‘': 'left single quotation mark',
    '’': 'right single quotation mark',
    '–': 'en dash',
    '—': 'em dash',
    '°': 'degree sign',
    '′': 'prime',
    '″': 'double prime',
    '★': 'black star',
    '☆': 'white star',
    '♠': 'black spade suit',
    '♣': 'black club suit',
    '♥': 'black heart suit',
    '♦': 'black diamond suit',
    '●': 'black circle',
    '○': 'white circle',
    '■': 'black square',
    '□': 'white square',
    '▲': 'black up-pointing triangle',
    '△': 'white up-pointing triangle',
    '▶': 'black right-pointing triangle',
    '◀': 'black left-pointing triangle',
    '✓': 'check mark check tick',
    '✗': 'ballot x',
    '✔': 'heavy check mark check tick',
    '✘': 'heavy ballot x',
    '♪': 'eighth note',
    '♫': 'beamed eighth notes',
    '☂': 'umbrella',
    '☀': 'black sun with rays',
    '☁': 'cloud',
    '☃': 'snowman',
    '⚡': 'high voltage sign',
    '☎': 'black telephone',
    '✉': 'envelope',
    '⌘': 'place of interest sign',
    '⌥': 'option key',
    '⌫': 'erase to the left',
};
const FACES = [
    'shrug',
    'table flip angry',
    'table reset',
    'angry',
    'cool sunglasses',
    'happy smile',
    'smirk',
    'happy',
    'disapproval',
    'smile',
    'surprise',
    'suspicious',
    'tired',
    'happy smile',
    'cry sad',
    'cry sad',
    'cry sad',
    'eyes',
    'cheer happy',
    'happy',
    'sad',
    'cry sad',
    'sleep',
    'celebrate happy',
    'happy',
    'magic sparkle',
    'point',
    'fight',
    'angry',
    'happy wave',
    'smirk',
    'dance',
    'hug',
    'blush shy',
    'hug sad',
];
// Standalone helpers
// ----------------------------------------------------------------------

/** Determines text direction (RTL or LTR) from the content of the string
 * itself, rather than from the fixed direction of the user interface. */
function imageTime(timestamp, duplicate = false, now = new Date()) {
    const date = new Date(timestamp);
    if (!Number.isFinite(date.getTime())) return 'Copied image';
    const pad = n => String(n).padStart(2, '0');
    const today = date.toDateString() === now.toDateString();
    const time = pad(date.getHours()) + ':' + pad(date.getMinutes());
    if (today) return duplicate ? time + ':' + pad(date.getSeconds()) : time;
    const day = date.getDate();
    const suffix = day >= 11 && day <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[day % 10] ?? 'th');
    const month = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')[date.getMonth()];
    return day + suffix + ' ' + month + ', ' + time + ':' + pad(date.getSeconds());
}

function detectTextDirection(text) {
    const baseDir = Pango.find_base_dir(text, -1);
    const isRtl = baseDir === Pango.Direction.RTL || baseDir === Pango.Direction.WEAK_RTL;
    return isRtl ? Clutter.TextDirection.RTL : Clutter.TextDirection.LTR;
}

/** Condenses text for display in a single row: one line, bounded length. */
function makePreviewText(text) {
    let preview = text.replace(/\s+/g, ' ').trim();
    if (preview.length > MAX_PREVIEW_CHARS) preview = `${preview.slice(0, MAX_PREVIEW_CHARS)}…`;
    return preview;
}

/** The single logging call site for the extension. Only failures the user
 * may need to act on are reported here; recoverable conditions, such as a
 * cached image the user has since deleted, are handled without logging. */
function reportError(message, error) {
    console.error(`Clipboard History: ${message}: ${error.message}`);
}

/** True for the error an async operation raises when the store's cancellable
 * is cancelled during teardown, which is expected rather than a failure. The
 * instanceof guard matters because some of the try blocks below also cover
 * non-GLib calls, whose errors have no matches() method. */
function isCancelled(error) {
    return error instanceof GLib.Error && error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED);
}

let _idCounter = 0;
function nextId() {
    _idCounter += 1;
    return `${Date.now()}-${_idCounter}`;
}

// ----------------------------------------------------------------------
// ClipboardWatcher
// ----------------------------------------------------------------------
//
// Listens for the 'owner-changed' signal on global.display.get_selection(),
// which is emitted whenever ownership of a selection changes and so requires
// no polling. Only SELECTION_CLIPBOARD is of interest here — ordinary
// copy and paste, not the PRIMARY mouse selection.

class ClipboardWatcher extends Signals.EventEmitter {
    constructor(enableImages) {
        super();

        this.enableImages = enableImages;

        this._clipboard = St.Clipboard.get_default();
        this._selection = global.display.get_selection();
        this._debounceId = null;
        this.revision = 0;
        this._guardUntil = 0; // Events are ignored until this GLib.get_monotonic_time() value

        this._ownerChangedId = this._selection.connect('owner-changed', (selection, selectionType) =>
            this._onOwnerChanged(selectionType),
        );
    }

    /** Called immediately before the extension writes to the clipboard, so
     * that the owner-changed event caused by that write is ignored. */
    _suppressNextChange() {
        this._guardUntil = GLib.get_monotonic_time() + SELF_WRITE_GUARD_MS * 1000;
    }

    setText(text) {
        this._suppressNextChange();
        this._clipboard.set_text(St.ClipboardType.CLIPBOARD, text);
    }

    setImage(bytes, mimeType) {
        this._suppressNextChange();
        this._clipboard.set_content(St.ClipboardType.CLIPBOARD, mimeType, bytes);
    }

    _onOwnerChanged(selectionType) {
        if (selectionType !== Meta.SelectionType.SELECTION_CLIPBOARD) return;

        this.revision++;

        // Debounce: coalesce a burst of consecutive events into one timer.
        if (this._debounceId) {
            GLib.Source.remove(this._debounceId);
            this._debounceId = null;
        }

        if (GLib.get_monotonic_time() < this._guardUntil) return;
        this._debounceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, CLIPBOARD_DEBOUNCE_MS, () => {
            this._debounceId = null;
            this._readClipboard();
            return GLib.SOURCE_REMOVE;
        });
    }

    _readClipboard() {
        const revision = this.revision;
        const mimeTypes = this._clipboard.get_mimetypes(St.ClipboardType.CLIPBOARD);
        if (mimeTypes.length === 0) return;

        if (SENSITIVE_MIME_TYPES.some(m => mimeTypes.includes(m))) return; // Sensitive content, e.g. from a password manager: do not store

        if (this.enableImages) {
            const imageMime = IMAGE_MIME_TYPES.find(m => mimeTypes.includes(m));
            if (imageMime) {
                this._clipboard.get_content(
                    St.ClipboardType.CLIPBOARD,
                    imageMime,
                    (clipboard, bytes) => {
                        if (
                            this.enableImages &&
                            revision === this.revision &&
                            bytes?.get_size() > 0 &&
                            bytes.get_size() <= MAX_IMAGE_BYTES
                        ) {
                            // St lends the buffer only for this callback. Keep an owned
                            // reference while screenshot matching and saving run asynchronously.
                            this.emit('image-copied', bytes.ref(), imageMime);
                        }
                    },
                );
                // Spreadsheets and similar apps offer a picture of copied text. Keep both.
                if (!TEXT_MIME_TYPES.some(m => mimeTypes.includes(m))) return;
            }
        }

        this._clipboard.get_text(St.ClipboardType.CLIPBOARD, (clipboard, text) => {
            if (revision === this.revision && text && text.length <= MAX_TEXT_LENGTH)
                this.emit('text-copied', text);
        });
    }

    destroy() {
        this.revision++;
        if (this._debounceId) {
            GLib.Source.remove(this._debounceId);
            this._debounceId = null;
        }
        if (this._ownerChangedId) {
            this._selection.disconnect(this._ownerChangedId);
            this._ownerChangedId = null;
        }
    }
}

// ----------------------------------------------------------------------
// HistoryStore — persists the history to disk, entirely asynchronously
// ----------------------------------------------------------------------
//
// Only lightweight metadata — text, image path, timestamp, pinned flag — is
// kept in a single JSON file. The image bytes themselves live in separate
// PNG files, which keeps the index file small.

// Saves finish even after the store is destroyed, so locking the screen cannot
// drop them. A new store waits for the previous one before it reads the index.
let lastWrite = null;

const missing = error =>
    error instanceof GLib.Error && error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND);

function readFile(path, cancellable) {
    return new Promise((resolve, reject) =>
        Gio.File.new_for_path(path).load_bytes_async(cancellable, (file, result) => {
            try {
                resolve(file.load_bytes_finish(result)[0]);
            } catch (e) {
                reject(e);
            }
        }),
    );
}

function writeFile(path, bytes, cancellable = null) {
    return new Promise((resolve, reject) =>
        Gio.File.new_for_path(path).replace_contents_bytes_async(
            bytes,
            null,
            false,
            Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION,
            cancellable,
            (file, result) => {
                try {
                    file.replace_contents_finish(result);
                    resolve();
                } catch (e) {
                    reject(e);
                }
            },
        ),
    );
}

class HistoryStore {
    constructor(uuid) {
        this._dir = GLib.build_filenamev([GLib.get_user_data_dir(), uuid]);
        this._imagesDir = GLib.build_filenamev([this._dir, 'images']);
        this._indexPath = GLib.build_filenamev([this._dir, 'history.json']);
        this._backupPath = GLib.build_filenamev([this._dir, 'history.backup.json']);
        // Releases before December 2026 kept the history in the cache directory.
        this._oldDir = GLib.build_filenamev([GLib.get_user_cache_dir(), uuid]);
        // Set when the saved history could not be read: nothing may replace it.
        this._blocked = false;
        // Shared by the reads and image writes the store starts. A fresh store — and
        // so a fresh cancellable — is built on every enable().
        this.cancellable = new Gio.Cancellable();
        this._ensureDirs();
    }

    _ensureDirs() {
        // Restrict existing directories as well as new ones, including older files inside.
        for (const dir of [this._dir, this._imagesDir]) {
            if (
                GLib.file_test(dir, GLib.FileTest.IS_SYMLINK) ||
                GLib.mkdir_with_parents(dir, 0o700) !== 0 ||
                GLib.chmod(dir, 0o700) !== 0
            )
                throw Error('Cannot secure clipboard data directory');
        }
    }

    _validEntry(entry, imagesDir) {
        if (
            !entry ||
            typeof entry.id !== 'string' ||
            !/^\d+-\d+$/.test(entry.id) ||
            !Number.isFinite(entry.timestamp) ||
            typeof entry.pinned !== 'boolean'
        )
            return false;
        if (entry.type === 'text')
            return typeof entry.text === 'string' && entry.text.length <= MAX_TEXT_LENGTH;
        if (entry.type !== 'image' || !IMAGE_MIME_TYPES.includes(entry.mimeType ?? 'image/png'))
            return false;
        const path = GLib.build_filenamev([imagesDir, entry.id + '.png']);
        return entry.imagePath === path && !GLib.file_test(path, GLib.FileTest.IS_SYMLINK);
    }

    /** Returns null when the file does not exist. Any other read error throws. */
    async _readIndex(path, imagesDir) {
        let bytes;
        try {
            bytes = await readFile(path, this.cancellable);
        } catch (e) {
            if (missing(e)) return null;
            throw e;
        }
        let list = null;
        try {
            list = JSON.parse(new TextDecoder().decode(bytes.toArray()));
        } catch {}
        if (!Array.isArray(list)) return { bytes, entries: [], unreadable: true, damaged: true };
        const seen = new Set();
        const entries = list.filter(e => {
            if (!this._validEntry(e, imagesDir) || seen.has(e.id)) return false;
            seen.add(e.id);
            return true;
        });
        return { bytes, entries, unreadable: false, damaged: entries.length !== list.length };
    }

    /** Resolves to {entries, changed, notice}. changed asks the caller to save. */
    async load() {
        await lastWrite;
        try {
            const index = await this._readIndex(this._indexPath, this._imagesDir);
            if (index && !index.damaged) {
                this._saved = index.bytes;
                return { entries: index.entries, changed: false };
            }
            if (index) {
                // Keep the damaged file. Only then may a new index take its place.
                const copy = 'history.damaged-' + Date.now() + '.json';
                await writeFile(GLib.build_filenamev([this._dir, copy]), index.bytes);
            }
            const backup = await this._readIndex(this._backupPath, this._imagesDir);
            if ((!index || index.unreadable) && backup && !backup.unreadable)
                return {
                    entries: backup.entries,
                    changed: true,
                    notice: 'The history file was damaged. Restored the previous version.',
                };
            if (index) {
                // A valid JSON array can still contain a broken row. Keep the
                // readable rows and recover missing pins from the last backup.
                const ids = new Set(index.entries.map(entry => entry.id));
                const pins = backup?.entries.filter(entry => entry.pinned && !ids.has(entry.id)) ?? [];
                return {
                    entries: [...index.entries, ...pins],
                    changed: true,
                    notice: 'Some of the history could not be read. The damaged file was kept.',
                };
            }
            return await this._importOld();
        } catch (e) {
            this._blocked = true;
            throw e;
        }
    }

    /** Copies the history out of the cache directory. The original stays untouched. */
    async _importOld() {
        const oldImages = GLib.build_filenamev([this._oldDir, 'images']);
        const old = await this._readIndex(
            GLib.build_filenamev([this._oldDir, 'history.json']),
            oldImages,
        );
        if (!old) return { entries: [], changed: false };
        const entries = [];
        for (const entry of old.entries) {
            if (entry.type === 'image') {
                const path = GLib.build_filenamev([this._imagesDir, entry.id + '.png']);
                try {
                    await writeFile(path, await readFile(entry.imagePath, this.cancellable));
                } catch (e) {
                    if (missing(e)) continue;
                    throw e;
                }
                entry.imagePath = path;
            }
            entries.push(entry);
        }
        return {
            entries,
            changed: true,
            notice: old.damaged ? 'Some of the old history could not be read. It was left in place.' : '',
        };
    }

    /** Mirror pin changes and explicit removals in both copies immediately. */
    saveIndexAsync(entries, mirror = false) {
        if (this._blocked) return;
        // Coalesce writes so a slower old snapshot cannot replace a newer one.
        this._queued = entries;
        this._mirror ||= mirror;
        if (this._saving) return;
        this._saving = true;
        const write = Promise.resolve(lastWrite).then(() => this._flush());
        lastWrite = write;
        write.then(() => {
            if (lastWrite === write) lastWrite = null;
        });
    }

    async _flush() {
        while (this._queued) {
            const bytes = new GLib.Bytes(new TextEncoder().encode(JSON.stringify(this._queued)));
            const mirror = this._mirror;
            this._queued = null;
            this._mirror = false;
            try {
                await writeFile(this._indexPath, bytes);
                // First import and pin changes need a recoverable backup immediately.
                const backup = mirror || !this._saved ? bytes : this._saved;
                this._saved = bytes;
                await writeFile(this._backupPath, backup);
            } catch (e) {
                reportError('could not save history', e);
            }
        }
        this._saving = false;
    }

    async _cloneScreenshot(path, bytes, copiedAt) {
        const cp = GLib.find_program_in_path('cp');
        if (!cp) return false;
        const pictures = GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_PICTURES) ??
            GLib.get_home_dir();
        const dir = GLib.build_filenamev([pictures, dgettext('gnome-shell', 'Screenshots')]);
        const template = dgettext('gnome-shell', 'Screenshot From %s');
        const temp = path + '.' + GLib.uuid_string_random();
        try {
            // GNOME saves the same PNG to disk just after offering it to the clipboard.
            // Match recent names only, including GNOME's same-second collision suffixes.
            for (const offset of [0, -1, 1, -2]) {
                const stamp = GLib.DateTime.new_from_unix_local(Math.floor(copiedAt / 1000) + offset);
                const name = template.replace('%s', stamp.format('%Y-%m-%d %H-%M-%S'));
                for (let i = 0; i < 4; i++) {
                    if (this.cancellable.is_cancelled()) return false;
                    const source = GLib.build_filenamev([dir, name + (i ? '-' + i : '') + '.png']);
                    const file = Gio.File.new_for_path(source);
                    const info = await new Promise((resolve, reject) =>
                        file.query_info_async('standard::type,standard::size',
                            Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, GLib.PRIORITY_DEFAULT,
                            this.cancellable, (f, res) => {
                                try {
                                    resolve(f.query_info_finish(res));
                                } catch (error) {
                                    if (missing(error)) resolve(null);
                                    else reject(error);
                                }
                            }));
                    if (!info) break;
                    if (info.get_file_type() !== Gio.FileType.REGULAR ||
                        info.get_size() !== bytes.get_size()) continue;
                    await runHelper([cp, '--reflink=always', '--', source, temp], this.cancellable);
                    if (this.cancellable.is_cancelled()) return false;
                    // Verify the private clone itself so edits or replacement of the
                    // source during matching cannot put different bytes in history.
                    if (GLib.chmod(temp, 0o600) !== 0) return false;
                    const snapshot = await readFile(temp, this.cancellable);
                    if (this.cancellable.is_cancelled()) return false;
                    if (snapshot.equal(bytes)) return GLib.rename(temp, path) === 0;
                    GLib.unlink(temp);
                }
            }
        } catch {
            // Unsupported filesystems, missing tools, and disappearing screenshots
            // all fall back to writing the original clipboard bytes.
        } finally {
            GLib.unlink(temp);
        }
        return false;
    }

    async saveImageAsync(id, bytes, mimeType, copiedAt, callback) {
        if (this._blocked) {
            callback(null);
            return;
        }
        const path = GLib.build_filenamev([this._imagesDir, `${id}.png`]);
        const cloned = mimeType === 'image/png' && await this._cloneScreenshot(path, bytes, copiedAt);
        if (this.cancellable.is_cancelled()) return;
        if (!cloned) {
            try {
                await writeFile(path, bytes, this.cancellable);
            } catch (error) {
                if (isCancelled(error)) return;
                reportError('could not save the image', error);
                callback(null);
                return;
            }
        }
        if (!this.cancellable.is_cancelled()) callback(path);
    }

    readImageBytes(entry, callback) {
        const file = Gio.File.new_for_path(entry.imagePath);
        file.load_bytes_async(this.cancellable, (source, result) => {
            let bytes = null;
            try {
                [bytes] = source.load_bytes_finish(result);
            } catch (error) {
                if (isCancelled(error)) return;
            }
            if (!this.cancellable.is_cancelled()) callback(bytes);
        });
    }

    deleteImageAsync(id) {
        const path = GLib.build_filenamev([this._imagesDir, `${id}.png`]);
        Gio.File.new_for_path(path).delete_async(
            GLib.PRIORITY_DEFAULT,
            null, // Finish even when the store is being destroyed
            (source, res) => {
                try {
                    source.delete_finish(res);
                } catch (e) {
                    if (isCancelled(e)) return;
                    if (!e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND))
                        reportError(`could not delete ${path}`, e);
                }
            },
        );
    }

    destroy() {
        this.cancellable.cancel();
    }
}

// ----------------------------------------------------------------------
// ShellRefinementsHistoryItem — a single row of the popup menu
// ----------------------------------------------------------------------

const ShellRefinementsHistoryItem = GObject.registerClass(
    {
        Signals: {
            'pin-toggled': {},
            'delete-requested': {},
            'dimensions-needed': {},
        },
    },
    class ShellRefinementsHistoryItem extends PopupMenu.PopupBaseMenuItem {
        _init(entry) {
            super._init({
                style_class: 'shell-refinements-clip-item',
                can_focus: true,
            });

            // entry: {id, type:'text'|'image', text?, imagePath?, mimeType?, width?,
            //         height?, pinned, timestamp}
            this.entry = entry;

            this._buildContent();
        }

        _buildContent() {
            if (this.entry.type === 'image') this._buildImagePreview();
            else this._buildTextPreview();

            this._buildPinButton();
            this._buildDeleteButton();
        }

        _buildImagePreview() {
            this.add_style_class_name('shell-refinements-clip-image-row');
            this._preview = new St.Bin({
                style_class: 'shell-refinements-clip-thumbnail',
                y_align: Clutter.ActorAlign.CENTER,
            });
            this.add_child(this._preview);
            const info = new St.BoxLayout({
                ...VERTICAL_BOX, x_expand: true, y_align: Clutter.ActorAlign.CENTER,
                style_class: 'shell-refinements-clip-image-info',
            });
            const label = new St.Label({ text: imageTime(this.entry.timestamp) });
            info.add_child(label);
            this.label_actor = label;
            this._resolution = new St.Label({ style_class: 'shell-refinements-clip-resolution' });
            this.updateResolution();
            info.add_child(this._resolution);
            this.add_child(info);
        }

        updateResolution() {
            const { width, height } = this.entry;
            this._resolution.visible = !!(width && height);
            if (this._resolution.visible) this._resolution.text = width + ' × ' + height;
        }

        showPreview(needed) {
            if (!needed) {
                this._preview.child?.destroy();
                return;
            }
            if (this._preview.child) return;
            const { width, height } = this.entry;
            if (!(width > 0 && height > 0)) {
                // Imported images can predate dimension tracking. Probe only visible files.
                if (!this._probed) {
                    this._probed = true;
                    this.emit('dimensions-needed');
                }
                return;
            }
            // St scales the decoded content to the requested rectangle. Fit the
            // rectangle first, then center the result inside the fixed column.
            const fit = Math.min(PREVIEW_WIDTH / width, PREVIEW_HEIGHT / height);
            const w = Math.max(1, Math.round(width * fit));
            const h = Math.max(1, Math.round(height * fit));
            const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
            const texture = St.TextureCache.get_default().load_file_async(
                Gio.File.new_for_path(this.entry.imagePath), w, h, scale, this.get_resource_scale());
            texture.content_gravity = Clutter.ContentGravity.RESIZE_ASPECT;
            texture.x_align = texture.y_align = Clutter.ActorAlign.CENTER;
            texture.set_size(w * scale, h * scale);
            this._preview.child = texture;
        }

        _buildTextPreview() {
            const label = new St.Label({
                text: makePreviewText(this.entry.text),
                y_align: Clutter.ActorAlign.CENTER,
                x_expand: true,
            });
            label.clutter_text.line_wrap = false;
            label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            // The key to RTL support: direction is derived from the content of
            // this particular entry, not fixed once for the whole interface.
            label.clutter_text.set_text_direction(detectTextDirection(this.entry.text));
            this.add_child(label);
            this.label_actor = label;
        }

        _buildPinButton() {
            const pinIcon = new St.Icon({
                icon_name: this.entry.pinned ? 'starred-symbolic' : 'non-starred-symbolic',
                style_class: 'popup-menu-icon',
            });
            this._pinButton = new St.Button({
                child: pinIcon,
                accessible_name: 'Pin item',
                style_class: 'shell-refinements-clip-icon-button',
                can_focus: true,
                toggle_mode: true,
                checked: this.entry.pinned,
            });
            this._pinButton.connect('clicked', () => {
                this.entry.pinned = this._pinButton.checked;
                pinIcon.icon_name = this.entry.pinned ? 'starred-symbolic' : 'non-starred-symbolic';
                this._deleteButton.visible = !this.entry.pinned;
                this.emit('pin-toggled');
            });
            this.add_child(this._pinButton);
        }

        _buildDeleteButton() {
            this._deleteButton = new St.Button({
                accessible_name: 'Delete item',
                visible: !this.entry.pinned,
                child: new St.Icon({
                    icon_name: 'edit-delete-symbolic',
                    style_class: 'popup-menu-icon',
                }),
                style_class: 'shell-refinements-clip-icon-button',
                can_focus: true,
            });
            this._deleteButton.connect('clicked', () => this.emit('delete-requested'));
            this.add_child(this._deleteButton);
        }
    },
);

// ----------------------------------------------------------------------
// ShellRefinementsClipboardIndicator — panel button and main menu
// ----------------------------------------------------------------------

const ShellRefinementsClipboardIndicator = GObject.registerClass(
    class ShellRefinementsClipboardIndicator extends PanelMenu.Button {
        _init(extension) {
            super._init(0.5, 'Clipboard History', false);

            this._extension = extension;
            this._settings = extension.getSettings();
            this._store = extension.store;
            this._watcher = extension.watcher;

            this._loading = true;
            this._imageEpoch = 0;
            this._entries = []; // In-memory model: an array of text and image entries
            this._rows = new Map(); // Entry id to menu row
            this._order = { text: [], image: [] }; // Row ids as currently shown
            this._rowsId = 0;
            this._pinnedOnly = false;
            this._activeTab = 'text'; // 'text' | 'images' | 'emoji' | 'kaomoji' | 'symbols'

            this.add_child(
                new St.Icon({ icon_name: 'edit-paste-symbolic', style_class: 'system-status-icon' }),
            );

            this._buildMenu();
            this._limitId = this._settings.connect('changed::max-history-size', () => {
                this._trimHistory();
                this._persist();
                this._updateRows();
            });
            this._connectWatcher();
            this._loadHistory();
        }

        // -------------------- Menu construction --------------------

        _buildMenu() {
            this._buildTabBar();
            this._buildSearchRow();
            this._scope = new St.BoxLayout({ style_class: 'shell-refinements-scope' });
            this._scopeButtons = ['All', 'Pinned'].map((label, i) => {
                const button = new St.Button({
                    label,
                    can_focus: true,
                    x_expand: true,
                    style_class: 'shell-refinements-clip-tab',
                    checked: i === 0,
                });
                button.connect('clicked', () => {
                    this._pinnedOnly = i === 1;
                    this._scrollView.vadjustment.value = 0;
                    this._applyFilter();
                });
                this._scope.add_child(button);
                return button;
            });
            this.menu.box.add_child(this._scope);

            // Five pages — text, images, emoji, kaomoji and symbols — all share
            // a single ScrollView, and only the active tab's page is visible.
            this._textSection = new PopupMenu.PopupMenuSection();
            this._imageSection = new PopupMenu.PopupMenuSection();
            this._emojiBox = new St.BoxLayout(VERTICAL_BOX);
            this._kaomojiBox = new St.BoxLayout(VERTICAL_BOX);
            this._symbolsBox = new St.BoxLayout(VERTICAL_BOX);

            const pagesBox = new St.BoxLayout({ ...VERTICAL_BOX, x_expand: true });
            pagesBox.add_child(this._textSection.actor);
            pagesBox.add_child(this._imageSection.actor);
            pagesBox.add_child(this._emojiBox);
            pagesBox.add_child(this._kaomojiBox);
            pagesBox.add_child(this._symbolsBox);

            this._scrollView = new St.ScrollView({
                style_class: 'shell-refinements-clip-scrollview',
                hscrollbar_policy: St.PolicyType.NEVER,
                vscrollbar_policy: St.PolicyType.AUTOMATIC,
            });
            this._scrollView.set_child(pagesBox);
            this._previewId = 0;
            const adjustment = this._scrollView.vadjustment;
            this._previewSignals = ['value', 'page-size', 'upper'].map(key =>
                adjustment.connect('notify::' + key, () => this._queuePreviews()));
            this.menu.box.add_child(this._scrollView);

            this._emptyLabel = new St.Label({
                text: 'History is empty',
                style_class: 'shell-refinements-clip-empty-label',
                x_align: Clutter.ActorAlign.CENTER,
            });
            this.menu.box.add_child(this._emptyLabel);

            this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
            this._clearAction = this.menu.addAction('Clear unpinned items', () => this._clearHistory());
            this.menu.addAction('Shell Refinements…', () => this._extension.openPreferences());

            this._updateTabVisibility();

            this._menuStateId = this.menu.connect('open-state-changed', (menu, isOpen) => {
                if (isOpen) {
                    // Opening during a large import must not build every remaining row.
                    this._syncRows(4);
                    if (this._activeTab === 'images') this._refreshImageTimes();
                    if (this._searchEntry.get_text()) this._searchEntry.set_text('');
                    else this._applyFilter();
                }
            });
        }

        /** Tab bar for switching between text, images, emoji, kaomoji and
         * symbols, styled like a segmented control. The labels are short and the
         * font slightly smaller so that all five tabs fit across the panel; see
         * stylesheet.css. */
        _buildTabBar() {
            const tabItem = new PopupMenu.PopupBaseMenuItem({ reactive: false, can_focus: false });
            const bar = new St.BoxLayout({
                style_class: 'shell-refinements-clip-tabbar',
                x_expand: true,
            });

            this._tabButtons = {};
            const tabs = [
                ['text', 'Text'],
                ['images', 'Images'],
                ['emoji', 'Emoji'],
                ['kaomoji', 'Kaomoji'],
                ['symbols', 'Symbols'],
            ];
            for (const [id, label] of tabs) {
                const button = new St.Button({
                    label,
                    style_class: 'shell-refinements-clip-tab',
                    toggle_mode: false,
                    checked: id === this._activeTab,
                    can_focus: true,
                    x_expand: true,
                });
                button.connect('clicked', () => this._setActiveTab(id));
                bar.add_child(button);
                this._tabButtons[id] = button;
            }

            tabItem.add_child(bar);
            this.menu.addMenuItem(tabItem);
        }

        _buildSearchRow() {
            this._searchItem = new PopupMenu.PopupBaseMenuItem({ reactive: false, can_focus: false });
            const clearIcon = new St.Icon({
                icon_name: 'edit-clear-symbolic',
                style_class: 'popup-menu-icon',
            });
            this._searchEntry = new St.Entry({
                hint_text: 'Search history…',
                can_focus: true,
                x_expand: true,
                style_class: 'shell-refinements-clip-search',
                secondary_icon: clearIcon,
            });
            this._searchEntry.connect('secondary-icon-clicked', () => this._searchEntry.set_text(''));
            this._searchEntry.connect('notify::text', () => {
                this._scrollView.vadjustment.value = 0;
                this._applyFilter();
            });
            this._searchItem.add_child(this._searchEntry);
            this.menu.addMenuItem(this._searchItem);
        }

        _filterCharacters(query) {
            const tab = this._activeTab;
            const faces = tab === 'kaomoji';
            const box = faces ? this._kaomojiBox : this._symbolsBox;
            const recent = this._settings.get_strv('recent-' + tab);
            const signature = JSON.stringify([query, recent]);
            if (box._signature === signature) return box._hasItems;
            box._signature = signature;
            box.destroy_all_children();
            const groups = faces ? [{ name: 'Kaomoji', emojis: KAOMOJI_LIST }] : SYMBOL_CATEGORIES;
            const words = query.split(/\s+/);
            const matches = (glyph, name) => {
                const description = faces ? FACES[KAOMOJI_LIST.indexOf(glyph)] : CHAR_NAMES[glyph];
                const key = (name + ' ' + glyph + ' ' + (description || '')).toLowerCase();
                return words.every(w => key.includes(w));
            };
            let count = 0;
            const recents = { name: 'Recently used', emojis: recent };
            const sections = query ? groups : [recents, ...groups];
            for (const group of sections) {
                const items = group.emojis.filter(c => matches(c, group.name));
                if (!items.length) continue;
                count += items.length;
                box.add_child(
                    new St.Label({
                        text: group.name,
                        style_class: 'shell-refinements-clip-category-label',
                    }),
                );
                const grid = faces ? this._buildKaomojiPage(items) : this._buildGlyphGrid(items, 8);
                grid.show();
                box.add_child(grid);
            }
            box._hasItems = count > 0;
            return box._hasItems;
        }

        _buildGlyphGrid(glyphs, perRow) {
            const grid = new St.BoxLayout(VERTICAL_BOX);
            for (let i = 0; i < glyphs.length; i += perRow) {
                const row = new St.BoxLayout({ style_class: 'shell-refinements-clip-emoji-row' });
                for (const glyph of glyphs.slice(i, i + perRow)) {
                    const button = new St.Button({
                        label: glyph,
                        style_class: 'shell-refinements-clip-emoji-button',
                        can_focus: true,
                        x_expand: true,
                    });
                    button.connect('clicked', () => this._onGlyphActivated(glyph));
                    row.add_child(button);
                }
                for (let j = glyphs.length - i; j < perRow; j++)
                    row.add_child(
                        new St.Widget({
                            style_class: 'shell-refinements-clip-emoji-button',
                            x_expand: true,
                        }),
                    );
                grid.add_child(row);
            }
            return grid;
        }

        /** The kaomoji page is built separately because the strings vary so
         * widely in length, from three characters to a couple of dozen. Rather
         * than an equal-width grid, each button takes its natural width and the
         * buttons are packed into rows. */
        _buildKaomojiPage(items) {
            const container = new St.BoxLayout({ ...VERTICAL_BOX, x_expand: true, visible: false });
            const flow = new St.BoxLayout(VERTICAL_BOX);

            let row = null;
            let rowWidth = 0;
            const maxRowChars = 22; // Approximate; only used to decide where to wrap

            for (const kaomoji of items) {
                if (!row || rowWidth + kaomoji.length > maxRowChars) {
                    row = new St.BoxLayout({ style_class: 'shell-refinements-clip-emoji-row' });
                    flow.add_child(row);
                    rowWidth = 0;
                }
                const button = new St.Button({
                    label: kaomoji,
                    style_class: 'shell-refinements-clip-kaomoji-button',
                    can_focus: true,
                });
                button.connect('clicked', () => this._onGlyphActivated(kaomoji));
                row.add_child(button);
                rowWidth += kaomoji.length;
            }

            container.add_child(flow);
            return container;
        }

        /** Clicking an emoji, kaomoji or symbol closes the menu, places the
         * string on the clipboard and pastes it into the active application —
         * exactly the behaviour of clicking a history entry. */
        _onGlyphActivated(glyph) {
            const key = 'recent-' + this._activeTab;
            const saved = this._settings.get_strv(key).filter(v => v !== glyph);
            this._settings.set_strv(
                key,
                [glyph, ...saved].slice(
                    0,
                    this._activeTab === 'emoji' ? 32 : this._activeTab === 'kaomoji' ? 5 : 8,
                ),
            );
            this.menu.close();
            this._watcher.setText(glyph);
            this._schedulePaste();
        }

        _setActiveTab(tabId) {
            if (this._activeTab === tabId) return;

            this._activeTab = tabId;
            if (tabId === 'images') this._refreshImageTimes();
            this._searchEntry.set_text('');
            this._scrollView.vadjustment.value = 0;
            for (const [id, button] of Object.entries(this._tabButtons)) button.checked = id === tabId;

            this._updateTabVisibility();
        }

        /** Shows the page belonging to the active tab and hides the rest,
         * updates the visibility of the search row and the clear action to
         * match, and reapplies the search filter. */
        _updateTabVisibility() {
            this._textSection.actor.visible = this._activeTab === 'text';
            this._imageSection.actor.visible = this._activeTab === 'images';
            if (this._imageSection.actor.visible)
                this._scrollView.add_style_class_name('shell-refinements-clip-images');
            else
                this._scrollView.remove_style_class_name('shell-refinements-clip-images');
            this._emojiBox.visible = this._activeTab === 'emoji';
            this._kaomojiBox.visible = this._activeTab === 'kaomoji';
            this._symbolsBox.visible = this._activeTab === 'symbols';
            this._clearAction.label.text = this._activeTab === 'images'
                ? 'Clear unpinned images' : 'Clear unpinned text';
            this._scope.visible = ['text', 'images'].includes(this._activeTab);
            this._searchEntry.hint_text = {
                text: 'Search copied text…',
                images: 'Time, date, format or dimensions…',
                emoji: 'Search all emoji by name or flag…',
                kaomoji: 'Search by mood…',
                symbols: 'Search symbols…',
            }[this._activeTab];
            this._applyFilter();
        }

        // -------------------- Wiring up ClipboardWatcher --------------------

        _connectWatcher() {
            this._watcherIds = [
                this._watcher.connect('text-copied', (watcher, text) => this._onTextCopied(text)),
                this._watcher.connect('image-copied', (watcher, bytes, mimeType) =>
                    this._onImageCopied(bytes, mimeType),
                ),
            ];
        }

        _onTextCopied(text) {
            const existing = this._entries.find(e => e.type === 'text' && e.text === text);
            if (existing) {
                existing.timestamp = Date.now();
            } else {
                this._entries.unshift({
                    id: nextId(),
                    type: 'text',
                    text,
                    pinned: false,
                    timestamp: Date.now(),
                });
                this._trimHistory();
            }
            this._persist();
            this._updateRows();
        }

        _onImageCopied(bytes, mimeType) {
            const epoch = this._imageEpoch;
            const copiedAt = Date.now();
            const id = nextId();
            this._store.saveImageAsync(id, bytes, mimeType, copiedAt, imagePath => {
                if (!imagePath) return;

                if (epoch !== this._imageEpoch || !this._watcher.enableImages) {
                    this._store.deleteImageAsync(id);
                    return;
                }
                this._entries.unshift({
                    id,
                    type: 'image',
                    imagePath,
                    mimeType,
                    pinned: false,
                    timestamp: copiedAt,
                });
                this._trimHistory();
                this._persist();
                this._updateRows();

                this._readImageDimensions(imagePath, id);
            });
        }

        // Read only the header for dimension searches. Avoid a full-size pixel buffer.
        _readImageDimensions(path, id) {
            GdkPixbuf.Pixbuf.get_file_info_async(path, this._store.cancellable, (_source, result) => {
                try {
                    const [format, width, height] = GdkPixbuf.Pixbuf.get_file_info_finish(result);
                    if (!format || !this._store) return;
                    const entry = this._entries.find(e => e.id === id);
                    if (!entry) return;
                    entry.width = width;
                    entry.height = height;
                    this._rows.get(id)?.updateResolution();
                    this._persist();
                    if (this._activeTab === 'images') this._applyFilter();
                } catch (error) {
                    if (!isCancelled(error) && this._store)
                        reportError('could not read image dimensions', error);
                }
            });
        }

        // -------------------- History operations --------------------

        _onItemActivated(entry) {
            this.menu.close();

            if (entry.type === 'image') {
                const target = global.display.focus_window;
                const revision = this._watcher.revision;
                this._store.readImageBytes(entry, bytes => {
                    // The bytes are whatever the source application offered, so they
                    // must go back out under that same type. Entries written before
                    // mimeType was recorded predate any non-PNG capture path.
                    if (
                        !bytes?.get_size() ||
                        !this._watcher ||
                        revision !== this._watcher.revision ||
                        target !== global.display.focus_window ||
                        !this._entries.includes(entry)
                    )
                        return;
                    this._watcher.setImage(bytes, entry.mimeType ?? 'image/png');
                    this._schedulePaste(true);
                });
            } else {
                this._watcher.setText(entry.text);
                this._schedulePaste();
            }
        }

        _schedulePaste(image = false) {
            this._extension.schedulePaste(PASTE_DELAY_MS, image);
        }

        _onPinToggled() {
            this._trimHistory();
            this._persist(true);
            this._updateRows();
        }

        _onDeleteRequested(entry) {
            if (entry.pinned) return;
            this._entries = this._entries.filter(e => e.id !== entry.id);
            if (entry.type === 'image') this._store.deleteImageAsync(entry.id);
            this._persist(true);
            this._updateRows();
        }

        /** Clears only the active tab, text or images, rather than both at once.
         * Pinned entries are kept in either case. */
        _clearHistory() {
            const targetType = this._activeTab === 'images' ? 'image' : 'text';
            if (targetType === 'image') this._imageEpoch++;
            const toRemove = this._entries.filter(e => e.type === targetType && !e.pinned);
            this._entries = this._entries.filter(e => !(e.type === targetType && !e.pinned));
            for (const e of toRemove) {
                if (e.type === 'image') this._store.deleteImageAsync(e.id);
            }
            this._persist(true);
            this._updateRows();
        }

        _trimHistory() {
            const max = this._settings.get_int('max-history-size');
            const nonPinned = this._entries
                .filter(e => !e.pinned)
                .sort((a, b) => b.timestamp - a.timestamp);

            if (nonPinned.length <= max) return;

            const toRemoveIds = new Set(nonPinned.slice(max).map(e => e.id));
            for (const e of this._entries) {
                if (toRemoveIds.has(e.id) && e.type === 'image') this._store.deleteImageAsync(e.id);
            }
            this._entries = this._entries.filter(e => !toRemoveIds.has(e.id));
        }

        _persist(mirror = false) {
            if (!this._loading) this._store.saveIndexAsync(this._entries, mirror);
        }

        async _loadHistory() {
            const store = this._store;
            let result;
            try {
                result = await store.load();
            } catch (e) {
                if (store.cancellable.is_cancelled()) return;
                reportError('could not open the history', e);
                result = {
                    entries: [],
                    changed: false,
                    notice: 'The saved history could not be opened. It was left unchanged and new copies will not be saved.',
                };
            }
            if (store.cancellable.is_cancelled()) return;
            const { entries, changed, notice } = result;
            if (notice) Main.notifyError('Clipboard history', notice);
            this._loading = false;
            const pending = this._entries.length;
            const texts = new Set(this._entries.filter(e => e.type === 'text').map(e => e.text));
            for (const entry of entries) {
                if (entry.type === 'text' && texts.has(entry.text)) {
                    if (entry.pinned) this._entries.find(e => e.text === entry.text).pinned = true;
                } else this._entries.push(entry);
            }
            this._trimHistory();
            if (changed || pending || this._entries.length !== entries.length) this._persist(true);
            // Rows built while loading may show an outdated pin.
            for (const row of this._rows.values()) row.destroy();
            this._rows.clear();
            this._order = { text: [], image: [] };
            this._updateRows();
        }

        // -------------------- List rendering --------------------

        // Only decode previews for the viewport and one neighboring row on each side.
        // Coalesce allocation and scroll notifications before looking at row geometry.
        _queuePreviews() {
            if (this._previewId || !this.menu.isOpen || this._activeTab !== 'images') return;
            this._previewId = GLib.idle_add_once(GLib.PRIORITY_DEFAULT_IDLE, () => {
                this._previewId = 0;
                if (!this.menu.isOpen || this._activeTab !== 'images') return;
                const { value, page_size } = this._scrollView.vadjustment;
                for (const id of this._order.image) {
                    const row = this._rows.get(id);
                    const near = row.mapped && row.height > 0 && row.y + 2 * row.height > value &&
                        row.y < value + page_size + row.height;
                    row.showPreview(near);
                }
            });
        }

        _refreshImageTimes() {
            const now = new Date();
            const counts = new Map();
            const items = this._rowsOf('image');
            for (const { entry } of items) {
                const key = Math.floor(entry.timestamp / 60000);
                counts.set(key, (counts.get(key) ?? 0) + 1);
            }
            for (const item of items) {
                const stamp = item.entry.timestamp;
                item.label_actor.text = imageTime(stamp, counts.get(Math.floor(stamp / 60000)) > 1, now);
            }
        }

        _rowsOf(type) {
            return this._order[type].map(id => this._rows.get(id));
        }

        // Each edit invalidates the pending order. Resume the same pass across
        // idle slices so a large initial load only sorts and scans once.
        _updateRows() {
            this._pendingRows = this._reconcileRows();
            if (this.menu.isOpen) {
                const done = this._syncRows(2);
                this._refreshHistory();
                if (done) return;
            }
            this._rowsId ||= GLib.idle_add(GLib.PRIORITY_LOW, () => {
                const done = this._syncRows(1);
                if (this.menu.isOpen && (done || this._rows.size % 8 === 0))
                    this._refreshHistory();
                if (!done) return GLib.SOURCE_CONTINUE;
                this._rowsId = 0;
                return GLib.SOURCE_REMOVE;
            });
        }

        _refreshHistory() {
            if (this._activeTab === 'images') this._refreshImageTimes();
            if (this._activeTab === 'images' || this._activeTab === 'text') this._applyFilter();
        }

        _syncRows(limit) {
            while (this._pendingRows && limit-- > 0) {
                if (this._pendingRows.next().done) this._pendingRows = null;
            }
            return !this._pendingRows;
        }

        *_reconcileRows() {
            const live = new Set(this._entries.map(e => e.id));
            for (const [id, row] of this._rows) {
                if (live.has(id)) continue;
                this._rows.delete(id);
                for (const order of Object.values(this._order)) {
                    const at = order.indexOf(id);
                    if (at >= 0) order.splice(at, 1);
                }
                row.destroy();
            }
            for (const [type, section] of [
                ['text', this._textSection],
                ['image', this._imageSection],
            ]) {
                const order = this._order[type];
                const entries = this._entries
                    .filter(e => e.type === type)
                    .sort((a, b) => b.timestamp - a.timestamp);
                for (const [i, entry] of entries.entries()) {
                    if (order[i] === entry.id) continue;
                    const row = this._rows.get(entry.id);
                    if (row) {
                        order.splice(order.indexOf(entry.id), 1);
                        section.moveMenuItem(row, i);
                    } else {
                        section.addMenuItem(this._createRow(entry), i < order.length ? i : undefined);
                    }
                    order.splice(i, 0, entry.id);
                    if (!row) yield;
                }
            }
            return true;
        }

        _createRow(entry) {
            const row = new ShellRefinementsHistoryItem(entry);
            // A row created between filter passes should never flash in a filtered view.
            if (this.menu.isOpen && (this._pinnedOnly || this._searchEntry.get_text()))
                row.visible = false;
            row.connect('activate', () => this._onItemActivated(entry));
            row.connect('pin-toggled', () => this._onPinToggled());
            row.connect('delete-requested', () => this._onDeleteRequested(entry));
            if (entry.type === 'image') {
                row.connect('notify::allocation', () => this._queuePreviews());
                row.connect('dimensions-needed', () => this._readImageDimensions(entry.imagePath, entry.id));
            }
            this._rows.set(entry.id, row);
            return row;
        }

        _applyFilter() {
            const query = this._searchEntry.get_text().trim().toLowerCase();
            const history = ['text', 'images'].includes(this._activeTab);
            this._clearAction.visible = false;
            if (this._activeTab === 'emoji') {
                this._emptyLabel.visible = false;
                this._picker ??= new EmojiPicker(this._emojiBox, this._settings,
                    glyph => this._onGlyphActivated(glyph), () => this._searchEntry.set_text(''));
                this._picker.filter(query);
                return;
            }
            if (!history) {
                this._emptyLabel.visible = !this._filterCharacters(query);
                this._emptyLabel.text = 'No matching characters';
                return;
            }
            this._scopeButtons.forEach((b, i) => (b.checked = (i === 1) === this._pinnedOnly));
            const images = this._activeTab === 'images';
            if (images) this._queuePreviews();
            const items = this._rowsOf(images ? 'image' : 'text');
            let count = 0;
            for (const item of items) {
                const e = item.entry;
                if (!query || (this._pinnedOnly && !e.pinned)) {
                    item.visible = !this._pinnedOnly || e.pinned;
                    if (item.visible) count++;
                    continue;
                }
                const date = images ? new Date(e.timestamp) : null;
                const index = images
                    ? [
                          'image',
                          item.label_actor.text,
                          e.mimeType,
                          e.width + 'x' + e.height,
                          e.width + '×' + e.height,
                          date.toLocaleDateString(),
                          date.toDateString(),
                          date.getFullYear() +
                              '-' +
                              String(date.getMonth() + 1).padStart(2, '0') +
                              '-' +
                              String(date.getDate()).padStart(2, '0'),
                      ].join(' ')
                    : e.text;
                item.visible = index.toLowerCase().includes(query);
                if (item.visible) count++;
            }
            this._clearAction.visible =
                !this._loading && !this._pinnedOnly && !query && items.some(i => !i.entry.pinned);
            this._emptyLabel.visible = count === 0;
            this._emptyLabel.text = query
                ? 'No matches'
                : this._pinnedOnly
                  ? 'Nothing pinned yet'
                  : images
                    ? 'No images copied yet'
                    : 'No text copied yet';
        }

        destroy() {
            // The watcher and store are owned by the Extension class and destroyed
            // there; only these handlers and the references are dropped here.
            for (const id of this._watcherIds) this._watcher.disconnect(id);
            this._settings.disconnect(this._limitId);
            for (const id of this._previewSignals) this._scrollView.vadjustment.disconnect(id);
            this._previewSignals = [];
            if (this._previewId) GLib.Source.remove(this._previewId);
            this._previewId = 0;
            if (this._rowsId) GLib.Source.remove(this._rowsId);
            this._rowsId = 0;
            this._pendingRows = null;
            this._watcherIds = [];

            if (this._menuStateId) {
                this.menu.disconnect(this._menuStateId);
                this._menuStateId = null;
            }

            this._watcher = null;
            this._store = null;
            super.destroy();
        }
    },
);

// ----------------------------------------------------------------------
// The extension class itself
// ----------------------------------------------------------------------

export default class ClipboardHistoryExtension {
    constructor(owner) {
        this.uuid = owner.uuid;
        this.getSettings = () => owner.getSettings();
        this.openPreferences = () => owner.openPreferences();
    }
    enable() {
        this._pasteTimeoutIds = new Set();
        this._settings = this.getSettings();
        this.store = new HistoryStore(this.uuid);
        this.watcher = new ClipboardWatcher(this._settings.get_boolean('enable-image-support'));
        this._imageSettingId = this._settings.connect('changed::enable-image-support', () => {
            this.watcher.enableImages = this._settings.get_boolean('enable-image-support');
        });

        this._virtualKeyboard = null; // Created lazily in simulatePaste()

        this._indicator = new ShellRefinementsClipboardIndicator(this);
        Main.panel.addToStatusArea(this.uuid, this._indicator);

        this._actions = new Set();
        this._shortcutChanged = this._settings.connect('changed::toggle-shortcut', () => this._bindShortcuts());
        this._bindShortcuts();
    }

    _releaseShortcuts() {
        if (this._activated) global.display.disconnect(this._activated);
        this._activated = 0;
        for (const action of this._actions ?? []) {
            Main.wm.allowKeybinding(Meta.external_binding_name_for_action(action), Shell.ActionMode.NONE);
            global.display.ungrab_accelerator(action);
        }
        this._actions?.clear();
    }

    _bindShortcuts() {
        this._releaseShortcuts();
        const keys = this._settings.get_strv('toggle-shortcut');
        const active = [];
        for (const key of new Set(keys)) {
            if (!key) continue;
            const action = global.display.grab_accelerator(key, Meta.KeyBindingFlags.IGNORE_AUTOREPEAT);
            if (action === Meta.KeyBindingAction.NONE) continue;
            this._actions.add(action);
            Main.wm.allowKeybinding(Meta.external_binding_name_for_action(action),
                Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW | Shell.ActionMode.POPUP);
            active.push(key);
        }
        if (this._actions.size) {
            this._activated = global.display.connect('accelerator-activated', (_display, action) => {
                if (this._actions.has(action) && !Main.sessionMode.isLocked)
                    this._indicator.menu.toggle();
            });
        }
        this._settings.set_string('shortcut-status', keys.length ? JSON.stringify({keys, active}) : '');
    }

    disable() {
        // First, so that disk and decode callbacks still in flight return
        // early instead of touching the objects released below.
        this.store?.destroy();

        if (this._shortcutChanged) this._settings.disconnect(this._shortcutChanged);
        this._shortcutChanged = 0;
        this._releaseShortcuts();
        this._settings?.reset('shortcut-status');

        this._removePasteTimeouts();

        if (this._imageSettingId) this._settings.disconnect(this._imageSettingId);
        this._imageSettingId = null;

        this._indicator?.destroy();
        this._indicator = null;

        this.watcher?.destroy();
        this.watcher = null;

        this.store = null;
        this._virtualKeyboard = null;
        this._settings = null;
    }

    // ---------- Synthesising Ctrl+V through a virtual input device ----------
    //
    // This is the same approach gnome-shell takes for its own on-screen
    // keyboard in js/ui/keyboard.js: a virtual input device is created from
    // the seat, and key events are emitted on it.

    /** Runs a callback after a delay, keeping the GLib source id so that
     * disable() can cancel anything still pending. */
    _addPasteTimeout(delayMs, callback) {
        const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delayMs, () => {
            this._pasteTimeoutIds.delete(id);
            callback();
            return GLib.SOURCE_REMOVE;
        });
        this._pasteTimeoutIds.add(id);
    }

    _removePasteTimeouts() {
        for (const id of this._pasteTimeoutIds) GLib.Source.remove(id);
        this._pasteTimeoutIds.clear();
    }

    /** Pastes into the focused application after a short delay, giving
     * keyboard focus time to return there once the menu has closed. */
    schedulePaste(delayMs, image = false) {
        this._removePasteTimeouts();
        const target = global.display.focus_window;
        const revision = this.watcher.revision;
        this._addPasteTimeout(delayMs, () => {
            if (
                target &&
                target === global.display.focus_window &&
                !Main.sessionMode.isLocked &&
                !Main.overview.visible &&
                revision === this.watcher.revision
            )
                this.simulatePaste(!image && this._usesShift(target));
        });
    }

    /** Images always use Ctrl+V: terminals cannot paste them, but programs
     * running inside a terminal can read them on that shortcut. */
    _usesShift(window) {
        if (this._settings.get_int('terminal-paste') !== 0) return false;
        const app = Shell.WindowTracker.get_default().get_window_app(window);
        return [
            app?.get_id()?.replace(/\.desktop$/, ''),
            window.get_wm_class(),
            window.get_wm_class_instance(),
        ].some(id => id && TERMINALS.has(id.toLowerCase()));
    }

    simulatePaste(shift = false) {
        const seat = global.stage.context.get_backend().get_default_seat();
        this._virtualKeyboard ??= seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
        // Send a complete chord in one turn so disable cannot interrupt a key release.
        const send = (key, state) =>
            this._virtualKeyboard.notify_keyval(GLib.get_monotonic_time(), key, state);
        send(Clutter.KEY_Control_L, Clutter.KeyState.PRESSED);
        if (shift) send(Clutter.KEY_Shift_L, Clutter.KeyState.PRESSED);
        try {
            send(Clutter.KEY_v, Clutter.KeyState.PRESSED);
            send(Clutter.KEY_v, Clutter.KeyState.RELEASED);
        } finally {
            if (shift) send(Clutter.KEY_Shift_L, Clutter.KeyState.RELEASED);
            send(Clutter.KEY_Control_L, Clutter.KeyState.RELEASED);
        }
    }
}

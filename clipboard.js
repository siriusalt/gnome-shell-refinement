// ShellRefinements adaptation: deferred character grids, integrated preferences and scoped styles.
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

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import GdkPixbuf from 'gi://GdkPixbuf';
import Meta from 'gi://Meta';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';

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
const THUMBNAIL_ICON_SIZE = 48;

const IMAGE_MIME_TYPES = ['image/png', 'image/jpeg', 'image/tiff', 'image/bmp'];

// An established convention across the GNOME and KDE ecosystems: password
// managers such as KeePassXC, Bitwarden and KWallet advertise this MIME type
// to mark clipboard content as sensitive, so that clipboard managers know not
// to record it.
const SENSITIVE_MIME_TYPES = ['x-kde-passwordManagerHint'];

const VERTICAL_BOX = { orientation: Clutter.Orientation.VERTICAL };

// Fixed emoji set for the Emoji tab. This is a curated, categorised
// selection of commonly used characters rather than the full Unicode
// repertoire. Whether they render in colour depends on the emoji font
// installed on the system, such as Noto Color Emoji.
const EMOJI_CATEGORIES = [
    {
        name: 'Smiles & affection',
        emojis: [
            '😀',
            '😃',
            '😄',
            '😁',
            '😆',
            '😅',
            '🤣',
            '😂',
            '🙂',
            '🙃',
            '😉',
            '😊',
            '😇',
            '🥰',
            '😍',
            '😘',
            '😋',
            '😛',
            '🤪',
            '😝',
        ],
    },
    {
        name: 'Thoughts & reactions',
        emojis: ['🤑', '🤗', '🤔', '🤨', '😐', '😑', '😏', '🙄', '😬', '🤥'],
    },
    {
        name: 'Sleep & health',
        emojis: ['😌', '😔', '😪', '🤤', '😴', '😷', '🤒', '🤕', '🤢', '🥵', '🥶', '😵', '🤯'],
    },
    {
        name: 'Party & style',
        emojis: ['🤠', '🥳', '😎', '🤓', '🧐'],
    },
    {
        name: 'Sadness, anger & surprise',
        emojis: ['😢', '😭', '😡', '😠', '🥺', '😱', '😨', '🤩', '🥹'],
    },
    {
        name: 'Hands & Gestures',
        emojis: [
            '👋',
            '🤚',
            '✋',
            '🖖',
            '👌',
            '🤌',
            '✌️',
            '🤞',
            '🤟',
            '🤘',
            '🤙',
            '👈',
            '👉',
            '👆',
            '👇',
            '☝️',
            '👍',
            '👎',
            '✊',
            '👊',
            '👏',
            '🙌',
            '👐',
            '🤲',
            '🙏',
            '💪',
            '💅',
            '🤝',
        ],
    },
    {
        name: 'Hearts',
        emojis: [
            '❤️',
            '🧡',
            '💛',
            '💚',
            '💙',
            '💜',
            '🖤',
            '🤍',
            '🤎',
            '💔',
            '❣️',
            '💕',
            '💞',
            '💓',
            '💗',
            '💖',
            '💘',
            '💝',
        ],
    },
    {
        name: 'Animals & Nature',
        emojis: [
            '🐶',
            '🐱',
            '🐭',
            '🐹',
            '🐰',
            '🦊',
            '🐻',
            '🐼',
            '🐨',
            '🐯',
            '🦁',
            '🐮',
            '🐷',
            '🐸',
            '🐵',
            '🙈',
            '🙉',
            '🙊',
            '🐔',
            '🐧',
            '🐦',
            '🦆',
            '🦅',
            '🦉',
            '🐺',
            '🐴',
            '🦄',
            '🐝',
            '🦋',
            '🐌',
        ],
    },
    {
        name: 'Food & Drink',
        emojis: [
            '🍏',
            '🍎',
            '🍐',
            '🍊',
            '🍋',
            '🍌',
            '🍉',
            '🍇',
            '🍓',
            '🍒',
            '🍑',
            '🥭',
            '🍍',
            '🥥',
            '🥝',
            '🍅',
            '🥑',
            '🥦',
            '🌽',
        ],
    },
    {
        name: 'Meals & drinks',
        emojis: ['🍕', '🍔', '🍟', '🌭', '🍿', '🥓', '🍳', '🥞', '🧀', '☕', '🍰'],
    },
    {
        name: 'Objects',
        emojis: [
            '📱',
            '💻',
            '⌨️',
            '🖥️',
            '🖨️',
            '🖱️',
            '⏰',
            '📷',
            '🔋',
            '💡',
            '🔦',
            '📚',
            '✏️',
            '📝',
            '📌',
            '📎',
            '✂️',
            '🔒',
            '🔑',
            '🎁',
        ],
    },
    {
        name: 'Nature & Weather',
        emojis: ['☀️', '🌤️', '⛅', '🌧️', '⛈️', '❄️', '🌈', '🔥', '💧', '🌊'],
    },
    {
        name: 'Sky & plants',
        emojis: ['🌍', '🌙', '⭐', '✨', '🌸', '🌺', '🌹', '🍀', '🌵', '🌲'],
    },
    {
        name: 'Signs & symbols',
        emojis: [
            '✅',
            '❌',
            '❗',
            '❓',
            '🔴',
            '🟢',
            '🔵',
            '🟡',
            '⚪',
            '⚫',
            '💯',
            '🔔',
            '🔕',
            '♻️',
            '⚠️',
            '🚫',
            '➕',
            '➖',
            '🆗',
            '🔝',
        ],
    },
];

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
    '😀': 'grinning face smile happy',
    '😃': 'smiling face with open mouth',
    '😄': 'smiling face with open mouth and smiling eyes',
    '😁': 'grinning face with smiling eyes smile happy',
    '😆': 'smiling face with open mouth and tightly-closed eyes laugh',
    '😅': 'smiling face with open mouth and cold sweat',
    '🤣': 'rolling on the floor laughing laugh lol',
    '😂': 'face with tears of joy laugh crying lol',
    '🙂': 'slightly smiling face',
    '🙃': 'upside-down face',
    '😉': 'winking face',
    '😊': 'smiling face with smiling eyes',
    '😇': 'smiling face with halo',
    '🥰': 'smiling face with smiling eyes and three hearts',
    '😍': 'smiling face with heart-shaped eyes',
    '😘': 'face throwing a kiss',
    '😋': 'face savouring delicious food',
    '😛': 'face with stuck-out tongue',
    '🤪': 'grinning face with one large and one small eye',
    '😝': 'face with stuck-out tongue and tightly-closed eyes',
    '🤑': 'money-mouth face',
    '🤗': 'hugging face',
    '🤔': 'thinking face',
    '🤨': 'face with one eyebrow raised',
    '😐': 'neutral face',
    '😑': 'expressionless face',
    '😏': 'smirking face',
    '🙄': 'face with rolling eyes',
    '😬': 'grimacing face',
    '🤥': 'lying face',
    '😌': 'relieved face',
    '😔': 'pensive face',
    '😪': 'sleepy face',
    '🤤': 'drooling face',
    '😴': 'sleeping face',
    '😷': 'face with medical mask',
    '🤒': 'face with thermometer',
    '🤕': 'face with head-bandage',
    '🤢': 'nauseated face',
    '🥵': 'overheated face',
    '🥶': 'freezing face',
    '😵': 'dizzy face',
    '🤯': 'shocked face with exploding head',
    '🤠': 'face with cowboy hat',
    '🥳': 'face with party horn and party hat',
    '😎': 'smiling face with sunglasses',
    '🤓': 'nerd face',
    '🧐': 'face with monocle',
    '😢': 'crying face sad',
    '😭': 'loudly crying face sad crying',
    '😡': 'pouting face',
    '😠': 'angry face',
    '🥺': 'face with pleading eyes',
    '😱': 'face screaming in fear',
    '😨': 'fearful face',
    '🤩': 'grinning face with star eyes',
    '🥹': 'face holding back tears',
    '👋': 'waving hand sign',
    '🤚': 'raised back of hand',
    '✋': 'raised hand',
    '🖖': 'raised hand with part between middle and ring fingers',
    '👌': 'ok hand sign',
    '🤌': 'pinched fingers',
    '✌️': 'victory hand',
    '🤞': 'hand with index and middle fingers crossed',
    '🤟': 'i love you hand sign',
    '🤘': 'sign of the horns',
    '🤙': 'call me hand',
    '👈': 'white left pointing backhand index',
    '👉': 'white right pointing backhand index',
    '👆': 'white up pointing backhand index',
    '👇': 'white down pointing backhand index',
    '☝️': 'white up pointing index',
    '👍': 'thumbs up sign like yes',
    '👎': 'thumbs down sign dislike no',
    '✊': 'raised fist',
    '👊': 'fisted hand sign',
    '👏': 'clapping hands sign',
    '🙌': 'person raising both hands in celebration',
    '👐': 'open hands sign',
    '🤲': 'palms up together',
    '🙏': 'person with folded hands thanks pray',
    '💪': 'flexed biceps',
    '💅': 'nail polish',
    '🤝': 'handshake',
    Hearts: 'latin capital letter h latin small letter e latin small letter a latin small letter r latin small letter t latin small letter s',
    '❤️': 'heavy black heart love red',
    '🧡': 'orange heart',
    '💛': 'yellow heart',
    '💚': 'green heart',
    '💙': 'blue heart',
    '💜': 'purple heart',
    '🖤': 'black heart',
    '🤍': 'white heart',
    '🤎': 'brown heart',
    '💔': 'broken heart',
    '❣️': 'heavy heart exclamation mark ornament',
    '💕': 'two hearts',
    '💞': 'revolving hearts',
    '💓': 'beating heart',
    '💗': 'growing heart',
    '💖': 'sparkling heart',
    '💘': 'heart with arrow',
    '💝': 'heart with ribbon',
    '🐶': 'dog face',
    '🐱': 'cat face',
    '🐭': 'mouse face',
    '🐹': 'hamster face',
    '🐰': 'rabbit face',
    '🦊': 'fox face',
    '🐻': 'bear face',
    '🐼': 'panda face',
    '🐨': 'koala',
    '🐯': 'tiger face',
    '🦁': 'lion face',
    '🐮': 'cow face',
    '🐷': 'pig face',
    '🐸': 'frog face',
    '🐵': 'monkey face',
    '🙈': 'see-no-evil monkey',
    '🙉': 'hear-no-evil monkey',
    '🙊': 'speak-no-evil monkey',
    '🐔': 'chicken',
    '🐧': 'penguin',
    '🐦': 'bird',
    '🦆': 'duck',
    '🦅': 'eagle',
    '🦉': 'owl',
    '🐺': 'wolf face',
    '🐴': 'horse face',
    '🦄': 'unicorn face',
    '🐝': 'honeybee',
    '🦋': 'butterfly',
    '🐌': 'snail',
    '🍏': 'green apple',
    '🍎': 'red apple',
    '🍐': 'pear',
    '🍊': 'tangerine',
    '🍋': 'lemon',
    '🍌': 'banana',
    '🍉': 'watermelon',
    '🍇': 'grapes',
    '🍓': 'strawberry',
    '🍒': 'cherries',
    '🍑': 'peach',
    '🥭': 'mango',
    '🍍': 'pineapple',
    '🥥': 'coconut',
    '🥝': 'kiwifruit',
    '🍅': 'tomato',
    '🥑': 'avocado',
    '🥦': 'broccoli',
    '🌽': 'ear of maize',
    '🍕': 'slice of pizza',
    '🍔': 'hamburger',
    '🍟': 'french fries',
    '🌭': 'hot dog',
    '🍿': 'popcorn',
    '🥓': 'bacon',
    '🍳': 'cooking',
    '🥞': 'pancakes',
    '🧀': 'cheese wedge',
    '☕': 'hot beverage coffee',
    '🍰': 'shortcake',
    '📱': 'mobile phone',
    '💻': 'personal computer laptop',
    '⌨️': 'keyboard',
    '🖥️': 'desktop computer',
    '🖨️': 'printer',
    '🖱️': 'three button mouse',
    '⏰': 'alarm clock',
    '📷': 'camera',
    '🔋': 'battery',
    '💡': 'electric light bulb',
    '🔦': 'electric torch',
    '📚': 'books',
    '✏️': 'pencil',
    '📝': 'memo',
    '📌': 'pushpin pin',
    '📎': 'paperclip',
    '✂️': 'black scissors',
    '🔒': 'lock',
    '🔑': 'key',
    '🎁': 'wrapped present',
    '☀️': 'black sun with rays',
    '🌤️': 'white sun with small cloud',
    '⛅': 'sun behind cloud',
    '🌧️': 'cloud with rain',
    '⛈️': 'thunder cloud and rain',
    '❄️': 'snowflake',
    '🌈': 'rainbow',
    '🔥': 'fire hot',
    '💧': 'droplet',
    '🌊': 'water wave',
    '🌍': 'earth globe europe-africa',
    '🌙': 'crescent moon',
    '⭐': 'white medium star star',
    '✨': 'sparkles',
    '🌸': 'cherry blossom',
    '🌺': 'hibiscus',
    '🌹': 'rose',
    '🍀': 'four leaf clover',
    '🌵': 'cactus',
    '🌲': 'evergreen tree',
    '✅': 'white heavy check mark check tick',
    '❌': 'cross mark',
    '❗': 'heavy exclamation mark symbol',
    '❓': 'black question mark ornament',
    '🔴': 'large red circle',
    '🟢': 'large green circle',
    '🔵': 'large blue circle',
    '🟡': 'large yellow circle',
    '⚪': 'medium white circle',
    '⚫': 'medium black circle',
    '💯': 'hundred points symbol',
    '🔔': 'bell',
    '🔕': 'bell with cancellation stroke',
    '♻️': 'black universal recycling symbol',
    '⚠️': 'warning sign',
    '🚫': 'no entry sign',
    '➕': 'heavy plus sign',
    '➖': 'heavy minus sign',
    '🆗': 'squared ok',
    '🔝': 'top with upwards arrow above',
    Arrows: 'latin capital letter a latin small letter r latin small letter r latin small letter o latin small letter w latin small letter s',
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
    Math: 'latin capital letter m latin small letter a latin small letter t latin small letter h',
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
    '🥲': ' smile tear',
    '🎉': ' party',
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
                        )
                            this.emit('image-copied', bytes, imageMime);
                    },
                );
                return;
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

class HistoryStore {
    constructor(uuid) {
        this._cacheDir = GLib.build_filenamev([GLib.get_user_cache_dir(), uuid]);
        this._imagesDir = GLib.build_filenamev([this._cacheDir, 'images']);
        this._indexPath = GLib.build_filenamev([this._cacheDir, 'history.json']);
        // Shared by every async operation the store starts, and by the pixbuf
        // decode the indicator runs on bytes headed for this store. A fresh
        // store — and so a fresh cancellable — is built on every enable().
        this.cancellable = new Gio.Cancellable();
        this._ensureDirs();
    }

    _ensureDirs() {
        // Restrict existing caches as well as new ones, including older files inside.
        for (const dir of [this._cacheDir, this._imagesDir]) {
            if (
                GLib.file_test(dir, GLib.FileTest.IS_SYMLINK) ||
                GLib.mkdir_with_parents(dir, 0o700) !== 0 ||
                GLib.chmod(dir, 0o700) !== 0
            )
                throw Error('Cannot secure clipboard cache directory');
        }
    }

    _validEntry(entry) {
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
        const path = GLib.build_filenamev([this._imagesDir, entry.id + '.png']);
        return entry.imagePath === path && !GLib.file_test(path, GLib.FileTest.IS_SYMLINK);
    }

    loadIndexAsync(callback) {
        const file = Gio.File.new_for_path(this._indexPath);
        file.load_contents_async(this.cancellable, (source, res) => {
            if (this.cancellable.is_cancelled()) return;
            let entries;
            try {
                const [, contents] = source.load_contents_finish(res);
                entries = JSON.parse(new TextDecoder().decode(contents));
            } catch (e) {
                if (isCancelled(e)) return;
                entries = [];
            }
            callback(Array.isArray(entries) ? entries.filter(e => this._validEntry(e)) : []);
        });
    }

    saveIndexAsync(entries) {
        // Coalesce writes so a slower old snapshot cannot replace a newer one.
        this._queued = entries;
        if (!this._saving) this._flush();
    }

    _flush() {
        const bytes = new GLib.Bytes(new TextEncoder().encode(JSON.stringify(this._queued)));
        this._queued = null;
        this._saving = true;
        Gio.File.new_for_path(this._indexPath).replace_contents_bytes_async(
            bytes,
            null,
            false,
            Gio.FileCreateFlags.REPLACE_DESTINATION | Gio.FileCreateFlags.PRIVATE,
            this.cancellable,
            (file, result) => {
                this._saving = false;
                try {
                    file.replace_contents_finish(result);
                } catch (e) {
                    if (!isCancelled(e)) reportError('could not save history', e);
                }
                if (this._queued && !this.cancellable.is_cancelled()) this._flush();
            },
        );
    }

    saveImageAsync(id, bytes, callback) {
        const path = GLib.build_filenamev([this._imagesDir, `${id}.png`]);
        const file = Gio.File.new_for_path(path);
        file.replace_contents_bytes_async(
            bytes,
            null,
            false,
            Gio.FileCreateFlags.REPLACE_DESTINATION | Gio.FileCreateFlags.PRIVATE,
            this.cancellable,
            (source, res) => {
                try {
                    source.replace_contents_finish(res);
                } catch (e) {
                    if (isCancelled(e)) return;
                    reportError('could not save the image', e);
                    callback(null);
                    return;
                }
                if (!this.cancellable.is_cancelled()) callback(path);
            },
        );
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
            this.cancellable,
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
            const icon = new St.Icon({
                gicon: Gio.icon_new_for_string(this.entry.imagePath),
                icon_size: THUMBNAIL_ICON_SIZE,
                style_class: 'shell-refinements-clip-thumbnail',
            });
            this.add_child(icon);

            const caption = imageTime(this.entry.timestamp);
            const label = new St.Label({
                text: caption,
                y_align: Clutter.ActorAlign.CENTER,
                x_expand: true,
            });
            this.add_child(label);
            this.label_actor = label;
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
                style_class: 'shell-refinements-clip-icon-button',
                can_focus: true,
                toggle_mode: true,
                checked: this.entry.pinned,
            });
            this._pinButton.connect('clicked', () => {
                this.entry.pinned = this._pinButton.checked;
                pinIcon.icon_name = this.entry.pinned ? 'starred-symbolic' : 'non-starred-symbolic';
                this.emit('pin-toggled');
            });
            this.add_child(this._pinButton);
        }

        _buildDeleteButton() {
            const deleteButton = new St.Button({
                child: new St.Icon({
                    icon_name: 'edit-delete-symbolic',
                    style_class: 'popup-menu-icon',
                }),
                style_class: 'shell-refinements-clip-icon-button',
                can_focus: true,
            });
            deleteButton.connect('clicked', () => this.emit('delete-requested'));
            this.add_child(deleteButton);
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
            this._renderedTextItems = [];
            this._renderedImageItems = [];
            this._pinnedOnly = false;
            this._recentOnly = false;
            this._activeTab = 'text'; // 'text' | 'images' | 'emoji' | 'kaomoji' | 'symbols'

            this.add_child(
                new St.Icon({ icon_name: 'edit-paste-symbolic', style_class: 'system-status-icon' }),
            );

            this._buildMenu();
            this._limitId = this._settings.connect('changed::max-history-size', () => {
                this._trimHistory();
                this._persist();
                this._rebuildList();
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
                    if (this._activeTab === 'emoji') this._recentOnly = i === 1;
                    else this._pinnedOnly = i === 1;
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
                    this._refreshImageTimes();
                    this._searchEntry.set_text('');
                    this._applyFilter();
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
            const box = { emoji: this._emojiBox, kaomoji: this._kaomojiBox, symbols: this._symbolsBox }[
                tab
            ];
            const recent =
                tab === 'emoji' && !this._recentOnly ? [] : this._settings.get_strv('recent-' + tab);
            const signature = JSON.stringify([query, recent, tab === 'emoji' && this._recentOnly]);
            if (box._signature === signature) return box._hasItems;
            box._signature = signature;
            box.destroy_all_children();
            const faces = tab === 'kaomoji';
            const groups = faces
                ? [{ name: 'Kaomoji', emojis: KAOMOJI_LIST }]
                : tab === 'symbols'
                  ? SYMBOL_CATEGORIES
                  : EMOJI_CATEGORIES;
            const words = query.split(/\s+/);
            const matches = (glyph, name) => {
                const description = faces ? FACES[KAOMOJI_LIST.indexOf(glyph)] : CHAR_NAMES[glyph];
                const key = (name + ' ' + glyph + ' ' + (description || '')).toLowerCase();
                return words.every(w => key.includes(w));
            };
            let count = 0;
            const recents = { name: 'Recently used', emojis: recent };
            const sections =
                tab === 'emoji'
                    ? this._recentOnly
                        ? [recents]
                        : groups
                    : query
                      ? groups
                      : [recents, ...groups];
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
            this._emojiBox.visible = this._activeTab === 'emoji';
            this._kaomojiBox.visible = this._activeTab === 'kaomoji';
            this._symbolsBox.visible = this._activeTab === 'symbols';
            this._scopeButtons[1].label = this._activeTab === 'emoji' ? 'Recents' : 'Pinned';
            this._scope.visible = ['text', 'images', 'emoji'].includes(this._activeTab);
            this._searchEntry.hint_text = {
                text: 'Search copied text…',
                images: 'Time, date, format or dimensions…',
                emoji: 'Search emoji…',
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
            this._rebuildList();
        }

        _onImageCopied(bytes, mimeType) {
            const epoch = this._imageEpoch;
            const copiedAt = Date.now();
            const id = nextId();
            this._store.saveImageAsync(id, bytes, imagePath => {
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
                this._rebuildList();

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
                    this._schedulePaste();
                });
            } else {
                this._watcher.setText(entry.text);
                this._schedulePaste();
            }
        }

        _schedulePaste() {
            this._extension.schedulePaste(PASTE_DELAY_MS);
        }

        _onPinToggled() {
            this._trimHistory();
            this._persist();
            this._rebuildList();
        }

        _onDeleteRequested(entry) {
            this._entries = this._entries.filter(e => e.id !== entry.id);
            if (entry.type === 'image') this._store.deleteImageAsync(entry.id);
            this._persist();
            this._rebuildList();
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
            this._persist();
            this._rebuildList();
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

        _persist() {
            if (!this._loading) this._store.saveIndexAsync(this._entries);
        }

        _loadHistory() {
            this._store.loadIndexAsync(entries => {
                this._loading = false;
                const pending = this._entries.length;
                const texts = new Set(this._entries.filter(e => e.type === 'text').map(e => e.text));
                for (const entry of entries) {
                    if (entry.type === 'text' && texts.has(entry.text)) {
                        if (entry.pinned) this._entries.find(e => e.text === entry.text).pinned = true;
                    } else this._entries.push(entry);
                }
                this._trimHistory();
                if (pending || this._entries.length !== entries.length) this._persist();
                this._rebuildList();
            });
        }

        // -------------------- List rendering --------------------

        _refreshImageTimes() {
            const now = new Date();
            const counts = new Map();
            for (const { entry } of this._renderedImageItems) {
                const key = Math.floor(entry.timestamp / 60000);
                counts.set(key, (counts.get(key) ?? 0) + 1);
            }
            for (const item of this._renderedImageItems) {
                const stamp = item.entry.timestamp;
                item.label_actor.text = imageTime(stamp, counts.get(Math.floor(stamp / 60000)) > 1, now);
            }
        }

        _rebuildList() {
            this._textSection.removeAll();
            this._imageSection.removeAll();
            this._renderedTextItems = [];
            this._renderedImageItems = [];

            const sortFn = (a, b) => b.timestamp - a.timestamp;

            const addRow = (entry, section, renderedList) => {
                const item = new ShellRefinementsHistoryItem(entry);
                item.connect('activate', () => this._onItemActivated(entry));
                item.connect('pin-toggled', () => this._onPinToggled());
                item.connect('delete-requested', () => this._onDeleteRequested(entry));
                section.addMenuItem(item);
                renderedList.push(item);
            };

            for (const entry of this._entries.filter(e => e.type === 'text').sort(sortFn))
                addRow(entry, this._textSection, this._renderedTextItems);

            for (const entry of this._entries.filter(e => e.type === 'image').sort(sortFn))
                addRow(entry, this._imageSection, this._renderedImageItems);
            this._refreshImageTimes();

            this._updateTabVisibility();
        }

        _applyFilter() {
            const query = this._searchEntry.get_text().trim().toLowerCase();
            const history = ['text', 'images'].includes(this._activeTab);
            this._clearAction.visible = false;
            const recent = this._activeTab === 'emoji' && this._recentOnly;
            const secondary = history ? this._pinnedOnly : recent;
            this._scopeButtons.forEach((b, i) => (b.checked = (i === 1) === secondary));
            if (!history) {
                this._emptyLabel.visible = !this._filterCharacters(query);
                this._emptyLabel.text =
                    recent && !query ? 'No recent emoji yet' : 'No matching characters';
                return;
            }
            const images = this._activeTab === 'images';
            const items = images ? this._renderedImageItems : this._renderedTextItems;
            let count = 0;
            for (const item of items) {
                const e = item.entry;
                const date = new Date(e.timestamp);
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
                item.visible =
                    (!this._pinnedOnly || e.pinned) && (!query || index.toLowerCase().includes(query));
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

        // 'toggle-shortcut' ships empty, so this registers no accelerator until
        // the user sets one; Main.wm.addKeybinding tracks the key from there on.
        this._binding = Main.wm.addKeybinding(
            'toggle-shortcut',
            this._settings,
            Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
            Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW | Shell.ActionMode.POPUP,
            () => this._indicator.menu.toggle(),
        );
    }

    disable() {
        // First, so that disk and decode callbacks still in flight return
        // early instead of touching the objects released below.
        this.store?.destroy();

        if (this._binding) Main.wm.removeKeybinding('toggle-shortcut');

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
    schedulePaste(delayMs) {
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
                this.simulatePaste();
        });
    }

    simulatePaste() {
        const seat = global.stage.context.get_backend().get_default_seat();
        this._virtualKeyboard ??= seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
        // Send a complete chord in one turn so disable cannot interrupt a key release.
        const send = (key, state) =>
            this._virtualKeyboard.notify_keyval(GLib.get_monotonic_time(), key, state);
        send(Clutter.KEY_Control_L, Clutter.KeyState.PRESSED);
        try {
            send(Clutter.KEY_v, Clutter.KeyState.PRESSED);
            send(Clutter.KEY_v, Clutter.KeyState.RELEASED);
        } finally {
            send(Clutter.KEY_Control_L, Clutter.KeyState.RELEASED);
        }
    }
}

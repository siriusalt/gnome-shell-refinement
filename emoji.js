// Load the bundled Unicode Emoji 18.0 catalog on first use per picker.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import St from 'gi://St';

const COLUMNS = 8;
const PAGE_SIZE = COLUMNS * 5;
const icons = ['😀', '👋', '🦰', '🐻', '🍎', '🚗', '⚽', '💡', '🔣', '🏁'];
const tones = ['Default', 'Light', 'Medium-light', 'Medium', 'Medium-dark', 'Dark', 'Mixed'];
const aliases = {
    '😀': 'happy smile', '😁': 'happy smile', '😊': 'happy smile', '😂': 'lol laugh crying',
    '🤣': 'lol laugh', '🥲': 'smile tear', '😢': 'sad cry', '😭': 'sad cry',
    '😡': 'angry mad', '❤️': 'love', '💔': 'heartbreak', '👍': 'like yes', '👎': 'dislike no',
    '🙏': 'thanks thank you pray namaste', '💯': '100', '🎉': 'party celebrate congratulations',
    '✅': 'tick yes', '✔️': 'tick yes', '❌': 'no wrong', '☕': 'coffee tea', '💻': 'computer',
    '🇺🇸': 'usa america', '🇬🇧': 'uk britain', '🇳🇵': 'nepali नेपाल',
};

function loadCatalog(cancellable) {
    return new Promise((resolve, reject) => {
        const file = Gio.File.new_for_uri(import.meta.url).get_parent().get_child('emoji.json');
        file.load_bytes_async(cancellable, (source, result) => {
            try {
                const [bytes] = source.load_bytes_finish(result);
                const groups = JSON.parse(new TextDecoder().decode(bytes.toArray()));
                const entries = new Map();
                const sections = Object.entries(groups).map(([name, rows]) => {
                    const items = rows.map(([glyph, label, subgroup]) => {
                        const modifiers = name === 'People & Body'
                            ? glyph.match(/[🏻-🏿]/gu) : null;
                        const tone = !modifiers ? 0 : modifiers.length > 1 ? 6
                            : modifiers[0].codePointAt(0) - 0x1f3fa;
                        const item = { glyph, label, tone, subgroup };
                        entries.set(glyph, item);
                        return item;
                    });
                    return { name, items };
                });
                resolve({ sections, entries });
            } catch (error) {
                reject(error);
            }
        });
    });
}

function search(sections, query) {
    const words = query.replaceAll('\ufe0f', '').split(/\s+/);
    const matches = [], variants = [];
    for (const {name, items} of sections) {
        for (const item of items) {
            const {glyph, label, subgroup, tone} = item;
            item.key ??= [name, subgroup, glyph.replaceAll('\ufe0f', ''), label, aliases[glyph]]
                .join(' ').toLowerCase();
            if (words.every(word => item.key.includes(word)))
                (tone ? variants : matches).push(item);
        }
    }
    return matches.concat(variants);
}

// Reuse one page of actors, including while filtering. Search spans every
// category and skin tone. Browsing separates tones to avoid pages of repeats.
export class EmojiPicker {
    constructor(box, settings, select, clearSearch) {
        this.box = box;
        this.settings = settings;
        this.clearSearch = clearSearch;
        this.select = select;
        this.group = 0;
        this.tone = 0;
        this.message = new St.Label({
            text: 'Loading emoji…', style_class: 'shell-refinements-clip-empty-label',
            x_align: Clutter.ActorAlign.CENTER,
        });
        box.add_child(this.message);
        const cancellable = new Gio.Cancellable();
        box.connect('destroy', () => {
            this.box = null;
            this.data = this.items = null;
            cancellable.cancel();
        });
        loadCatalog(cancellable).then(data => {
            if (!this.box) return;
            this.data = data;
            this._build();
            this.filter(this.query ?? '');
        }).catch(error => {
            if (!this.box) return;
            this.message.text = 'Could not load emoji';
            console.warn('Shell Refinements: ' + error.message);
        });
    }

    _build() {
        const bar = () => {
            const row = new St.BoxLayout({ style_class: 'shell-refinements-emoji-bar' });
            this.box.add_child(row);
            return row;
        };
        function button(row, label, name, action) {
            const b = new St.Button({
                label, accessible_name: name, can_focus: true, x_expand: true,
                style_class: 'shell-refinements-emoji-choice',
            });
            b.connect('clicked', action);
            row.add_child(b);
            return b;
        }
        const groups = bar();
        const names = ['Recently used', ...this.data.sections.map(s => s.name)];
        this.categories = names.map((name, i) => {
            const b = button(groups, i ? icons[i - 1] : '◷', name, () => {
                this.group = i - 1;
                if (this.query) this.clearSearch();
                else this.filter('');
            });
            b.connect('notify::hover', () => {
                this.title.text = b.hover ? name : this.heading;
            });
            return b;
        });
        this.toneBar = bar();
        this.tones = tones.map((name, i) =>
            button(this.toneBar, ['👋', '👋🏻', '👋🏼', '👋🏽', '👋🏾', '👋🏿', 'Mixed'][i],
                name + ' skin tone', () => {
                    this.tone = i;
                    this.filter('');
                }));
        const nav = bar();
        this.title = new St.Label({
            style_class: 'shell-refinements-emoji-title', x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        nav.add_child(this.title);
        this.prev = button(nav, '‹', 'Previous emoji page', () => this.showPage(this.page - 1));
        this.counter = new St.Label({ y_align: Clutter.ActorAlign.CENTER });
        nav.add_child(this.counter);
        this.next = button(nav, '›', 'Next emoji page', () => this.showPage(this.page + 1));
        this.prev.x_expand = this.next.x_expand = false;
        this.cells = [];
        let row;
        for (let i = 0; i < PAGE_SIZE; i++) {
            if (i % COLUMNS === 0) {
                row = new St.BoxLayout({ style_class: 'shell-refinements-clip-emoji-row' });
                this.box.add_child(row);
            }
            const cell = button(row, '', '', () => {
                if (cell.label) this.select(cell.label);
            });
            cell.style_class = 'shell-refinements-clip-emoji-button';
            this.cells.push(cell);
        }
        this.box.set_child_at_index(this.message, -1);
    }

    filter(query) {
        this.query = query;
        if (!this.data) return;
        const {sections, entries} = this.data;
        const section = sections[this.group];
        const people = !query && section?.name === 'People & Body';
        this.toneBar.visible = people;
        this.tones.forEach((b, i) => b.checked = i === this.tone);
        this.categories.forEach((b, i) => b.checked = !query && i === this.group + 1);
        if (query) {
            this.items = search(sections, query);
            this.heading = this.items.length === 1 ? '1 match' : this.items.length + ' matches';
        } else if (!section) {
            this.heading = 'Recently used';
            this.items = this.settings.get_strv('recent-emoji').map(glyph =>
                entries.get(glyph) ?? {glyph, label: glyph});
        } else {
            this.heading = section.name;
            this.items = people ? section.items.filter(item => item.tone === this.tone) : section.items;
        }
        this.title.text = this.heading;
        this.message.visible = this.items.length === 0;
        this.message.text = query ? 'No matching emoji' : 'No recent emoji yet';
        this.showPage(0);
    }

    showPage(page) {
        const count = Math.ceil(this.items.length / PAGE_SIZE);
        if (page < 0 || (count && page >= count)) return;
        this.page = page;
        this.counter.text = (page + 1) + ' / ' + count;
        this.prev.visible = this.next.visible = this.counter.visible = count > 1;
        this.prev.reactive = this.prev.can_focus = page > 0;
        this.next.reactive = this.next.can_focus = page + 1 < count;
        this.prev.opacity = page > 0 ? 255 : 85;
        this.next.opacity = page + 1 < count ? 255 : 85;
        this.cells.forEach((cell, i) => {
            const item = this.items[page * PAGE_SIZE + i];
            if (i % COLUMNS === 0) cell.get_parent().visible = !!item;
            cell.reactive = cell.can_focus = !!item;
            cell.label = item?.glyph ?? '';
            cell.accessible_name = item?.label ?? '';
        });
    }
}

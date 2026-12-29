"""Build the offline picker from Unicode's versioned emoji-test.txt (see CREDITS)."""
import json
from pathlib import Path
import sys

groups = {}
seen = set()
data = Path(sys.argv[1]).read_text(encoding='utf-8')
assert '# Version: 18.0\n' in data
for line in data.splitlines():
    if line.startswith('# group: '):
        group = groups.setdefault(line[9:], [])
    elif line.startswith('# subgroup: '):
        subgroup = line[12:]
    elif line and not line.startswith('#'):
        left, description = line.split('#', 1)
        codes, status = left.split(';')
        if status.strip() not in ('fully-qualified', 'component'):
            continue
        glyph = ''.join(chr(int(code, 16)) for code in codes.split())
        display, _, name = description.split(maxsplit=2)
        assert display == glyph and glyph not in seen
        seen.add(glyph)
        group.append([glyph, name, subgroup])
assert len(seen) == 3972 and len(groups) == 10
dest = Path(__file__).resolve().parents[1] / 'emoji.json'
dest.write_text(json.dumps(groups, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')

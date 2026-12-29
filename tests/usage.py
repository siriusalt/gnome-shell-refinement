"""Run three fresh, isolated Shell sessions. Report sampled incremental private MiB."""
import json
from pathlib import Path
import re
import statistics
import subprocess
import sys
from tempfile import TemporaryDirectory

here = Path(__file__).resolve().parent
samples = {}
for run in range(3):
    with TemporaryDirectory(prefix='sr-usage-') as folder:
        result = subprocess.run([sys.executable, '-I', str(here / 'session.py'), str(here),
                                 folder, 'usage'], stdout=subprocess.PIPE,
                                stderr=subprocess.STDOUT, text=True, timeout=85)
        records = dict(re.findall(r'USAGE (\w+) (\[.*?\])', result.stdout))
        if (result.returncode or len(records) != 9 or 'INFO finished' not in result.stdout
                or re.search(r'ERROR |Clutter-CRITICAL|Gjs-CRITICAL|Shell Refinements: ', result.stdout)):
            sys.exit(result.stdout)
        for name, values in records.items():
            samples.setdefault(name, []).extend(v / 1024 for v in json.loads(values))
        print(f'Completed run {run + 1}', flush=True)

samples['mixed'] = [v for name in ('idle', 'text', 'images', 'scroll', 'emoji', 'closed')
                    for v in samples[name]]
print('Private MiB      min     mean      max   samples')
for name, values in samples.items():
    print(f'{name:10} {min(values):9.2f} {statistics.mean(values):8.2f} {max(values):8.2f} {len(values):8}')

"""Generate version-specific source from a private research workspace."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys

root = Path(__file__).resolve().parent
missing = []
for name, spec in json.loads((root / 'inputs.json').read_text()).items():
    path = root / name
    if not path.is_file():
        missing.append('Missing: ' + name)
    elif path.stat().st_size != spec['bytes'] or hashlib.sha256(path.read_bytes()).hexdigest() != spec['sha256']:
        missing.append('Different revision: ' + name)
if missing:
    raise SystemExit('\n'.join(missing) + '\nSee BUILD.md for private input requirements.')
if '--check' in sys.argv:
    print('All private inputs match.')
    sys.exit(0)

def run(*args):
    subprocess.run([sys.executable, *args], cwd=root, check=True)

image = 'build/pvl-frame-analysis/boot-callbacks.bin'
run('decompiled/PVL/lift_control.py', image, 'build/pvl-portable/init.dat', 'decompiled/PVL/pvl_control.inc')
run('decompiled/PVL/lift_frame_c.py', image, 'decompiled/PVL/pvl_prepare_frame.c')
run('decompiled/SG/portable/lift.py')
run('decompiled/SYXG2026/lift.py')

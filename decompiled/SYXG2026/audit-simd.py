"""Inspect instructions in the packaged modules. Needs LLVM with the wasm target."""
import argparse,collections,hashlib,json,re,subprocess
from pathlib import Path
here=Path(__file__).resolve().parent
work=here.parents[1]/'build/xg-analysis'
parser=argparse.ArgumentParser()
parser.add_argument('objdump',type=Path)
args=parser.parse_args()
report={}
for name,required in {
    'syxg2026':['i32x4.dot_i16x8_s','f32x4.add','f32x4.mul','f64x2.mul'],
    'sg':['i16x8.add_sat_s','i32x4.shr_s','f32x4.mul'],
    'pvl':['i16x8.sub','f32x4.mul','f64x2.mul']
}.items():
    path=work/'web-next'/(name+'.wasm')
    by_op=collections.Counter()
    examples=collections.defaultdict(set)
    fn=''
    with subprocess.Popen([args.objdump,'-d','--no-show-raw-insn',path],stdout=subprocess.PIPE) as proc:
        for line in proc.stdout:
            if b'<' in line and line.rstrip().endswith(b'>:'):
                fn=line.split(b'<',1)[1].rstrip()[:-2].decode(errors='replace')
            m=re.search(rb'\s((?:[fi]\d+x\d+|v128)\.[a-z0-9_]+)',line)
            if not m: continue
            op=m[1].decode()
            assert 'relaxed' not in op,op
            by_op[op]+=1
            if op in required:examples[op].add(fn)
        assert proc.wait()==0
    print(name,{op:by_op[op] for op in required},flush=True)
    report[name]=dict(sha256=hashlib.sha256(path.read_bytes()).hexdigest(),
        instructions=dict(sorted(by_op.items())),functions={k:sorted(v) for k,v in examples.items()})
    if name in ('xgl','sg'):
        assert any(op.startswith('i16x8.narrow_i32x4_') for op in by_op)
    missing=set(required)-set(examples)
    if missing:raise RuntimeError(f'{name}: missing {missing}, found {list(by_op)}')
(work/'simd-instructions.json').write_text(json.dumps(report,indent=2)+'\n')

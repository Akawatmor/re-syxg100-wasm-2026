from pathlib import Path
import struct,collections
from capstone import *
from capstone.x86 import *
base=0x20000000
image=bytearray(Path('build/sg-replacement/compile/original-image.bin').read_bytes())
assert image[0x1533c8:0x1533cc]==bytes.fromhex("8065fc00")
image[0x1533c8:0x1533cc]=bytes.fromhex("c645fc01")
cs=Cs(CS_ARCH_X86,CS_MODE_32); cs.detail=True
def dis(pc):
    return next(cs.disasm(bytes(image[pc:pc+15]),pc,1))
def u32(a):return struct.unpack_from('<I',image,a)[0]
def dump(start,end):
    for i in cs.disasm(bytes(image[start:end]),start):print('%06x %-9s %s'%(i.address,i.mnemonic,i.op_str))
roots=[0x2e0,0x141bb1,0x14206e,0x142109,0x14911d,0x143699,0x1437d5,0x1460a0,0x153811,0x1538c9,0x15064e]
hooks={0x7ec,0x143573,0x145488,0x145993,0x141b87,0x153db4,0x1422df,0x1422fd}
pending=roots.copy(); rows={}; tables={};indirect=[]
while pending:
    pc=pending.pop()
    while pc not in rows:
        if pc in hooks:break
        assert pc<0x900 or 0x141970<=pc<0x160000,hex(pc)
        i=dis(pc);rows[pc]=i
        op=i.mnemonic
        if op.startswith('j') or op=='call':
            a=i.operands[0]
            if a.type==X86_OP_IMM:pending.append(a.imm)
            elif op=='jmp' and a.type==X86_OP_MEM and a.mem.disp>=base:
                t=a.mem.disp-base
                while 0x141970<=u32(t)-base<0x160000:
                    tables[t]=u32(t)-base;pending.append(tables[t]);t+=4
            else:indirect.append((hex(pc),op,i.op_str))
        if op in ('ret','jmp','int3','int'):break
        pc+=i.size

# Emit Rust routines with direct function calls, local block indices and typed reads.
# No instruction decoder, executable image or dynamic dispatch in the player.
assert not indirect
dst=Path(__file__).parent
src=dst/'src'
data=dst/'data';data.mkdir(exist_ok=True)
import json
assets=Path("build/sg-port/assets")
manifest=json.loads((assets/'manifest.json').read_text())
for file in ['sg-parameters.tbl','programs.json','manifest.json']:
    (data/file).write_bytes((assets/file).read_bytes())
segments=[]
for name in manifest['bank']['sections_in_order']:
    section=manifest['assets'][name+'.bin']
    start=int(section['image_offset'],16);n=section['size']
    assert image[start:start+n]==(assets/(name+'.bin')).read_bytes()

    segments.append((start,n))
for start,n in segments:image[start:start+n]=bytes(n)
(data/'constants.bin').write_bytes(image[:0x188]+image[0x100000:0x1419ac]+image[0x1483e4:0x148404])
regs='eax ecx edx ebx esp ebp esi edi'.split()
def reg(i,r):
    name=i.reg_name(r)
    if name.startswith('st('):return int(name[3]),0
    if name.startswith('mm'):return int(name[2]),0
    if len(name)==2:
        if name[1] in 'hl':return 'acdb'.index(name[0]),8 if name[1]=='h' else 0
        name='e'+name
    return regs.index(name),0
def addr(i,a):
    m=a.mem;terms=[]
    if m.base:terms.append('self.r[%d]'%reg(i,m.base)[0])
    if m.index:terms.append('self.r[%d].wrapping_mul(%d)'%(reg(i,m.index)[0],m.scale))
    if m.disp or not terms:terms.append('0x%xu32'%(m.disp&0xffffffff))
    return terms[0]+''.join('.wrapping_add('+term+')' for term in terms[1:])
def read(i,a):
    if a.type==X86_OP_IMM:return '0x%xu32'%(a.imm&0xffffffff)
    if a.type==X86_OP_MEM:return 'self.m%d(%s)'%(a.size,addr(i,a))
    k,s=reg(i,a.reg)
    if a.size==4:return f'self.r[{k}]'
    return '((self.r[%d]>>%d)&%d)'%(k,s,(1<<(8*a.size))-1)
def write(i,a,v):
    if a.type==X86_OP_MEM:return 'self.w%d(%s,%s);'%(a.size,addr(i,a),v)
    k,s=reg(i,a.reg)
    if a.size==4:return f'self.r[{k}]={v};'
    return 'self.set(%d,%d,%d,%s);'%(k,s,(1<<(8*a.size))-1,v)
conds=dict(je='self.z',jne='!self.z',ja='!self.c&&!self.z',jb='self.c',jae='!self.c',jbe='self.c||self.z',js='self.s',jl='self.s!=self.o',jge='self.s==self.o',jg='!self.z&&self.s==self.o',jle='self.z||self.s!=self.o')
def fp(i):
    op=i.mnemonic;args=i.operands
    def value(a):
        if a.type==X86_OP_REG:return 'self.f[%d]'%reg(i,a.reg)[0]
        if op in ('fild','fisub'):return read(i,a)+' as i%d as f64'%(8*a.size)
        return 'f%d::from_bits(%s) as f64'%(8*a.size,read(i,a))
    x=value(args[0]) if args else 'self.f[1]'
    f='self.f[0]'
    if op=='fnstsw':return 'self.set(0,0,65535,self.status);'
    if op=='fxch':return 'self.f.swap(0,%d);'%reg(i,args[-1].reg)[0]
    if op=='fscale':return 'self.f[0]=self.scale();'
    if op in ('fld','fild','fldz','fld1'):return 'self.load(%s);'%({'fldz':'0.0','fld1':'1.0'}.get(op,x))
    if op in ('fst','fstp','fist','fistp'):
        if args[0].type==X86_OP_REG:stmt=x+'='+f+';'
        else:stmt=write(i,args[0],'self.integer()' if op.startswith('fi') else 'self.float().to_bits()')
    elif op.startswith('fcom'):stmt='self.compare('+x+');'
    else:
        if len(args)==2 or op.endswith('p'):dest=x;rhs=f
        else:dest=f;rhs=x
        sign={'fmul':'*','fadd':'+','fsub':'-','fisub':'-','fdiv':'/','fsubr':'-'}[op.rstrip('p')]
        lhs=dest
        if op=='fsubr':lhs,rhs=rhs,lhs
        stmt=f'{dest}=self.round({lhs}{sign}{rhs});'
    return stmt+'self.drop_float();'*(len(op)-len(op.rstrip('p')))
def translate(i):
    op=i.mnemonic;args=i.operands
    if op.startswith('f'):return fp(i)
    if op=='movq':
        a,b=args
        if a.type==X86_OP_REG:return 'self.lanes[%d]=self.m8(%s);'%(reg(i,a.reg)[0],addr(i,b))
        return 'self.w8(%s,self.lanes[%d]);'%(addr(i,a),reg(i,b.reg)[0])
    if op in ['cld','emms']:return ''
    if op=='sahf':return 'self.flags_from_ah();'
    if op=='cdq':return 'self.r[2]=(self.r[0] as i32>>31) as u32;'
    if op=='leave':return 'self.r[4]=self.r[5];self.r[5]=self.pop();'
    if op=='ret':return 'self.r[4]+=%d;return;'%(4+(args[0].imm if args else 0))
    if op=='call':return 'self.push(0x%x);self.sg_%x();if self.fault!=0{return;}'%(i.address+i.size,args[0].imm)
    if op.startswith(('rep','stos','movs')) and op not in ('movsx',):
        return 'self.copy_words(%d,%s,%s);'%({'d':4,'w':2,'b':1}[op[-1]],str('movs' in op).lower(),str('rep' in op).lower())
    a=args[0];x=read(i,a);n=a.size*8
    w=lambda v:write(i,a,v)
    y=read(i,args[1]) if len(args)>1 else '1'
    # 0x7e denotes a sequence marker, outside the 125 stored phonemes.
    # Use an unmapped key instead of the old allocator's padding byte.
    if i.address==0x14dacf:
        assert i.op_str=='cl, byte ptr [ecx + edx - 8]'
        return w('if self.r[1]>=126*32 {255} else {'+y+'}')
    if op=='push':return f'self.push({x});'
    if op=='pop':return 'let v=self.pop();'+w('v')
    if op=='lea':return w(addr(i,args[1]))
    if op in ('mov','movzx'):return w(y)
    if op=='movsx':return w(y+' as i%d as i32 as u32'%(args[1].size*8))
    if op in ('sete','setne'):return w('('+('!' if op=='setne' else '')+'self.z) as u32')
    if op=='not':return w('!'+x)
    if op in ('idiv','div'):return f'self.divide({x},{str(op=="idiv").lower()});'
    if op=='imul':
        if len(args)==1:return f'self.product({x},{n});'
        if len(args)==3:x,y=y,read(i,args[2])
        return w(f'({x}).wrapping_mul({y})')
    if op in ('cmp','add','sub','neg','adc','sbb','inc','dec'):
        if op=='neg':x,y='0',x
        sub=str(op in ('cmp','sub','neg','sbb','dec')).lower()
        carry='self.c as u32' if op in ('adc','sbb') else '0'
        expr=f'self.arithmetic({x},{y},{n},{sub},{carry},{str(op in ("inc","dec")).lower()})'
    else:
        if op=='sar':expr=f'({x} as i{n} as i32 >> ({y}&31)) as u32'
        elif op in ('shl','shr'):expr=x+('<<' if op=='shl' else '>>')+'('+y+'&31)'
        else:expr=x+dict(test='&',xor='^',**{'or':'|','and':'&'})[op]+y
        expr=f'self.logic({expr},{n})'
    return expr+';' if op in ('cmp','test') else 'let v='+expr+';'+w('v')
entries=set(roots)|{i.operands[0].imm for i in rows.values() if i.mnemonic=='call'}
def targets(i):
    a=i.operands[0]
    if a.type==X86_OP_IMM:return [a.imm]
    t=a.mem.disp-base;out=[]
    while t in tables:out.append(tables[t]);t+=4
    return out
def routine(root):
    starts={root};seen=set();todo=[root]
    while todo:
        pc=todo.pop()
        while pc not in seen:
            seen.add(pc)
            if pc in hooks:break
            i=rows[pc];pc+=i.size
            if i.mnemonic.startswith('j'):
                ts=targets(i)
                if i.mnemonic!='jmp':ts.append(pc)
                starts.update(ts);todo.extend(ts);break
            if i.mnemonic=='ret':break
    out=['#[inline(never)]',f'fn sg_{root:x}(&mut self) {{',f'    let mut block=0x{root:x}u32;','    loop {','        if self.fault!=0 || self.limit==0 {self.fail(block);return;}','        self.limit-=1; self.pc=block;','        match block {']
    for start in sorted(starts):
        out.append(f'        0x{start:x} => {{')
        pc=start
        while True:
            if pc in hooks:stmt=f'self.sg_{pc:x}();return;';stop=True
            else:
                i=rows[pc];op=i.mnemonic;pc+=i.size;stop=op=='ret' or op.startswith('j')
                if op.startswith('j'):
                    ts=targets(i)
                    if op!='jmp':stmt=f'block=if {conds[op]} {{0x{ts[0]:x}}} else {{0x{pc:x}}};'
                    elif len(ts)==1:stmt=f'block=0x{ts[0]:x};'
                    else:
                        idx=reg(i,i.operands[0].mem.index)[0]
                        stmt=f'block=match self.r[{idx}] {{'+''.join('%d=>0x%x,'%v for v in enumerate(ts))+'_=>{self.fail(block);return;}};'
                else:stmt=translate(i)
            if stmt:out.append('            '+stmt)
            if stop:break
            if pc in starts:out.append(f'            block=0x{pc:x};');break
        out.append('        }')
    out.extend(['        _=>{self.fail(block);return;}','        }','    }','}'])
    return '\n'.join(out)
with (src/'control.rs').open('w') as f:
    print('// Generated by lift.py. All branch targets are local to the Rust routine.',file=f)
    print('const SECTIONS:[(usize,usize);10]=[',file=f)
    for a,n in segments:print(f'    (0x{a:x},{n}),',file=f)
    print('];\n#[allow(unused_parens,unused_mut,unused_assignments,unreachable_patterns)]\nimpl Engine {',file=f)
    for root in sorted(entries-hooks):print(routine(root),file=f)
    print('}',file=f)
print(len(entries-hooks),'Rust routines,',len(rows),'source operations,',len(tables),'switch entries')

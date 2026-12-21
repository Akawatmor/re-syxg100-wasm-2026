from pathlib import Path
import struct,sys
from capstone import *
from capstone.x86 import *
raw=Path('Yamaha MIDI Converter/runtime/syxg50-engine.bin').read_bytes()
def u32(off):return struct.unpack_from('<I',raw,off)[0]
pe=u32(60);base=u32(pe+52);cs=Cs(CS_ARCH_X86,CS_MODE_32);cs.detail=True
def dis(start,end):
 for i in cs.disasm(raw[start:end],start):print('%06x %-8s %s'%(i.address,i.mnemonic,i.op_str))

from collections import Counter
initial=Path('build/xg-analysis/init.raw').read_bytes()
def state(a):return struct.unpack_from('<I',initial,0x17000+a)[0]
def index(a):return a-0x1000 if a>=0x5b000 else a
def decode(pc):
 i=index(pc)
 return next(cs.disasm(raw[i:i+15],pc,1))
targets=set()
for k in range(0x4e138,0x4e138+0x1000,4):
 v=u32(k)-base
 if not 0x1000<=v<0x40000:break
 targets.add(v)
print('vtable',len(targets),hex(k))
for a in [0x230a0,0x144370,0x80e0,0xbd50,0x144400]:
 targets.update(state(a+j)-base for j in range(0,0x300,4) if 0x1000<=state(a+j)-base<0x40000)
for start in [0x41990,0x41bb0,0x41bc0]:
 for at in range(start,start+128,4):
  if not 0x1000<=u32(at)-base<0x40000:break
  targets.add(u32(at)-base)
targets.update(u32(a)-base for a in range(0x41990,0x4e100,4) if 0x3700<=u32(a)-base<0x30300 and u32(a)%16==0)
roots=[0x3700,0x3790,0x181a0,0x18150,*targets]
hooks={0x17cd0,0x17d30,0x17d60,0x17d80,0x340aa,0x3392b,0x17c70,0x17180}
tables={}
pending=roots[:];rows={};indirect={};extra=set()
while pending:
 pc=pending.pop()
 while pc not in rows and pc not in hooks:
  if pc<0x1000 or pc>=0x40000:
   extra.add(pc);break
  i=decode(pc);rows[pc]=i;op=i.mnemonic
  if op in ('mov','push'):
   for operand in i.operands:
    if operand.type==X86_OP_IMM and base+0x1000<=operand.imm<base+0x33000 and (operand.imm-base)%16==0:
     roots.append(operand.imm-base);pending.append(operand.imm-base)
  if op.startswith('j') or op in ('call','loop'):
   a=i.operands[0]
   if a.type==X86_OP_IMM:pending.append(a.imm)
   elif op=='jmp' and a.type==X86_OP_MEM and base<=a.mem.disp<base+0x40000:
    t=a.mem.disp-base
    while 0x1000<=u32(t)-base<0x40000:
     tables[t]=u32(t)-base;pending.append(u32(t)-base);t+=4
   else:indirect[pc]=i.op_str
  if op in ('ret','jmp','int3','int'):break
  pc+=i.size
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
conds.update(jns='!self.s',jp='self.parity',jnp='!self.parity',loop='self.count_loop()')
def fp(i):
    op=i.mnemonic;args=i.operands
    def value(a):
        if a.type==X86_OP_REG:return 'self.f[%d]'%reg(i,a.reg)[0]
        if op in ('fild','fisub','fimul','fiadd','fidiv'):return read(i,a)+' as i%d as f64'%(8*a.size)
        return 'f%d::from_bits(%s) as f64'%(8*a.size,read(i,a))
    x=value(args[0]) if args else 'self.f[1]'
    f='self.f[0]'
    if op=='fnstsw':return 'self.set(0,0,65535,self.status);'
    if op=='fxch':return 'self.f.swap(0,%d);'%reg(i,args[-1].reg)[0]
    if op=='fscale':return 'self.f[0]=self.scale();'
    if op in ('fld','fild','fldz','fld1'):return 'self.load(%s);'%({'fldz':'0.0','fld1':'1.0'}.get(op,x))
    if op in ('fst','fstp','fist','fistp'):
        if args[0].type==X86_OP_REG:stmt=x+'='+f+';'
        else:stmt=write(i,args[0],'self.f[0] as i64 as u64' if op.startswith('fi') else 'self.float().to_bits()')
    elif op.startswith('fcom'):stmt='self.compare('+x+');'
    else:
        if len(args)==2 or op.endswith('p'):dest=x;rhs=f
        else:dest=f;rhs=x
        sign={'fimul':'*','fiadd':'+','fidiv':'/','fmul':'*','fadd':'+','fsub':'-','fisub':'-','fdiv':'/','fsubr':'-'}[op.rstrip('p')]
        lhs=dest
        if op=='fsubr':lhs,rhs=rhs,lhs
        stmt=f'{dest}=self.round({lhs}{sign}{rhs});'
    return stmt+'self.drop_float();'*(len(op)-len(op.rstrip('p')))
def translate(i):
    op=i.mnemonic;args=i.operands
    if op in ('nop','wait','fldcw','fnstcw'):return ''
    if op=='fchs':return 'self.f[0]=-self.f[0];'
    if op=='pushal':return 'self.save_regs();'
    if op=='popal':return 'self.restore_regs();'
    if op=='bswap':return write(i,args[0],read(i,args[0])+'.swap_bytes()')
    if op=='shrd':return write(i,args[0],f'((({read(i,args[1])} as u64)<<32|{read(i,args[0])} as u64)>>({read(i,args[2])}&31)) as u32')
    if op=='call' and args[0].type!=X86_OP_IMM:return f'let target={read(i,args[0])};self.push(0x{i.address+i.size:x});self.indirect(target);if self.fault!=0{{return;}}'
    if 'mm' in i.op_str:return vector(i)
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
    if op=='call' and args[0].imm==i.address+i.size:return f'self.push(0x{base+i.address+i.size:x});'
    if op=='call':return 'self.push(0x%x);self.xg_%x();if self.fault!=0{return;}'%(i.address+i.size,args[0].imm)
    if op.startswith(('rep','stos','movs')) and op not in ('movsx',):
        return 'self.copy_words(%d,%s,%s);'%({'d':4,'w':2,'b':1}[op[-1]],str('movs' in op).lower(),str('rep' in op).lower())
    a=args[0];x=read(i,a);n=a.size*8
    w=lambda v:write(i,a,v)
    y=read(i,args[1]) if len(args)>1 else '1'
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
entries=set(roots)|{i.operands[0].imm for i in rows.values() if i.mnemonic=='call' and i.operands[0].type==X86_OP_IMM}
def targets(i):
    a=i.operands[0]
    if a.type==X86_OP_IMM:return [a.imm]
    if i.address in indirect:return []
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
            if i.mnemonic.startswith('j') or i.mnemonic=='loop':
                ts=targets(i)
                if i.mnemonic!='jmp':ts.append(pc)
                starts.update(ts);todo.extend(ts);break
            if i.mnemonic=='ret':break
    suffix = '_raw' if root == 0x17000 else ''
    out=['#[inline(never)]',f'fn xg_{root:x}{suffix}(&mut self) {{',f'    let mut block=0x{root:x}u32;','    loop {','        if self.fault!=0 || self.limit==0 {self.fail(block);return;}','        self.limit-=1; self.pc=block;','        match block {']
    for start in sorted(starts):
        out.append(f'        0x{start:x} => {{')
        if root==0x1abb0 and start==0x1abff:
            out.append('            #[cfg(target_feature="simd128")]\n            if self.interpolate_u8x4(){block=if self.z {0x1ac46}else{0x1abff};continue;}')
        pc=start
        while True:
            if pc in hooks:stmt=f'self.xg_{pc:x}();return;';stop=True
            else:
                i=rows[pc];op=i.mnemonic;pc+=i.size;stop=op=='ret' or op.startswith('j') or op=='loop'
                if op.startswith('j') or op=='loop':
                    ts=targets(i)
                    if i.address in indirect:stmt=f'self.indirect({read(i,i.operands[0])});return;'
                    elif op!='jmp':stmt=f'block=if {conds[op]} {{0x{ts[0]:x}}} else {{0x{pc:x}}};'
                    elif len(ts)==1:stmt=f'block=0x{ts[0]:x};'
                    else:
                        idx=reg(i,i.operands[0].mem.index)[0]
                        stmt=f'block=match self.r[{idx}] {{'+''.join('%d=>0x%x,'%v for v in enumerate(ts))+'_=>{self.fail(block);return;}};'
                else:stmt=translate(i)
                if i.address==0x181c2:stmt+="self.mix_external();"
            if stmt:out.append('            '+stmt)
            if stop:break
            if pc in starts:out.append(f'            block=0x{pc:x};');break
        out.append('        }')
    out.extend(['        _=>{self.fail(block);return;}','        }','    }','}'])
    return '\n'.join(out)
def vector(i):
 op=i.mnemonic;a,b=i.operands[:2]
 def v(x):
  if x.type==X86_OP_REG:
   regname=i.reg_name(x.reg)
   if regname.startswith('xmm'):return 'self.x['+regname[3:]+']'
   if regname.startswith('mm'):return 'self.mm['+regname[2:]+']'
  if x.size==16:return 'self.m16('+addr(i,x)+')'
  return read(i,x)
 x,y=v(a),v(b)
 def put(expr):
  if a.type==X86_OP_MEM:return f'self.w{a.size}({addr(i,a)},{expr});'
  if x.startswith(('self.x','self.mm')):return f'{x}={expr};'
  return write(i,a,expr)
 if op in ('movaps','movups','movq'):return put(y)
 if op=='movd':return put(f'{y} as u{a.size*8}')
 if op=='movss':
  if a.type==X86_OP_MEM:return put(y+'[0]')
  if b.type==X86_OP_MEM:return put(f'[{y},0,0,0]')
  return x+'[0]='+y+'[0];'
 if op in ['mulss','addss','subss','minss','maxss']:
  return f'{x}[0]=sp({x}[0],{y}'+('[0]' if b.type==1 else '')+','+str(['addss','subss','mulss','minss','maxss'].index(op))+');'
 if op in ['mulps','addps','subps','minps','maxps','xorps']:
  return put(f'vec_op({x},{y},'+str(['addps','subps','mulps','minps','maxps','xorps'].index(op))+')')
 if op=='shufps':return put(f'shuffle({x},{y},{i.operands[2].imm})')
 if op=='movhlps':return put(f'[{y}[2],{y}[3],{x}[2],{x}[3]]')
 if op=='movlhps':return put(f'[{x}[0],{x}[1],{y}[0],{y}[1]]')
 if op=='cvtsi2ss':return f'{x}[0]=int_float({y} as i32);'
 if op=='cvttss2si':return put(f'f32::from_bits({y}[0]) as i32 as u32')
 if op=='cvtpi2ps':return put(f'convert_pair({x},{y})')
 if op in ('cvtps2pi','cvttps2pi'):return put(f'pack_pair({y})')
 if op in ('pand','por','pxor'):return put(x+dict(pand='&',por='|',pxor='^')[op]+y)
 if op in ('psrlq','psllq'):return put(f'{x}.checked_'+('shr' if op=='psrlq' else 'shl')+f'({y} as u32).unwrap_or(0)')
 return put(f'{op}({x},{y} as u64)')
src=Path(__file__).parent/'src'
with (src/'generated.rs').open('w') as f:
 print('#[allow(unused_parens,unused_mut,unused_assignments,unreachable_patterns)]\nimpl Engine {',file=f)
 print('fn indirect(&mut self,target:u32){match target{',file=f)
 for r in sorted(entries):print(f'0x{base+r:x}=>self.xg_{r:x}(),',file=f)
 print('_=>self.fail(target)}}',file=f)
 for r in sorted(entries-hooks):print(routine(r),file=f)
 print('}',file=f)
print(len(entries),len(rows),len(indirect),extra)


# Retain byte switch lookups and constant tables, excluding the PE headers and code.
lookup=bytearray(0x40000);lookup[0x3f548:0x3f5a0]=raw[0x3f548:0x3f5a0];lookup[0x3f620:0x3f680]=raw[0x3f620:0x3f680]
for pc,i in rows.items():
 for a in i.operands:
  if a.type==X86_OP_MEM and base<=a.mem.disp<base+0x40000 and i.mnemonic!='jmp':
   start=a.mem.disp-base
   end=start
   while end<start+256 and end not in rows:end+=1
   lookup[start:end]=raw[start:end]
Path('build/xg-analysis/lookup.bin').write_bytes(lookup)

#![allow(dead_code)]
use std::cell::Cell;
const B:u32=0x10000000;
const HEAP:usize=0x9700000;
const OUT:u32=0x20200000;
const STACK:u32=0x20300000;
#[derive(Default)]
pub struct Engine {
    awm_gain: Option<(f32,f32)>,
    mem: Vec<u8>,
    heap: u32, tick:u32,
    r: [u32; 8],
    mm:[u64;8],x:[[u32;4];8],parity:bool,
    f: [f64; 8],
    status: u32,
    guard: u32,
    c: bool,
    z: bool,
    s: bool,
    o: bool,
    limit: u32,
    pc: u32,
    fault: u32,
    bad: Cell<u32>,
}
include!("generated.rs");

macro_rules! access {
    ($read:ident,$write:ident,$size:literal,$ty:ty,$out:ty) => {
        #[inline]
        fn $read(&self, a: u32) -> $out {
            let p=location(a);
            if let Some(v) = self.mem.get(p..p.saturating_add($size)) {
                <$ty>::from_le_bytes(v.try_into().unwrap()) as $out
            } else {
                self.bad.set(self.pc);
                0
            }
        }
        #[inline]
        fn $write(&mut self, a: u32, v: $out) {
            let p=location(a);
            if let Some(d) = self.mem.get_mut(p..p.saturating_add($size)) {
                d.copy_from_slice(&(v as $ty).to_le_bytes());
            } else {
                self.fail(self.pc)
            }
        }
    };
}
impl Engine {
    access!(m1, w1, 1, u8, u32);
    access!(m2, w2, 2, u16, u32);
    access!(m4, w4, 4, u32, u32);
    access!(m8, w8, 8, u64, u64);
    fn fail(&mut self, p: u32) {
        if self.fault == 0 {
            self.fault = p.max(1);
        }
    }
    fn set(&mut self, i: usize, shift: u32, mask: u32, v: u32) {
        self.r[i] = (self.r[i] & !(mask << shift)) | ((v & mask) << shift);
    }
    fn push(&mut self, v: u32) {
        self.r[4] -= 4;
        self.w4(self.r[4], v);
    }
    fn pop(&mut self) -> u32 {
        let v = self.m4(self.r[4]);
        self.r[4] += 4;
        v
    }
    fn copy_words(&mut self, n: u32, mov: bool, rep: bool) {
        let count = if rep {
            std::mem::take(&mut self.r[1])
        } else {
            1
        };
        if count > self.mem.len() as u32 / n {
            self.fail(self.pc);
            return;
        }
        for _ in 0..count {
            let v = if mov {
                let p = self.r[6];
                self.r[6] += n;
                match n {
                    1 => self.m1(p),
                    2 => self.m2(p),
                    _ => self.m4(p),
                }
            } else {
                self.r[0]
            };
            let p = self.r[7];
            self.r[7] += n;
            match n {
                1 => self.w1(p, v),
                2 => self.w2(p, v),
                _ => self.w4(p, v),
            }
        }
    }
    fn flags_from_ah(&mut self) {
        self.c = self.r[0] & 256 != 0;
        self.z = self.r[0] & 0x4000 != 0;
        self.s = false;
    }
    fn logic(&mut self, v: u32, bits: u32) -> u32 {
        self.c = false;
        self.o = false;
        let v = v & (u32::MAX >> (32 - bits));
        self.s = v & (1 << (bits - 1)) != 0;
        self.parity=(v as u8).count_ones()%2==0;self.z = v == 0;
        v
    }
    fn arithmetic(
        &mut self,
        x: u32,
        y: u32,
        bits: u32,
        sub: bool,
        carry: u32,
        preserve: bool,
    ) -> u32 {
        let mask = u32::MAX >> (32 - bits);
        let y = y & mask;
        let v = (if sub {
            x.wrapping_sub(y).wrapping_sub(carry)
        } else {
            x.wrapping_add(y).wrapping_add(carry)
        }) & mask;
        if !preserve {
            self.c = if sub {
                (x as u64) < y as u64 + carry as u64
            } else {
                x as u64 + y as u64 + carry as u64 > mask as u64
            };
        }
        let sign = 1 << (bits - 1);
        self.parity=(v as u8).count_ones()%2==0;self.z = v == 0;
        self.s = v & sign != 0;
        self.o = (if sub { x ^ y } else { !(x ^ y) }) & (x ^ v) & sign != 0;
        v
    }
    fn product(&mut self, x: u32, bits: u32) {
        if bits == 8 {
            self.set(
                0,
                0,
                65535,
                ((self.r[0] as i8 as i32) * (x as i8 as i32)) as u32,
            );
        } else {
            let v = (self.r[0] as i32 as i64) * (x as i32 as i64);
            self.r[0] = v as u32;
            self.r[2] = (v >> 32) as u32;
        }
    }
    fn divide(&mut self, x: u32, signed: bool) {
        if x == 0 {
            self.fail(self.pc);
            return;
        }
        let v = ((self.r[2] as u64) << 32) | self.r[0] as u64;
        if signed {
            let y = x as i32 as i64;
            self.r[0] = (v as i64).wrapping_div(y) as u32;
            self.r[2] = (v as i64).wrapping_rem(y) as u32;
        } else {
            self.r[0] = (v / x as u64) as u32;
            self.r[2] = (v % x as u64) as u32;
        }
    }
    fn load(&mut self, x: f64) {
        self.f.rotate_right(1);
        self.f[0] = x;
    }
    fn drop_float(&mut self) {
        self.f.rotate_left(1);
        self.f[7] = 0.0;
    }
    fn compare(&mut self, x: f64) {
        let v = self.f[0];
        self.status = if v < x {
            0x100
        } else if v == x {
            0x4000
        } else if v > x {
            0
        } else {
            0x4500
        };
    }
    // VFM sets the precision to 24 significant bits and rounds towards zero.
    fn round(&self, x: f64) -> f64 {
        if self.guard == 0 {
            x
        } else {
            f64::from_bits(x.to_bits() & !((1u64 << 29) - 1))
        }
    }
    fn float(&self) -> f32 {
        let x = self.f[0];
        let y = x as f32;
        if self.guard != 0 && (y as f64).abs() > x.abs() {
            f32::from_bits(y.to_bits() - 1)
        } else {
            y
        }
    }
    fn integer(&self) -> u32 {
        let v = if self.guard != 0 {
            self.f[0].trunc()
        } else {
            self.f[0].round_ties_even()
        };
        if v >= -2147483648.0 && v < 2147483648.0 {
            v as i32 as u32
        } else {
            0x80000000
        }
    }
    fn scale(&self) -> f64 {
        self.f[0] * 2.0f64.powi((self.f[1] as i32).clamp(-1024, 1024))
    }
    fn count_loop(&mut self)->bool{self.r[1]=self.r[1].wrapping_sub(1);self.r[1]!=0}
    fn save_regs(&mut self){for v in self.r{self.push(v);}}
    fn restore_regs(&mut self){for i in (0..8).rev(){let v=self.pop();if i!=4{self.r[i]=v;}}}
    fn m16(&self,a:u32)->[u32;4]{
        let p=location(a);
        if let Some(buf)=self.mem.get(p..p.saturating_add(16)){
            return unsafe {std::ptr::read_unaligned(buf.as_ptr().cast::<[u32;4]>())}.map(u32::from_le);
        }
        std::array::from_fn(|i|self.m4(a+4*i as u32))
    }
    fn w16(&mut self,a:u32,v:[u32;4]){
        let p=location(a);
        if let Some(buf)=self.mem.get_mut(p..p.saturating_add(16)){
            unsafe {std::ptr::write_unaligned(buf.as_mut_ptr().cast::<[u32;4]>(),v.map(u32::to_le))};
        }else{for (i,x) in v.into_iter().enumerate(){self.w4(a+4*i as u32,x);}}
    }
    fn xg_17cd0(&mut self){self.guard+=1;self.pop();}
    fn xg_17d30(&mut self){self.guard-=1;self.pop();}
    fn xg_17d60(&mut self){self.pop();}
    fn xg_17d80(&mut self){self.r[0]=0;self.pop();}
    fn xg_17180(&mut self){self.r[0]=1;self.pop();}
    fn xg_17c70(&mut self){
        self.pop();let p=location(self.m4(self.r[4]));let n=self.m4(self.r[4]+4)as usize;
        if let Some(s)=self.mem.get_mut(p..p.saturating_add(n)){s.fill(0)}else{self.fail(self.pc);}
    }
    fn xg_340aa(&mut self){self.pop();let n=self.m4(self.r[4]);if n>0x80000||self.heap+n>0x201f0000{self.fail(0x340aa);return;} self.r[0]=self.heap;self.heap=(self.heap+n+31)&!15;}
    fn xg_3392b(&mut self){self.pop();}
}
fn location(a:u32)->usize{if a>=0x20000000{HEAP+(a-0x20000000)as usize}else{a.wrapping_sub(B)as usize}}
fn sp(a:u32,b:u32,op:u32)->u32{
    let x=f32::from_bits(a)as f64;let y=f32::from_bits(b)as f64;
    let z=match op{0=>x+y,1=>x-y,2=>x*y,3=>x.min(y),4=>x.max(y),_=>return a^b};
    let v=z as f32;let mut bits=v.to_bits();
    // A very small opposite-sign addend can disappear even in f64.
    // Recover the residual when the sum lies exactly on a float32 boundary.
    let mut away=(v as f64).abs()>z.abs();
    if op<2 && z==v as f64 && z!=0.0 {
        let t=if op==0{y}else{-y};
        let residual=if x.abs()>=t.abs(){(x-z)+t}else{(t-z)+x};
        away=residual!=0.0 && residual.is_sign_negative()!=z.is_sign_negative();
    }
    if away{bits-=1;}
    if bits&0x7f800000==0{bits&0x80000000}else{bits}
}
#[cfg(target_feature="simd128")]
include!("simd.rs");
#[cfg(not(target_feature="simd128"))]
fn vec_op(a:[u32;4],b:[u32;4],op:u32)->[u32;4]{std::array::from_fn(|i|sp(a[i],b[i],op))}
fn shuffle(a:[u32;4],b:[u32;4],mask:usize)->[u32;4]{[a[mask&3],a[(mask>>2)&3],b[(mask>>4)&3],b[mask>>6]]}
fn pack_pair(x:[u32;4])->u64{f32::from_bits(x[0])as i32 as u32 as u64|((f32::from_bits(x[1])as i32 as u32 as u64)<<32)}
fn int_float(x:i32)->u32{let f=x as f32;f.to_bits()-((f as f64).abs()>(x as f64).abs()) as u32}
fn convert_pair(x:[u32;4],y:u64)->[u32;4]{[int_float(y as i32),int_float((y>>32)as i32),x[2],x[3]]}
fn pair(a:u64,b:u64,f:impl Fn(u32,u32)->u32)->u64{f(a as u32,b as u32)as u64|((f((a>>32)as u32,(b>>32)as u32)as u64)<<32)}
fn paddd(a:u64,b:u64)->u64{pair(a,b,u32::wrapping_add)}
fn psubd(a:u64,b:u64)->u64{pair(a,b,u32::wrapping_sub)}
fn pslld(a:u64,b:u64)->u64{pair(a,0,|x,_|x.checked_shl(b as u32).unwrap_or(0))}
fn paddw(a:u64,b:u64)->u64{words(a,b,u16::wrapping_add)}
fn psubw(a:u64,b:u64)->u64{words(a,b,u16::wrapping_sub)}
fn words(a:u64,b:u64,f:impl Fn(u16,u16)->u16)->u64{(0..4).fold(0,|v,i|v|((f((a>>(16*i))as u16,(b>>(16*i))as u16)as u64)<<(16*i)))}
fn punpcklwd(a:u64,b:u64)->u64{(a&65535)|((b&65535)<<16)|((a&0xffff0000)<<16)|((b&0xffff0000)<<32)}
fn punpcklbw(a:u64,b:u64)->u64{(0..4).fold(0,|v,i|v|((((a>>(8*i))&255)|(((b>>(8*i))&255)<<8))<<(16*i)))}
#[cfg(not(target_feature="simd128"))]
fn pmaddwd(a:u64,b:u64)->u64{pair(a,b,|x,y|((x as i16 as i32)*(y as i16 as i32)).wrapping_add((x as i32>>16)*(y as i32>>16))as u32)}
impl Engine {
    fn invoke(&mut self,f:fn(&mut Self),this:u32,args:&[u32]){
        self.limit=5_000_000;self.r=[0;8];self.r[4]=STACK;self.r[1]=this;
        for &v in args.iter().rev(){self.push(v);}
        self.push(0);f(self);
        if self.bad.get()!=0{self.fail(self.bad.get());}
    }
    pub fn midi(&mut self,msg:u32){self.invoke(Self::xg_3700,0,&[0x20000190,msg]);}
    fn xg_17000(&mut self) {
        // Select the GalaxyEP stereo pair before the native key and velocity
        // checks. The native routine saves the chosen element pointers per note.
        const PANEL: u32 = 0x15700000;
        let part = self.m4(self.r[4].wrapping_add(4));
        let note = self.m4(self.r[4].wrapping_add(12));
        let voice = self.m4(part.wrapping_add(0xe4));
        if voice >= PANEL && self.m4(PANEL) == u32::from_le_bytes(*b"PVB1")
            && voice == self.m4(PANEL + 4) && self.m1(note+2) >= self.m1(PANEL + 12)
        {
            let old = [self.m4(part+0xe8),self.m4(part+0xec)];
            let alternate = self.m4(PANEL+8);
            self.w4(part+0xe4,alternate);
            self.w4(part+0xe8,alternate+2);
            self.w4(part+0xec,alternate+2+78);
            self.xg_17000_raw();
            self.w4(part+0xe4,voice);
            self.w4(part+0xe8,old[0]);
            self.w4(part+0xec,old[1]);
        } else {
            self.xg_17000_raw();
        }
    }
    pub fn sysex(&mut self,msg:&[u8]){
        let p=location(OUT+0x1000);self.mem[p..p+msg.len()].copy_from_slice(msg);
        self.invoke(Self::xg_3790,0,&[0x20000190,OUT+0x1000,msg.len()as u32]);
    }
    // Reserved scratch after the external planes. Keep the Engine layout
    // stable for mu-parts.mjs and leave isolated dry renderers unprocessed.
    fn limit_awm(&mut self,dst:u32){
        let extra=OUT+0x13000;
        let state=OUT+0x14000;
        let mut gain=f32::from_bits(self.m4(state));
        if gain==0.0{return;}
        let mut peak=0f32;
        for j in 0..1024 {
            let at=dst+j*4;
            let send=extra+j*4;
            let mut x=f32::from_bits(self.m4(at));
            let plus=self.m4(send);
            if plus!=0 {
                x+=f32::from_bits(plus);
                self.w4(send,0);
                self.w4(at,x.to_bits());
            }
            if !x.is_finite(){self.w4(at,0);continue;}
            peak=peak.max(x.abs());
        }
        const CEILING:f32=32768.0*0.89125094;
        if gain==1.0 && peak<=CEILING{return;}
        let target=if peak>CEILING{CEILING/peak}else{1.0};
        let begin=gain.min(target);
        // Linked gain for all four stereo buses, 100 ms release at 44.1 kHz.
        gain=target.min(begin+(1.0-begin)*0.028608);
        if gain>0.99999 && target==1.0{gain=1.0;}
        for j in 0..1024 {
            let at=dst+j*4;
            let g=begin+(gain-begin)*((j%128+1)as f32/128.0);
            self.w4(at,(f32::from_bits(self.m4(at))*g).to_bits());
        }
        self.w4(state,gain.to_bits());
    }
    fn mix_external(&mut self){
        let src=OUT+0x12000;
        let dst=self.m4(0x20006c44);
        // Scale only the internal dry and send buses before adding SG and PVL.
        if let Some((start,end))=self.awm_gain {
            if start!=1.0 || end!=1.0 {
                for plane in 0..8 {
                    for i in 0..128 {
                        let at=dst+4*(128*plane+i);
                        let gain=start+(end-start)*((i+1) as f32/128.0);
                        let sample=f32::from_bits(self.m4(at));
                        self.w4(at,(sample*gain).to_bits());
                    }
                }
            }
            self.awm_gain=Some((end,end));
        }
        self.limit_awm(dst);
        #[cfg(target_feature="simd128")]
        for offset in (0..8*128*4).step_by(16){
            let v=self.m16(src+offset);
            if v==[0;4]{continue}
            let old=self.m16(dst+offset);
            let mut sum=vec_op(old,v,0);
            for i in 0..4 {if v[i]==0 {sum[i]=old[i];}}
            self.w16(dst+offset,sum);
            self.w16(src+offset,[0;4]);
        }
        #[cfg(not(target_feature="simd128"))]
        for offset in (0..8*128*4).step_by(4){
            let sample=self.m4(src+offset);
            if sample!=0 {
                self.w4(dst+offset,sp(self.m4(dst+offset),sample,0));
                self.w4(src+offset,0);
            }
        }
    }
    pub fn block(&mut self,dst:&mut [f32]){
        self.tick+=128;if self.tick>=441{self.tick-=441;self.invoke(Self::xg_3810,0,&[0x20000190]);}
        self.w4(OUT,OUT+16);self.w4(OUT+4,OUT+16+512);
        self.invoke(Self::xg_181a0,0x20006c40,&[OUT]);
        for j in 0..128 {for c in 0..2{dst[j*2+c]=f32::from_bits(self.m4(OUT+16+512*c as u32+4*j as u32));}}
    }
}
#[cfg(not(target_arch="wasm32"))]
fn main(){
    use std::fs;
    let mut e=Engine::default();
    e.mem=vec![0;HEAP+0x310000];
    let data=fs::read("build/xg-analysis/init.raw").unwrap();
    e.mem[..0x40000].copy_from_slice(&fs::read("build/xg-analysis/lookup.bin").unwrap());
    e.mem[0x40000..0x57000].copy_from_slice(&data[..0x17000]);
    e.mem[HEAP..HEAP+data.len()-0x17000].copy_from_slice(&data[0x17000..]);
    e.heap=0x20144bf0;
    let rom=fs::read("Yamaha MIDI Converter/runtime/syxg50-engine.bin").unwrap();
    e.mem[0x5b000..rom.len()+0x1000].copy_from_slice(&rom[0x5a000..]);
    let timeline=fs::read("build/xg-analysis/reference/xg-native.yxm").unwrap();
    let read=|at:usize|u32::from_le_bytes(timeline[at..at+4].try_into().unwrap())as usize;
    let mut at=16;let mut out=vec![];
    for pos in (0..read(8)).step_by(128){
        while at<timeline.len() && read(at)<pos+128 {
            let n=read(at+4);let b=&timeline[at+8..at+8+n];at+=8+n;
            if b[0]==240{e.sysex(b);}else{let mut m=[0;4];m[..n].copy_from_slice(b);e.midi(u32::from_le_bytes(m));}
            if e.fault!=0{eprintln!("event {b:x?}");break;}
        }
        let mut buf=[0.0;256];if e.fault==0{e.block(&mut buf);}
        if e.fault!=0{eprintln!("fault {:x} pc {:x} at {} regs {:x?}",e.fault,e.pc,pos,e.r);break;}
        if pos==8576{eprintln!("first samples {:?}",&buf[..8]);fs::write("build/xg-analysis/rust-note.raw",&e.mem[HEAP..HEAP+0x144bf0]).unwrap();}
        for v in buf{out.extend(v.to_le_bytes());}
    }
    eprintln!("{} frames",out.len()/8);fs::write("build/xg-analysis/rust.pcm",out).unwrap();
}




#[no_mangle]
pub extern "C" fn awm_create()->*mut Engine{
    let e=Engine{mem:vec![0;HEAP+0x310000],heap:0x20144bf0,..Default::default()};
    Box::into_raw(Box::new(e))
}
#[no_mangle]
pub unsafe extern "C" fn awm_free(e:*mut Engine){if !e.is_null(){drop(Box::from_raw(e));}}
#[no_mangle]
pub extern "C" fn awm_data(e:&mut Engine)->*mut u8{e.mem.as_mut_ptr()}
#[no_mangle]
pub extern "C" fn awm_midi(e:&mut Engine,msg:u32)->u32{e.midi(msg);e.fault}
#[no_mangle]
pub extern "C" fn awm_message(e:&mut Engine)->*mut u8{e.mem[location(OUT+0x1000)..].as_mut_ptr()}
#[no_mangle]
pub extern "C" fn awm_sysex(e:&mut Engine,n:u32)->u32{
    if n==0||n>65536{return u32::MAX;}
    e.invoke(Engine::xg_3790,0,&[0x20000190,OUT+0x1000,n]);e.fault
}
#[no_mangle]
pub extern "C" fn awm_audio(e:&mut Engine)->u32{
    let mut block=[0.0;256];e.block(&mut block);
    for (i,x) in block.into_iter().enumerate(){e.w4(OUT+0x800+i as u32*4,x.to_bits());}
    e.fault
}
#[no_mangle]
pub extern "C" fn awm_output(e:&mut Engine)->*mut u8{e.mem[location(OUT+0x800)..].as_mut_ptr()}


#[no_mangle]
pub extern "C" fn awm_buses(e:&mut Engine)->*mut u8{e.mem[location(OUT+0x12000)..].as_mut_ptr()}


#[no_mangle]
pub extern "C" fn awm_set_gain(e:&mut Engine, gain:f32){
    if gain.is_finite(){
        let target=gain.clamp(0.0,2.0);
        e.awm_gain=Some((e.awm_gain.map_or(target,|v|v.1),target));
    }
}

#[no_mangle]
pub extern "C" fn awm_part_buses(e:&mut Engine)->*mut u8 {
    e.w4(OUT+0x14000,1f32.to_bits());
    e.mem[location(OUT+0x13000)..].as_mut_ptr()
}

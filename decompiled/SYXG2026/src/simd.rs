use core::arch::wasm32::*;

// SSE round-toward-zero with FTZ. Keep a signed residual for additions
// even when the smaller operand would disappear in a double precision sum.
#[inline]
fn vec_op(a:[u32;4],b:[u32;4],op:u32)->[u32;4] {
    if op>=3 {return std::array::from_fn(|i|sp(a[i],b[i],op))}
    unsafe {
        let x=v128_load(a.as_ptr().cast());
        let y=v128_load(b.as_ptr().cast());
        let (z,adjust)=if op==2 {
            let z=f32x4_mul(x,y);
            let away=|a,b,c| {
                let wide=f64x2_mul(f64x2_promote_low_f32x4(a),f64x2_promote_low_f32x4(b));
                f64x2_gt(f64x2_abs(f64x2_promote_low_f32x4(c)),f64x2_abs(wide))
            };
            let hi=|v|i32x4_shuffle::<2,3,2,3>(v,v);
            (z,i32x4_shuffle::<0,2,4,6>(away(x,y,z),away(hi(x),hi(y),hi(z))))
        } else {
            let t=if op==1 {f32x4_neg(y)}else{y};
            let z=f32x4_add(x,t);
            if v128_any_true(f32x4_ge(f32x4_abs(z),f32x4_splat(f32::INFINITY))) {
                return std::array::from_fn(|i|sp(a[i],b[i],op))
            }
            let large=f32x4_ge(f32x4_abs(x),f32x4_abs(t));
            let residual=f32x4_add(f32x4_sub(v128_bitselect(x,t,large),z),v128_bitselect(t,x,large));
            let opposite=i32x4_shr(v128_xor(residual,z),31);
            (z,v128_and(opposite,f32x4_ne(residual,f32x4_splat(0.0))))
        };
        let r=i32x4_add(z,adjust);
        let tiny=i32x4_eq(v128_and(r,u32x4_splat(0x7f800000)),i32x4_splat(0));
        core::mem::transmute(v128_bitselect(v128_and(r,u32x4_splat(0x80000000)),r,tiny))
    }
}
#[inline]
fn pmaddwd(a:u64,b:u64)->u64 {
    u64x2_extract_lane::<0>(i32x4_dot_i16x8(u64x2(a,0),u64x2(b,0)))
}

// Fuse four adjacent independent PCM reads. The translated loop still handles
// short tails, wrapped sample positions and loop corrections at 0x1ac48.
impl Engine {
    fn interpolate_u8x4(&mut self)->bool {
        let remaining=self.r[1].wrapping_neg();
        if !(4..=128).contains(&remaining) || self.limit<7 {return false}
        let voice=self.r[3];
        let source=self.m4(voice+0x68);
        let end=self.m4(voice+0x70);
        let step=self.m4(voice+0x84);
        let dest=self.m4(voice+0x10);
        let (mut pos,mut frac)=(self.r[7],self.r[6]);
        let mut weights=[0u32;4];
        let mut addresses=[0u32;4];
        let mut increment=0;
        let mut pair=self.mm[1];
        for i in 0..4 {
            addresses[i]=source.wrapping_add(pos);
            weights[i]=pair as u32;
            pair=paddw(pair,self.mm[2])&self.mm[3];
            frac=frac.wrapping_add(step);
            increment=frac>>15;
            pos=pos.wrapping_add(increment);
            frac&=0x7fff;
            if pos as i32>=end as i32{return false}
        }
        let bytes=addresses.map(|addr|self.m2(addr) as u16);
        let pairs=u16x8(bytes[0],bytes[1],bytes[2],bytes[3],0,0,0,0);
        let pcm=i16x8_shl(i16x8_sub(u16x8_extend_low_u8x16(pairs),i16x8_splat(128)),8);
        let coefficients=u32x4(weights[0],weights[1],weights[2],weights[3]);
        let mixed=i32x4_dot_i16x8(pcm,coefficients);
        let result:[u32;4]=unsafe{core::mem::transmute(mixed)};
        self.w16(dest+4*(128-remaining),result);
        self.mm[0]=result[3] as u64;
        self.mm[1]=pair;
        self.mm[4]=bytes[3] as u64;
        self.r[0]=increment;
        self.r[2]=dest;
        self.r[6]=frac;
        self.r[7]=pos;
        self.r[1]=self.arithmetic(self.r[1]+3,1,32,false,0,false);
        self.limit-=7;
        true
    }
}

export function requireSimd(){
  // () -> v128 { i32.const 0; i32x4.splat }
  const probe=new Uint8Array([0,97,115,109,1,0,0,0,1,5,1,96,0,1,123,3,2,1,0,10,8,1,6,0,65,0,253,17,11]);
  if(!globalThis.WebAssembly?.validate?.(probe))
    throw Error('This browser requires WebAssembly SIMD128 support.');
}

//! Native catalogue export. Run with the two local dump paths, AN first.
use plg_rust::{an::An, dx::Dx};
fn main() {
    let mut args = std::env::args().skip(1);
    let an = An::open(&args.next().expect("AN dump")).unwrap();
    let dx = Dx::open(&args.next().expect("DX dump")).unwrap();
    for m in 0..128 {
        for l in 0..128 {
            for p in 0..128 {
                if let Some((id, name)) = an.voice(m, l, p) {
                    println!("AN\t{m}\t{l}\t{p}\t{id}\t{}", name.trim())
                }
                if dx.supports(m, l, p) {
                    println!(
                        "DX\t{m}\t{l}\t{p}\t-\t{}",
                        dx.name(m, l, p).expect("Missing SCI1 name").trim()
                    )
                }
            }
        }
    }
}

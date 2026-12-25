mod ap;
use std::{env, fs, path::Path};
fn main() {
    let argv: Vec<_> = env::args().collect();
    let rom = Path::new(&argv[1]);
    let path = Path::new(&argv[2]);
    let wave: Vec<u8> = ["x575810.ic09", "x575910.ic11"]
        .iter()
        .flat_map(|n| fs::read(rom.join(n)).unwrap())
        .collect();
    assert_eq!(wave.len(), 0x1000000);
    let txt = fs::read_to_string(path.join("registers.csv")).unwrap();
    let mut total = 0;
    for (chip, file) in ["first.pcm", "second.pcm"].iter().enumerate() {
        let mut lanes = vec![ap::Lane::default(); 32];
        let mut ev = txt
            .lines()
            .filter_map(|l| {
                let f: Vec<_> = l.split(',').collect();
                if f[1].parse::<usize>().unwrap() != chip {
                    return None;
                }
                Some((
                    f[0].parse::<usize>().unwrap(),
                    f[2].parse::<usize>().unwrap(),
                    usize::from_str_radix(f[3], 16).unwrap(),
                    u16::from_str_radix(f[4], 16).unwrap(),
                ))
            })
            .peekable();
        let reference = fs::read(path.join(file)).unwrap();
        let mut bad = 0;
        let mut peak = 0;
        for (frame, bytes) in reference.chunks_exact(8).enumerate() {
            while let Some(&(t, ch, n, v)) = ev.peek() {
                if t > frame {
                    break;
                }
                lanes[ch].write(n, v);
                ev.next();
            }
            let mut val = [0i32; 2];
            for lane in &mut lanes {
                let x = lane.frame(&wave);
                for k in 0..2 {
                    val[k] += x[k];
                }
            }
            for k in 0..2 {
                let a = val[k] >> 8;
                let b = i32::from_le_bytes(bytes[4 * k..4 * k + 4].try_into().unwrap());
                peak = peak.max(a.abs());
                if a != b {
                    if bad < 3 {
                        println!("frame {frame} side {k}: {a} != {b}")
                    }
                    bad += 1
                }
            }
        }
        println!(
            "{file} {} samples peak {peak} errors {bad}",
            reference.len() / 4
        );
        total += bad;
    }
    assert_eq!(total, 0);
}

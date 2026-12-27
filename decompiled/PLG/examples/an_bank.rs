use plg_rust::an::An;
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = std::env::args_os().collect();
    if args.len() != 3 { return Err("Usage: an_bank IC3.bin an-private.dat".into()); }
    let bank = An::export_bank(std::fs::read(&args[1])?)?;
    An::from_bank(&bank)?;
    std::fs::write(&args[2], bank)?;
    Ok(())
}

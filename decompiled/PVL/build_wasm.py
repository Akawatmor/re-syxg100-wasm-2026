"""Build the portable C engine with an existing Emscripten upstream directory."""
import argparse
from pathlib import Path
from subprocess import run

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("upstream", type=Path)
parser.add_argument("output", type=Path)
parser.add_argument("--simd128", action="store_true")
args = parser.parse_args()
root = Path(__file__).resolve().parent
sysroot = args.upstream / "emscripten/cache/sysroot"
lib = sysroot / "lib/wasm32-emscripten/libc.a"
objects = []
for name in ("pvl_render", "pvl_patch", "pvl_prepare_frame", "pvl_engine"):
    obj = args.output.with_suffix("." + name + ".o")
    run([args.upstream / "bin/clang", "--target=wasm32-unknown-emscripten",
         f"--sysroot={sysroot}", "-std=c11", *(["-O3","-msimd128"] if args.simd128 else ["-O2"]), "-ffp-contract=off",
         "-Wall", "-Wextra", "-Werror", "-c", root / (name + ".c"), "-o", obj], check=True)
    objects.append(obj)
run([args.upstream / "bin/wasm-ld", "--no-entry", "--export-all",
     "--initial-memory=8388608", "-z", "stack-size=262144", *objects, lib, lib.with_name("libcompiler_rt.a"), "-o", args.output], check=True)

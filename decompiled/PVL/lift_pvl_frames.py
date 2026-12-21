"""Compile captured PVL frame routines into C++ operations."""

import argparse
from pathlib import Path
import struct

from capstone import Cs, CS_ARCH_X86, CS_MODE_32
from capstone.x86 import X86_OP_IMM, X86_OP_MEM, X86_OP_REG

IMAGE_BYTES = 0x1AECDC
HEADER = struct.Struct("<10I")
EPILOGUE = bytes.fromhex("5e5f8be55d8be35bc3")
REGISTERS = ("eax", "ecx", "edx", "ebx", "esp", "ebp", "esi", "edi")
INTEGER_TYPES = {1: "std::uint8_t", 2: "std::uint16_t",
                 4: "std::uint32_t", 8: "std::uint64_t", 16: "__m128"}


def constant(value):
    return f"0x{value & 0xffffffff:x}u"


class Instruction:
    def __init__(self, insn, base, entry):
        self.insn = insn
        self.base = base
        self.entry = entry

    def number(self, value):
        if self.base <= value < self.base + IMAGE_BYTES:
            return f"(f.base + {constant(value - self.base)})"
        return constant(value)

    def register(self, index):
        name = self.insn.reg_name(index)
        if name in REGISTERS:
            return f"f.r[{REGISTERS.index(name)}]"
        if name.startswith("xmm"):
            return f"f.x[{name[3:]}]"
        if name.startswith("mm"):
            return f"f.m[{name[2:]}]"
        if name.startswith("st("):
            return f"f.st({name[3:-1]})"
        raise ValueError(f"unsupported PVL register {name}")

    def address(self, operand):
        if operand.type != X86_OP_MEM or operand.mem.segment:
            raise ValueError("expected flat image or scratch memory")
        mem = operand.mem
        parts = []
        if mem.base:
            parts.append(self.register(mem.base))
        if mem.index:
            parts.append(f"{self.register(mem.index)} * {mem.scale}u")
        if mem.disp or not parts:
            parts.append(self.number(mem.disp & 0xffffffff))
        return " + ".join(parts)

    def get(self, operand, kind=None):
        if operand.type == X86_OP_REG:
            return self.register(operand.reg)
        if operand.type == X86_OP_IMM:
            return self.number(operand.imm & 0xffffffff)
        return f"f.load<{kind or INTEGER_TYPES[operand.size]}>({self.address(operand)})"

    def set(self, operand, value, kind=None):
        if operand.type == X86_OP_REG:
            return f"{self.register(operand.reg)} = {value};"
        return (f"f.store<{kind or INTEGER_TYPES[operand.size]}>"
                f"({self.address(operand)}, {value});")

    def relocs(self):
        ins = self.insn
        for offset, length in ((ins.imm_offset, ins.imm_size),
                               (ins.disp_offset, ins.disp_size)):
            if length == 4:
                word = struct.unpack_from("<I", ins.bytes, offset)[0]
                if self.base <= word < self.base + IMAGE_BYTES:
                    yield ins.address - self.entry + offset

    def statement(self):
        name = self.insn.mnemonic
        args = self.insn.operands
        if name in ("prefetchnta", "prefetcht0", "nop", "emms"):
            return ""
        if name == "ret":
            return "return;"
        if name in ("jmp", "je", "jne"):
            prefix = {"jmp": "", "je": "if (f.zero) ", "jne": "if (!f.zero) "}[name]
            return f"{prefix}goto at_{args[0].imm - self.entry:04x};"
        if name == "call":
            return f"f.call({self.get(args[0])});"
        if name == "push":
            return f"f.push({self.get(args[0])});"
        if name == "pop":
            return self.set(args[0], "f.pop()")
        if name == "lea":
            return self.set(args[0], self.address(args[1]))
        if name in ("mov", "movaps", "movups", "movntps", "movq"):
            return self.set(args[0], self.get(args[1]))
        if name == "movd":
            size = INTEGER_TYPES[args[0].size]
            return self.set(args[0], f"static_cast<{size}>({self.get(args[1])})")
        if name == "movss" and args[1].type == X86_OP_MEM:
            return self.set(args[0], f"_mm_set_ss({self.get(args[1], 'float')})")
        if name in ("test", "cmp"):
            operation = "==" if name == "cmp" else "&"
            expr = f"{self.get(args[0])} {operation} {self.get(args[1])}"
            return f"f.zero = ({expr}){'' if name == 'cmp' else ' == 0'};"
        if name in ("add", "sub", "and", "or", "xor", "shr", "shl"):
            operation = {"add": "+", "sub": "-", "and": "&", "or": "|",
                         "xor": "^", "shr": ">>", "shl": "<<"}[name]
            expr = f"{self.get(args[0])} {operation} {self.get(args[1])}"
            return f"{self.set(args[0], expr)} f.zero = {self.get(args[0])} == 0;"
        if name in ("addps", "subps", "mulps", "minps", "maxps", "andps", "andnps",
                    "orps", "xorps", "cmpnltps", "cmpltps", "cmpnleps", "cmpleps"):
            intrinsic = "andnot" if name == "andnps" else name[:-2]
            return self.set(args[0], f"_mm_{intrinsic}_ps({self.get(args[0])}, {self.get(args[1])})")
        if name == "shufps":
            return self.set(args[0], f"_mm_shuffle_ps({self.get(args[0])}, "
                                      f"{self.get(args[1])}, {self.get(args[2])})")
        if name == "cvtps2pi":
            return self.set(args[0], f"toLowInts({self.get(args[1])})")
        if name == "cvtpi2ps":
            return self.set(args[0], f"fromLowInts({self.get(args[0])}, {self.get(args[1])})")
        if name in ("packssdw", "paddw", "paddd", "psllw", "psrlq", "pand", "pxor"):
            left, right = self.get(args[0]), self.get(args[1])
            expr = {
                "packssdw": f"packSignedWords({left}, {right})",
                "paddw": f"packedAdd<16>({left}, {right})",
                "paddd": f"packedAdd<32>({left}, {right})",
                "psllw": f"shiftWords({left}, {right})",
                "psrlq": f"{left} >> {right}",
                "pand": f"{left} & {right}",
                "pxor": f"{left} ^ {right}",
            }[name]
            return self.set(args[0], expr)
        if name == "fxch":
            return f"std::swap(f.st(), {self.get(args[-1])});"
        if name == "fild":
            return f"f.pushFp({self.get(args[0], 'std::int32_t')});"
        if name == "fistp":
            return self.set(args[0], "roundFpToInt(f.popFp())", "std::int32_t")
        if name in ("fld", "fstp", "fmul", "fadd", "fsub"):
            kind = {4: "float", 8: "double", 10: "long double"}[args[0].size]
            operand = self.get(args[0], kind)
            if name == "fld":
                return f"f.pushFp({operand});"
            if name == "fstp":
                return self.set(args[0], "f.popFp()", kind)
            operation = {"fmul": "*=", "fadd": "+=", "fsub": "-="}[name]
            return f"f.st() {operation} {operand};"
        if name in ("fsubrp", "fsubp", "faddp", "fmulp"):
            operand = self.get(args[0])
            expr = {"fsubrp": f"top - {operand}", "fsubp": f"{operand} - top",
                    "faddp": f"{operand} + top", "fmulp": f"{operand} * top"}[name]
            return f"{{ const auto top = f.st(); {operand} = {expr}; f.popFp(); }}"
        raise ValueError(f"unsupported instruction {name} {self.insn.op_str}")


def lift_one(decoder, base, entry, code, name):
    operations = list(decoder.disasm(code, entry))
    if not operations or operations[-1].address + operations[-1].size != entry + len(code):
        raise ValueError("PVL frame disassembly stopped before the captured return")
    targets = {
        insn.operands[0].imm
        for insn in operations if insn.mnemonic in ("jmp", "je", "jne")
    }
    if targets - {insn.address for insn in operations}:
        raise ValueError("PVL frame jumps outside the captured procedure")
    result = [f"static void {name}(std::uint8_t* image, std::uint32_t base)",
              "{", "    FrameMachine f(image, base);"]
    relocations = []
    for insn in operations:
        if insn.address in targets:
            result.append(f"at_{insn.address - entry:04x}:")
        step = Instruction(insn, base, entry)
        relocations.extend(step.relocs())
        statement = step.statement()
        if statement:
            result.append(f"    {statement}")
    return result + ["}", ""], sorted(set(relocations))


def hash_bytes(data):
    result = 14695981039346656037
    for byte in data:
        result = ((result ^ byte) * 1099511628211) & 0xffffffffffffffff
    return result


def decode_recipe(image, recipe, table):
    """Expand an SVL template. The 32-bit table seed evolves for each XOR run."""
    table_bytes, = struct.unpack_from("<I", image, table - 4)
    if table_bytes < 4 or table + table_bytes > len(image):
        raise ValueError("PVL template table lies outside the image")
    seed, = struct.unpack_from("<I", image, table)
    control = 0
    output = bytearray()
    for byte in image[table:table + table_bytes]:
        previous = (control - 1) & 0xffffffff
        control = ((control & ~0xff00) | (byte << 8)) >> 2
        if not control:
            return bytes(output)
        control = (control & ~0xff) | ((control & 0xff) >> 5)
        seed = (((((previous - seed) & 0xffffffff) * seed) >> 32) << 3) & 0xffffffff
        encrypted = ((control >> 8) & 0xff) or 256
        literal = control & 0xff
        if recipe + encrypted + literal > len(image):
            raise ValueError("PVL template input ended before the table terminator")
        key = (seed >> 8) & 0xff
        output.extend(value ^ key for value in image[recipe:recipe + encrypted])
        recipe += encrypted
        output.extend(image[recipe:recipe + literal])
        recipe += literal
        control = (control & ~0xff00) >> 8 if literal else control & ~0xff00
    raise ValueError("PVL template table has no terminator")


def frame_inputs(path):
    if path.is_file():
        image = path.read_bytes()
        if len(image) != IMAGE_BYTES:
            raise ValueError("Expected the relocated PVL LE image")
        base = 0x10000000
        code = decode_recipe(image, 0x1acea4, 0x1ab714)
        yield path, base, base + 0x16db70, code
    else:
        for capture in sorted(path.glob("frame-*.bin")):
            data = capture.read_bytes()
            base, entry, *_ = HEADER.unpack_from(data)
            yield capture, base, entry, data[HEADER.size:]


def lift(source, output):
    decoder = Cs(CS_ARCH_X86, CS_MODE_32)
    decoder.detail = True
    sources = ['#include "pvl_frame_machine.h"', "namespace pvl {", ""]
    variants = []
    seen = set()
    for path, base, entry, code in frame_inputs(source):
        if not code.endswith(EPILOGUE) or code[:3] != bytes.fromhex("538bdc"):
            raise ValueError(f"Unrecognised PVL frame boundaries in {path.name}")
        key = (base, code)
        if key in seen:
            continue
        seen.add(key)
        name = f"program{len(variants)}"
        try:
            lines, relocations = lift_one(decoder, base, entry, code, name)
        except ValueError as error:
            raise ValueError(f"{path.name}: {error}") from error
        sources.extend(lines)
        sources.append(f"static constexpr std::uint16_t rel_{name}[] = {{")
        for start in range(0, len(relocations), 16):
            sources.append("    " + ", ".join(map(str, relocations[start:start + 16])) + ",")
        sources.extend(["};", ""])
        variants.append(
            f"    {{{name}, {constant(base)}, {len(code)}, 0x{hash_bytes(code):016x}ull, "
            f"rel_{name}, std::size(rel_{name})}},"
        )
    if not variants:
        raise ValueError(f"No frame captures in {source}")
    sources.extend(["struct Variant {", "    FrameProgram function;",
                    "    std::uint32_t originalBase, size;", "    std::uint64_t hash;",
                    "    const std::uint16_t* relocations;", "    std::size_t relocationCount;",
                    "};", "static constexpr Variant variants[] = {"])
    sources.extend(variants)
    sources.extend(["};", ""])
    sources.extend([
        "FrameProgram frameProgramForRecipe(std::uint32_t recipeOffset)",
        "{",
        ("    return recipeOffset == 0x1acea4 ? program0 : nullptr;"
         if source.is_file() else "    (void)recipeOffset; return nullptr;"),
        "}", "",
    ])
    sources.append(MATCHER)
    output.write_text("\n".join(sources), encoding="utf-8")
    print(f"Lifted {len(variants)} PVL frame programs into {output}")


MATCHER = """
FrameProgram findFrameProgram(const std::uint8_t* image, std::uint32_t base,
                              std::uint32_t callback)
{
    const auto offset = callback - base;
    for (const auto& variant : variants) {
        if (offset > imageBytes - variant.size)
            continue;
        const auto* code = image + offset;
        const auto delta = base - variant.originalBase;
        auto hash = std::uint64_t {14695981039346656037ull};
        const auto append = [&hash](std::uint8_t byte) {
            hash = (hash ^ byte) * 1099511628211ull;
        };
        std::size_t reloc = 0;
        for (std::size_t i = 0; i < variant.size;) {
            if (delta && reloc < variant.relocationCount && i == variant.relocations[reloc]) {
                std::uint32_t word;
                std::memcpy(&word, code + i, sizeof(word));
                word -= delta;
                for (unsigned n = 0; n < 4; ++n)
                    append(static_cast<std::uint8_t>(word >> (n * 8)));
                i += 4;
                ++reloc;
            } else {
                append(code[i++]);
            }
        }
        if (hash == variant.hash)
            return variant.function;
    }
    return nullptr;
}

} // namespace pvl
"""


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="relocated LE image or frame capture directory")
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    lift(args.source, args.output)

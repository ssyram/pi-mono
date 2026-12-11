from pathlib import Path

MODELS = [
    ("luna", "codex-002", "gpt-6-luna"),
    ("terra", "codex-002", "gpt-6.1-terra"),
    ("sol", "codex-002", "gpt-6.1-sol"),
    ("astra", "codex-002", "gpt-6.2-astra"),
    ("glm47", "zai-001-g-l", "glm-4.7"),
    ("glm53flash", "zai-002-g-l", "glm-5.3-flash"),
    ("glm54", "zai-001-g-l", "glm-5.4"),
]
NAMES = ["small.txt", "ledger.txt", "crlf.txt"]
PREFIX = "这些都是无实际用途的临时合成文件。仅修改本回合明确指定的文件，其他文件保持不变；直接完成编辑即可。\n"
PROMPTS = [
    PREFIX + "修改 small.txt：把唯一的 beta=old 改成 beta=new；在唯一的 footer 行之前插入一行 note=round-one。其余内容不变。",
    PREFIX + "修改 ledger.txt，完成三处改动：从唯一的 BLOCK_BEGIN 到 BLOCK_END（首尾标记行也包括）整个区段替换成三行 PATCH_BEGIN、value=round-two、PATCH_END；删除 OBSOLETE_BEGIN 到 OBSOLETE_END 整段（含首尾）；在唯一的 PIVOT 行之后插入两行 addition=first 和 addition=second。其余内容不变。",
    PREFIX + "继续修改 ledger.txt：把相邻的 addition=first 和 addition=second 两行合并替换成一行 addition=merged；把唯一的 counter=old 改成 counter=99；把 PATCH_BEGIN 到 PATCH_END（含首尾）整个区段替换成两行 RESULT_BEGIN 和 RESULT_END。其余内容不变。",
    PREFIX + "修改 crlf.txt：删除 block_start 到 block_end 的整段（包含首尾标记）；在唯一的 tail 行之前插入两行 inserted=one 和 inserted=two。保留原文件换行风格及其余内容。",
]


def initial_files():
    lines = [f"slot-{i:04d}|value={i * 37:06d}|padding=synthetic-only-abcdefgh" for i in range(1, 321)]
    lines[59:64] = ["BLOCK_BEGIN", "payload=one", "payload=two", "payload=three", "BLOCK_END"]
    lines[127] = "counter=old"
    lines[187:190] = ["OBSOLETE_BEGIN", "obsolete=payload", "OBSOLETE_END"]
    lines[239] = "PIVOT"
    return {
        "small.txt": b"header\nalpha=keep\nbeta=old\ngamma=keep\nfooter\n",
        "ledger.txt": ("\n".join(lines) + "\n").encode(),
        "crlf.txt": b"head\r\nblock_start\r\nx\r\ny\r\nblock_end\r\ntail\r\n",
    }


def replace_block(lines, start, end, replacement):
    first, last = lines.index(start), lines.index(end)
    return lines[:first] + replacement + lines[last + 1:]


def expected_rounds():
    files = initial_files()
    outputs = []
    files["small.txt"] = b"header\nalpha=keep\nbeta=new\ngamma=keep\nnote=round-one\nfooter\n"
    outputs.append(dict(files))
    lines = files["ledger.txt"].decode().splitlines()
    lines = replace_block(lines, "BLOCK_BEGIN", "BLOCK_END", ["PATCH_BEGIN", "value=round-two", "PATCH_END"])
    lines = replace_block(lines, "OBSOLETE_BEGIN", "OBSOLETE_END", [])
    pivot = lines.index("PIVOT")
    lines[pivot + 1:pivot + 1] = ["addition=first", "addition=second"]
    files["ledger.txt"] = ("\n".join(lines) + "\n").encode()
    outputs.append(dict(files))
    lines = replace_block(lines, "addition=first", "addition=second", ["addition=merged"])
    lines[lines.index("counter=old")] = "counter=99"
    lines = replace_block(lines, "PATCH_BEGIN", "PATCH_END", ["RESULT_BEGIN", "RESULT_END"])
    files["ledger.txt"] = ("\n".join(lines) + "\n").encode()
    outputs.append(dict(files))
    files["crlf.txt"] = b"head\r\ninserted=one\r\ninserted=two\r\ntail\r\n"
    outputs.append(dict(files))
    return outputs


def seed_files(directory):
    for name, data in initial_files().items():
        (Path(directory) / name).write_bytes(data)

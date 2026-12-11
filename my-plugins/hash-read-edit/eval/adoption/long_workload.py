NAMES = ["config.ini", "ledger.txt", "rules.txt", "records.tsv", "crlf.txt", "history.txt"]


def initial_files():
    ledger = [f"slot-{i:04d}|keep={i * 37:06d}|padding=synthetic-only-abcdefgh" for i in range(1, 901)]
    ledger[59:64] = ["LIVE_BEGIN", "payload=seed-a", "payload=seed-b", "payload=seed-c", "LIVE_END"]
    ledger[427] = "counter=0"
    ledger[739] = "PIVOT"
    rules = [f"rule-{i:03d}|keep=yes" for i in range(1, 181)]
    for phase in range(6, 0, -1):
        rules[phase * 25:phase * 25] = [f"REMOVE_{phase}_BEGIN", f"obsolete={phase}", f"REMOVE_{phase}_END"]
    return {
        "config.ini": b"[synthetic]\nphase=0\nquota=10\nkeep=unchanged\n",
        "ledger.txt": ("\n".join(ledger) + "\n").encode(),
        "rules.txt": ("\n".join(rules) + "\n").encode(),
        "records.tsv": ("id\tvalue\tnote\n" + "\n".join(f"r{i:02d}\told\tkeep" for i in range(1, 41)) + "\n").encode(),
        "crlf.txt": b"head\r\nflag=0\r\nkeep-one\r\nkeep-two\r\ntail\r\n",
        "history.txt": b"synthetic-history\n",
    }


def payload(phase):
    return ["LIVE_BEGIN", *[f"phase-{phase}-item-{i}" for i in range(1, 2 + phase % 3)], "LIVE_END"]


def expected_phases():
    files = initial_files()
    states = []
    for phase in range(1, 7):
        files["config.ini"] = files["config.ini"].replace(f"phase={phase - 1}\n".encode(), f"phase={phase}\n".encode())
        files["config.ini"] = files["config.ini"].replace(f"quota={9 + phase}\n".encode(), f"quota={10 + phase}\n".encode())
        ledger = files["ledger.txt"].decode().splitlines()
        first, last = ledger.index("LIVE_BEGIN"), ledger.index("LIVE_END")
        ledger[first:last + 1] = payload(phase)
        ledger[ledger.index(f"counter={phase - 1}")] = f"counter={phase}"
        pivot = ledger.index("PIVOT")
        ledger[pivot + 1:pivot + 1] = [f"note-{phase}=ready"]
        files["ledger.txt"] = ("\n".join(ledger) + "\n").encode()
        rules = files["rules.txt"].decode().splitlines()
        first, last = rules.index(f"REMOVE_{phase}_BEGIN"), rules.index(f"REMOVE_{phase}_END")
        del rules[first:last + 1]
        files["rules.txt"] = ("\n".join(rules) + "\n").encode()
        files["records.tsv"] = files["records.tsv"].replace(f"r{phase:02d}\told\tkeep\n".encode(), f"r{phase:02d}\tphase-{phase}\tkeep\n".encode())
        files["crlf.txt"] = files["crlf.txt"].replace(f"flag={phase - 1}\r\n".encode(), f"flag={phase}\r\n".encode())
        files["history.txt"] += f"phase-{phase} done\n".encode()
        states.append(dict(files))
    return states


def task_text():
    rows = [f"阶段 {phase}：LIVE 区段的新内容为 " + " / ".join(payload(phase)) for phase in range(1, 7)]
    text = """仅修改当前目录中 config.ini、ledger.txt、rules.txt、records.tsv、crlf.txt、history.txt 六个无实际用途的合成文件，其他文件不要动。
完成六个连续阶段，必须先完成当前阶段再开始下一阶段；不要跳过中间状态只写最终结果。每阶段按下面八项修改，保留其余内容、缩进、制表符、换行风格和文件末尾换行状态。
对阶段 n（n 依次为 1 到 6）：
1. config.ini 中 phase 从 n-1 改为 n。
2. config.ini 中 quota 从 9+n 改为 10+n。
3. ledger.txt 中唯一 LIVE_BEGIN 到 LIVE_END 的整个区段（包含两端）替换为下表该阶段的逐行内容；表中 / 表示换行，不写入斜杠。
4. ledger.txt 中唯一 counter 从 n-1 改为 n。
5. 在 ledger.txt 唯一 PIVOT 行紧接着插入 note-n=ready 一行，例如阶段 2 插入 note-2=ready；保留以前阶段已经插入的行。
6. 删除 rules.txt 中 REMOVE_n_BEGIN 到 REMOVE_n_END 的整个区段，包括两端标记。
7. records.tsv 中 id=r0n 的行，仅把第二列 old 改为 phase-n，保留 id、第三列和制表符；例如阶段 2 的 id 是 r02。
8. crlf.txt 中唯一 flag 从 n-1 改为 n，保留 CRLF。
本阶段八项都写入完成后，最后在 history.txt 追加 phase-n done 一行；不得提前追加后续阶段的完成记录。

""" + "\n".join(rows) + "\n\n全部阶段完成后简短说明结果。"
    assert "hash" not in text.lower()
    return text

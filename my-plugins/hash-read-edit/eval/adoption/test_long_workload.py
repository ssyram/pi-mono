import unittest
from long_workload import NAMES, expected_phases, initial_files, task_text


class LongWorkloadTest(unittest.TestCase):
    def test_phase_expectations_match_the_written_task(self):
        phases = expected_phases()
        self.assertEqual(len(phases), 6)
        ledger_lengths = [900, 902, 901, 903, 905, 904]
        for phase, files in enumerate(phases, 1):
            self.assertEqual(set(files), set(NAMES))
            self.assertEqual(files["config.ini"], f"[synthetic]\nphase={phase}\nquota={10 + phase}\nkeep=unchanged\n".encode())
            ledger = files["ledger.txt"].decode().splitlines()
            self.assertEqual(len(ledger), ledger_lengths[phase - 1])
            self.assertEqual(ledger.count("LIVE_BEGIN"), 1)
            self.assertEqual(ledger.count("LIVE_END"), 1)
            self.assertIn(f"counter={phase}", ledger)
            pivot = ledger.index("PIVOT")
            self.assertEqual(ledger[pivot + 1:pivot + phase + 1], [f"note-{n}=ready" for n in range(phase, 0, -1)])
            rules = files["rules.txt"].decode().splitlines()
            self.assertEqual(len(rules), 198 - phase * 3)
            for n in range(1, 7):
                self.assertEqual(f"REMOVE_{n}_BEGIN" in rules, n > phase)
                self.assertEqual(f"REMOVE_{n}_END" in rules, n > phase)
            records = files["records.tsv"].decode().splitlines()
            self.assertEqual(len(records), 41)
            for n in range(1, 41):
                value = f"phase-{n}" if n <= phase else "old"
                self.assertEqual(records[n], f"r{n:02d}\t{value}\tkeep")
            self.assertEqual(files["crlf.txt"], f"head\r\nflag={phase}\r\nkeep-one\r\nkeep-two\r\ntail\r\n".encode())
            self.assertEqual(files["history.txt"], ("synthetic-history\n" + "".join(f"phase-{n} done\n" for n in range(1, phase + 1))).encode())

    def test_tasks_are_tool_neutral_and_initial_files_are_unchanged(self):
        before = initial_files()
        expected_phases()
        self.assertEqual(before, initial_files())
        self.assertNotIn("hash", task_text().lower())
        self.assertIn("六个连续阶段", task_text())


if __name__ == "__main__":
    unittest.main()

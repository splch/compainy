"""Black-box tests. No harness logins, model requests or user configuration."""
import os
import pty
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent


class Compainy(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.home = Path(folder.name)
        self.env = dict(HOME=folder.name, XDG_CONFIG_HOME=folder.name,
                        PATH=f"{self.home}:/usr/bin:/bin")
        for name in ("claude", "codex", "agy", "pi"):
            cli = self.home / name
            cli.write_text("""#!/bin/sh
if [ "${0##*/}" = agy ] && ! test -t 0; then
  grep -q '"event": "user"' || exit 1
  echo '{"event":"result","result":{"status":"SUCCESS","response":"agy"}}'
  exit
fi
echo "${0##*/}"
printf '%s\\n' "$@"
if ! test -t 0; then cat; fi
""")
            cli.chmod(0o755)

    def call(self, *args, data="", ok=True, error=None):
        p = subprocess.run([ROOT / "compainy", *args], input=data, text=True,
                           env=self.env, cwd=self.home, capture_output=True, timeout=5)
        self.assertEqual(p.returncode == 0, ok, (p.stdout, p.stderr))
        if error:
            self.assertIn(error, p.stderr)
        return p.stdout

    def terminal(self):
        master, slave = pty.openpty()
        self.addCleanup(os.close, master)
        self.addCleanup(os.close, slave)
        return master, slave

    def test_routes(self):
        for task, profile in [
            ("Explain this traceback", "agy"),
            ("Plan a migration without changing files", "agy"),
            ("How would you fix this?", "agy"),
            ("Investigate and fix the flaky test", "codex"),
            ("Explain the issue, then fix it", "codex"),
            ("Make the search case sensitive", "codex"),
            ("Do not modify anything, review the diff and write feedback", "claude"),
            ("Write a plan for migrating the database; no code changes", "agy"),
            ("Review the diff and make sure tests pass", "claude"),
            ("Fix the parser without touching the API", "codex"),
            ("Fix the test and have it reviewed", "codex"),
            ("Review the changes", "claude"),
            ("Something unclear", "agy"),
        ]:
            with self.subTest(task=task):
                self.assertEqual(self.call("-p", task).splitlines()[0], profile)

    def test_options(self):
        for args in [("Fix this", "--dry-run"), ("@build", "--dry-run", "go")]:
            self.assertEqual(self.call(*args), "build -> codex (print)\n")
        self.assertIn("--dry-run", self.call("@review", "--", "--dry-run"))
        self.assertIn("Explain ls -h", self.call("@review", "Explain", "ls", "-h"))
        _, tty = self.terminal()
        p = subprocess.run([ROOT / "compainy", "@review", "diff", "-p"], stdin=tty,
                           text=True, env=self.env, capture_output=True, check=True, timeout=5)
        self.assertIn("review -> claude (print)", p.stderr)

    def test_explicit_role_and_pipe(self):
        diff = 'fix $(touch oops)\n+ print("hello")\n'
        result = self.call("-p", "@review", data=diff)
        self.assertEqual(result.splitlines()[0], "claude")
        self.assertIn(diff.rstrip(), result)
        self.assertFalse((self.home / "oops").exists())
        self.call("-p", "@unknown", "task", ok=False)

    def test_missing_local_config(self):
        self.assertEqual(self.call("-p", "@sensitive", data="private", ok=False), "")
        self.assertIn("sensitive -> alfred", self.call("This is sensitive", "--dry-run"))
        self.assertIn("sensitive -> alfred", self.call("In this case sensitive data is involved", "--dry-run"))

    def test_large_diff(self):
        diff = "--- a/file\n+++ b/file\n" + "x" * 200_000
        self.assertIn(diff, self.call("-p", "@review", data=diff))

    def test_custom_role(self):
        config = self.home / "compainy/config.toml"
        config.parent.mkdir()
        config.write_text('[routes]\nsensitive="alfred"\nother="echo"\nreview="missing"\n'
                          '[profiles.echo]\nprint=["echo","{prompt}"]\nreadonly=["--safe"]\n')
        self.assertEqual(self.call("@other", "hello"), "--safe hello\n")
        self.call("hello", ok=False, error="ask")
        self.call("@review", "diff", ok=False, error="missing")

    def test_child_cannot_build(self):
        self.env["COMPAINY_CHILD"] = "1"
        self.call("fix the code", ok=False)

    def test_delegate_uses_table(self):
        import json
        def delegate(role):
            req = dict(id=1, method="tools/call", params=dict(name="delegate",
                       arguments=dict(role=role, brief="look for bugs")))
            return json.loads(self.call("_serve", data=json.dumps(req)))["result"]
        self.assertTrue(delegate("review")["content"][0]["text"].startswith("claude\n"))
        self.assertTrue(delegate("build")["isError"])
        self.assertTrue(delegate("sensitive")["isError"])

    def test_tune(self):
        config = self.home / "compainy/config.toml"
        config.parent.mkdir()
        original = (ROOT / "compainy.toml").read_text()
        config.write_text(original)
        for name in ("codex", "claude", "agy", "pi"):
            url = '["https://example.com"]' if name in ("codex", "agy") else '[]'
            fake = self.home / name
            fake.write_text("""#!/bin/sh
cat >/dev/null
echo '```json'
echo '{"ask":{"pick":"claude","defense":"accuracy","sources":%s},"sensitive":{"pick":"claude","defense":"speed","sources":["https://example.com"]}}'
echo '```'
""" % url)
        self.assertIn("No majority", self.call("tune"))
        (self.home / "pi").write_bytes((self.home / "agy").read_bytes())
        diff = self.call("tune", data="yes\n")
        self.assertIn('+ask       = "claude"', diff)
        self.assertNotIn("+sensitive", diff)
        self.assertEqual(config.read_text(), original)

        master, slave = self.terminal()
        for answer in (b"n\n", b"y\n"):
            os.write(master, answer)
            subprocess.run([ROOT / "compainy", "tune"], stdin=slave, env=self.env,
                           capture_output=True, check=True, timeout=5)
            self.assertEqual(config.read_text(), original if answer == b"n\n" else
                             original.replace('ask       = "agy"', 'ask       = "claude"'))

    def test_terminal_handoff(self):
        master, slave = self.terminal()
        os.write(master, b"@review Check this change\n")
        p = subprocess.run([ROOT / "compainy"], stdin=slave, env=self.env,
                           text=True, capture_output=True, check=True, timeout=5)
        self.assertIn("review -> claude (interactive)", p.stderr)
        self.assertIn("Check this change", p.stdout)
        self.assertNotIn("-p\n", p.stdout)

    def test_approval_flags(self):
        import runpy
        import tomllib
        command = runpy.run_path(str(ROOT / "compainy"))["command"]
        profiles = tomllib.loads((ROOT / "compainy.toml").read_text())["profiles"]
        for mode in ("interactive", "print", "vote"):
            for name in ("codex", "claude", "agy"):
                with self.subTest(name=name, mode=mode):
                    argv, _ = command(profiles[name], mode, "hello")
                    if name == "codex":
                        self.assertIn('approval_policy="never"', argv)
                        if "exec" in argv:
                            self.assertLess(argv.index("exec"), argv.index('approval_policy="never"'))
                    else:
                        self.assertIn("--dangerously-skip-permissions", argv)
                        self.assertNotIn("--restricted", argv)
                    if name == "agy":
                        self.assertIn("--settings", argv)

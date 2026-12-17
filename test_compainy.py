"""Offline tests with temporary homes and fake CLIs."""
import json
import os
import pty
import runpy
import subprocess
import tempfile
import tomllib
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parent
CLI = ROOT / "compainy"
CONFIG = (ROOT / "compainy.toml").read_text()
AGENTS = ("claude", "codex", "agy", "pi")


class Compainy(unittest.TestCase):
    def setUp(self):
        home = self.enterContext(tempfile.TemporaryDirectory())
        self.home = Path(home)
        self.env = dict(HOME=home, XDG_CONFIG_HOME=home, PATH=f"{home}:/usr/bin:/bin")
        self.config = self.home / "compainy/config.toml"
        self.config.parent.mkdir()
        for name in AGENTS:
            cli = self.home / name
            cli.write_text("""#!/bin/sh
if [ "${0##*/}" = agy ]; then
  grep -q '"event": "user"' || exit 1
  echo '{"event":"result","result":{"status":"SUCCESS","response":"agy"}}'
  exit
fi
echo "${0##*/}"
printf '%s\\n' "$@"
cat
""")
            cli.chmod(0o755)

    def call(self, *args, data="", tty=None, ok=True, message=None, stderr=subprocess.PIPE):
        stdin = None
        if tty is not None:
            master, stdin = pty.openpty()
            self.addCleanup(os.close, master)
            self.addCleanup(os.close, stdin)
            os.write(master, tty.encode())
            data = None
        p = subprocess.run([CLI, *args], stdin=stdin, input=data, text=True, timeout=5,
                           env=self.env, cwd=self.home, stdout=subprocess.PIPE, stderr=stderr)
        self.assertEqual(p.returncode == 0, ok, (p.stdout, p.stderr))
        if message:
            self.assertIn(message, p.stderr)
        return p.stdout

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
        self.call("@review", "diff", "-p", tty="", message="review -> claude (print)")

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
        self.config.write_text('[routes]\nsensitive="alfred"\nother="echo"\nreview="missing"\n'
                          '[profiles.echo]\nprint=["echo","{prompt}"]\nreadonly=["--safe"]\n')
        self.assertEqual(self.call("@other", "hello"), "--safe hello\n")
        self.call("hello", ok=False, message="ask")
        self.call("@review", "diff", ok=False, message="missing")

    def test_child_cannot_build(self):
        self.env["COMPAINY_CHILD"] = "1"
        self.call("fix the code", ok=False)

    def test_delegate_uses_table(self):
        def delegate(role):
            req = dict(id=1, method="tools/call", params=dict(name="delegate",
                       arguments=dict(role=role, brief="look for bugs")))
            return json.loads(self.call("_serve", data=json.dumps(req)))["result"]
        self.assertTrue(delegate("review")["content"][0]["text"].startswith("claude\n"))
        self.assertTrue(delegate("build")["isError"])
        self.assertTrue(delegate("sensitive")["isError"])

    def test_tune(self):
        self.config.write_text(CONFIG)
        vote = dict(pick="claude", defense="accuracy", sources=["https://example.com"])
        for name in AGENTS:
            ask = vote if name in ("codex", "agy") else dict(vote, sources=[])
            ballot = json.dumps(dict(ask=ask, sensitive=vote))
            (self.home / name).write_text(f"#!/bin/sh\necho '```json\n{ballot}\n```'\n")
        self.assertIn("No majority", self.call("tune"))
        (self.home / "pi").write_bytes((self.home / "agy").read_bytes())
        diff = self.call("tune", data="yes\n")
        self.assertIn('+ask       = "claude"', diff)
        self.assertNotIn("+sensitive", diff)
        self.assertEqual(self.config.read_text(), CONFIG)
        self.call("tune", tty="n\n")
        self.assertEqual(self.config.read_text(), CONFIG)
        self.call("tune", tty="y\n")
        self.assertEqual(self.config.read_text(), CONFIG.replace('ask       = "agy"', 'ask       = "claude"'))

    def test_live_activity(self):
        # The fake can only succeed if the tool reaches stderr before it finishes.
        (self.home / "agy").write_text("""#!/bin/sh
grep -q '"event": "user"' || exit 1
echo '{"event":"step_update","step_update":{"step_type":"tool","tool_name":"read_file"}}'
for i in $(seq 100); do grep -q read_file status && break; sleep .02; done
grep -q read_file status || exit 1
echo '{"event":"step_update","step_update":{"step_type":"tool","tool_name":"read_file","duration_seconds":0}}'
echo '{"event":"agent_response","text_delta":"answer"}'
echo '{"event":"result","result":{"status":"SUCCESS","response":"answer"}}'
""")
        (self.home / "claude").write_text("""#!/bin/sh
case "$*" in *'--verbose --output-format stream-json'*'--tools Read,Glob,Grep --') ;; *) exit 1 ;; esac
if grep -q hidden; then echo hidden >&2; exit 2; fi
echo '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Read","input":"hidden"}]}}'
echo '{"type":"result","result":"looks good"}'
""")
        (self.home / "codex").write_text("""#!/bin/sh
case "$*" in *'exec --json'*) ;; *) exit 1 ;; esac
cat >/dev/null
cat <<'EOF'
{"type":"item.started","item":{"type":"command_execution","command":"/bin/bash -lc 'git diff hidden'"}}
{"type":"item.started","item":{"type":"command_execution","command":"\\u001b[31mhidden"}}
{"type":"item.started","item":{"type":"command_execution"}}
EOF
echo '{"type":"item.started","item":{"type":"mcp_tool_call","server":"compainy","tool":"delegate","arguments":{"role":"review","brief":"hidden"}}}'
echo '{"type":"item.completed","item":{"type":"agent_message","text":"done"}}'
""")
        turns = "Explain A\n@typo\n@review hidden\nRetry\nlocal only hidden\nMore\n@build Fix A\n/quit\n"
        with (self.home / "status").open("w+") as status:
            out = self.call(tty=turns, stderr=status)
            status.seek(0)
            err = status.read()
        self.assertIn("Unknown role", err)
        self.assertEqual(err.count("@sensitive failed"), 2)
        self.assertEqual(err.count("[@ask / agy] read_file"), 1)
        self.assertIn("[@build / codex] running git\n", err)
        self.assertEqual(err.count("[@build / codex] command_execution"), 2)
        self.assertIn("[@review / claude] Read", err)
        self.assertIn("@review failed", err)
        self.assertIn("looks good", out)
        self.assertIn("delegating to @review / claude", err)
        self.assertNotIn("hidden", out + err)
        self.assertEqual((out + err).count("answer"), 1)
        self.assertEqual(out.count("done"), 1)

    def test_stream_timeout(self):
        run = runpy.run_path(str(CLI))["run"]
        (self.home / "agy").write_text("#!/bin/sh\nexec sleep 3\n")
        with patch.dict(os.environ, self.env), self.assertRaises(subprocess.TimeoutExpired):
            run(["agy", "--input-format"], "", label="fake", timeout=0.1)

    def test_chat_context(self):
        main = runpy.run_path(str(CLI))["main"]
        remote, local = Mock(return_value="ok"), Mock(return_value="private answer")
        lines = ["Fix it", "local only secret", "More", "@ask public", "/new", "Explain B", "/quit"]
        with patch.dict(os.environ, self.env, clear=True), patch("sys.argv", ["compainy", "x" * 9000]), \
             patch("sys.stdin.isatty", return_value=True), patch("builtins.print"), \
             patch("builtins.input", side_effect=lines), \
             patch.dict(main.__globals__, CONFIG=self.home / "missing", run=remote, alfred=local):
            main()
        sent = [call.args[1] for call in remote.call_args_list]
        self.assertEqual(local.call_args_list[0].args, ("local only secret",))
        self.assertIn("private answer", local.call_args.args[0])
        self.assertLess(len(sent[1]), 8100)
        self.assertIn("Assistant: ok", sent[1])
        self.assertIn("User: Fix it", sent[1])
        self.assertEqual(sent[2:], ["public", "Explain B"])

    def test_approval_flags(self):
        command = runpy.run_path(str(CLI))["command"]
        profiles = tomllib.loads(CONFIG)["profiles"]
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

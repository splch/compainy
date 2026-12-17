"""Offline tests with temporary homes and fake CLIs."""
import json
import os
import pty
import runpy
import signal
import subprocess
import tempfile
import tomllib
import unittest
from urllib.error import HTTPError
from urllib.request import urlopen
from pathlib import Path
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parent
CLI = ROOT / "compainy"
CONFIG = (ROOT / "compainy.toml").read_text()
CLAUDE_ONLY = CONFIG.replace('["claude", "codex"]', '"claude"')
AGENTS = ("claude", "codex", "agy", "pi")


class Compainy(unittest.TestCase):
    def setUp(self):
        home = self.enterContext(tempfile.TemporaryDirectory())
        self.home = Path(home)
        self.env = dict(HOME=home, XDG_CONFIG_HOME=home, PATH=f"{home}:/usr/bin:/bin")
        self.config = self.home / "compainy/config.toml"
        self.config.parent.mkdir()
        for name in ("claude", "codex", "pi"):
            self.stub(name, """echo "${0##*/}"
printf '%s\\n' "$@"
cat
""")
        self.stub("agy", """grep -q '"event": "user"' || exit 1
echo '{"event":"result","result":{"status":"SUCCESS","response":"agy"}}'
""")

    def stub(self, name, script):
        cli = self.home / name
        cli.write_text("#!/bin/sh\n" + script)
        cli.chmod(0o755)
        return cli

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
        self.config.write_text("""
[router]
profile = "chooser"
prompt = "Choose by intent."
[routes]
editor = "writer"
critic = "reader"
[intents]
editor = "Revise the document"
critic = "Check the draft"
[profiles.chooser]
print = ["choose"]
[profiles.writer]
print = ["echo", "writer", "{prompt}"]
[profiles.reader]
print = ["echo", "reader", "{prompt}"]
""")
        chooser = self.stub("choose", 'cat > "$HOME/request"\necho "$PICK"\n')
        task = "Build this"
        self.env["PICK"] = "**@critic**"
        self.assertEqual(self.call("-p", task), "reader Build this\n")
        prompt, data = (self.home / "request").read_text().split("\n", 1)
        self.assertEqual(prompt, "Choose by intent.")
        self.assertEqual(json.loads(data)["roles"], {"editor": "Revise the document", "critic": "Check the draft"})
        self.env["PICK"] = "editor"
        self.assertEqual(self.call("--dry-run", task), "editor -> writer (print)\n")
        self.env["PICK"] = "unknown"
        self.assertEqual(self.call("-p", task, ok=False, message="Unknown role"), "")
        chooser.unlink()
        self.assertEqual(self.call("@critic", task), "reader Build this\n")

    def test_serve(self):
        self.config.write_text('[routes]\nask = "echo"\n[profiles.echo]\nprint = ["cat"]\n')
        with subprocess.Popen([CLI, "--serve"], env=dict(self.env, COMPAINY_PORT="0"),
                              cwd=self.home, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                              stderr=subprocess.PIPE, text=True) as server:
            try:
                url = server.stderr.readline().strip()
                self.assertTrue(url.startswith("http://127.0.0.1:"), url)

                def request(task=None, path=url):
                    with urlopen(path, task.encode() if task else None, timeout=3) as response:
                        return response.read().decode()

                self.assertIn("<form>", request())
                with self.assertRaises(HTTPError) as error:
                    request("wrong", url + "x")
                self.assertEqual(error.exception.code, 404)
                self.assertEqual(request("@ask hello"), "hello")
                self.assertEqual(request("/last"), "hello")
                request("/new")
                self.assertEqual(request("/last"), "Nothing to replay.")
                request("/quit")
                self.assertEqual(server.wait(timeout=3), 0)
            finally:
                server.kill()

    def test_options(self):
        self.assertEqual(self.call("@build", "--dry-run", "go"), "build -> codex (print)\n")
        self.assertIn("--dry-run", self.call("@review", "--", "--dry-run"))
        self.assertIn("Explain ls -h", self.call("@review", "Explain", "ls", "-h"))
        self.call("@review", "diff", "-p", tty="", message="review -> claude (print)")
        self.assertIn("@ask literal", self.call("-p", "@review", tty="@ask literal\n"))

    def test_explicit_role_and_pipe(self):
        diff = 'fix $(touch oops)\n+ print("hello")\n'
        result = self.call("-p", "@review", data=diff)
        self.assertEqual(result.splitlines()[0], "claude")
        self.assertIn(diff.rstrip(), result)
        self.assertFalse((self.home / "oops").exists())
        self.call("-p", "@unknown", "task", ok=False)

    def test_missing_local_config(self):
        self.assertEqual(self.call("-p", "@sensitive", data="private", ok=False), "")
        self.assertEqual(self.call("-p", "Build this", ok=False, message="Stopped locally"), "")
        self.assertIn("sensitive -> alfred", self.call("@sensitive", "--dry-run"))
        self.config.write_text(CONFIG.replace('sensitive = "alfred"', 'sensitive = "agy"'))
        self.call("@sensitive", "private", ok=False, message="requires a local profile")

    def test_large_diff(self):
        diff = "--- a/file\n+++ b/file\n" + "x" * 200_000
        self.assertIn(diff, self.call("-p", "@review", data=diff))

    def test_custom_role(self):
        self.config.write_text('[routes]\nother="echo"\nreview="missing"\n'
                               '[profiles.echo]\nprint=["echo","{prompt}"]\nflags=["--safe"]\n')
        self.assertEqual(self.call("@other", "hello"), "--safe hello\n")
        self.call("hello", ok=False, message="router.profile")
        self.call("@review", "diff", ok=False, message="missing")

    def test_tune(self):
        self.config.write_text(CONFIG)
        vote = dict(pick="claude", defense="accuracy", sources=["https://example.com"])
        for name in AGENTS:
            ask = vote if name in ("codex", "agy") else dict(vote, sources=[])
            ballot = json.dumps(dict(ask=ask, sensitive=vote))
            self.stub(name, f"echo '```json\n{ballot}\n```'\n")
        self.assertIn("No majority", self.call("tune"))
        (self.home / "pi").write_bytes((self.home / "agy").read_bytes())
        diff = self.call("tune", data="yes\n")
        self.assertIn('+ask       = ["claude", "agy"]', diff)
        self.assertNotIn("+sensitive", diff)
        self.assertEqual(self.config.read_text(), CONFIG)
        self.call("tune", tty="n\n")
        self.assertEqual(self.config.read_text(), CONFIG)
        self.call("tune", tty="y\n")
        self.assertEqual(self.config.read_text(), CONFIG.replace('["agy", "claude"]', '["claude", "agy"]'))

    def transcript(self, turns):
        path = self.home / "status"
        with path.open("w") as status:
            out = self.call(tty=turns, stderr=status)
        return out, path.read_text()

    def test_live_activity(self):
        self.config.write_text(CLAUDE_ONLY)
        # The fake can only succeed if the tool reaches stderr before it finishes.
        self.stub("agy", """grep -q '"event": "user"' || exit 1
echo '{"event":"step_update","step_update":{"step_type":"tool","tool_name":"read_file"}}'
for i in $(seq 100); do grep -q read_file status && break; sleep .02; done
grep -q read_file status || exit 1
echo '{"event":"step_update","step_update":{"step_type":"tool","tool_name":"read_file","duration_seconds":0}}'
echo '{"event":"agent_response","text_delta":"answer"}'
echo '{"event":"result","result":{"status":"SUCCESS","response":"answer"}}'
""")
        self.stub("claude", """if grep -q hidden; then echo "not logged in" >&2; exit 2; fi
echo hidden >&2
echo '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Read","input":"hidden"}]}}'
echo '{"type":"result","result":"looks good"}'
""")
        self.stub("codex", """case "$*" in *'exec '*'--json'*) ;; *) exit 1 ;; esac
cat >/dev/null
cat <<'EOF'
{"type":"item.started","item":{"type":"command_execution","command":"/bin/bash -lc 'git diff hidden'"}}
{"type":"item.started","item":{"type":"command_execution","command":"\\u001b[31mhidden"}}
{"type":"item.started","item":{"type":"command_execution"}}
{"type":"item.started","item":{"type":"command_execution","command":"git diff | compainy -p @review"}}
{"type":"item.completed","item":{"type":"agent_message","text":"done"}}
EOF
""")
        turns = "@ask Explain A\n@typo\n@review hidden\n@review Retry\n@sensitive hidden\nMore\n@build Fix A\n/quit\n"
        out, err = self.transcript(turns)
        self.assertIn("Unknown role", err)
        self.assertEqual(err.count("@sensitive failed"), 2)
        self.assertEqual(err.count("[@ask / agy] read_file"), 1)
        self.assertIn("[@build / codex] running git diff\n", err)
        self.assertEqual(err.count("[@build / codex] command_execution"), 2)
        self.assertIn("[@review / claude] Read", err)
        self.assertIn("@review failed: not logged in", err)
        self.assertIn("looks good", out)
        self.assertIn("delegating to @review / claude", err)
        self.assertNotIn("hidden", out + err)
        self.assertEqual((out + err).count("answer"), 1)
        self.assertEqual(out.count("done"), 1)

    def chat(self, lines, replies, choices):
        lines = iter(lines)
        remote, local = Mock(side_effect=replies), Mock(side_effect=choices)
        with patch.dict(os.environ, self.env, clear=True), patch("sys.argv", ["compainy", next(lines)]), \
             patch("sys.stdin.isatty", return_value=True), patch("builtins.print"), \
             patch("builtins.input", side_effect=lambda _: next(lines, "/quit")):
            main = runpy.run_path(str(CLI))["main"]
            with patch.dict(main.__globals__, run=remote, local=local):
                main()
        agents = [call.args[0]["print"][0] for call in remote.call_args_list]
        return agents, [c.args[1] for c in remote.call_args_list], [c.args[1] for c in local.call_args_list]

    def test_reattach(self):
        self.env["SHPOOL_SESSION_DIR"] = str(self.home)
        env = self.home / "forward.env"
        env.touch()
        self.addCleanup(signal.signal, signal.SIGWINCH, signal.getsignal(signal.SIGWINCH))

        def reconnect():
            stamp = env.stat().st_mtime_ns + 1_000_000_000
            os.utime(env, ns=(stamp, stamp))
            signal.raise_signal(signal.SIGWINCH)
            signal.raise_signal(signal.SIGWINCH)  # ordinary resize

        def worker(*args, **kwargs):
            reconnect()
            return "full reply" * 1000

        def inputs():
            for line in ("@ask test", "/new", "@sensitive secret"):
                yield line
                reconnect()

        with patch("os.write") as output:
            agents, _, _ = self.chat(inputs(), worker, ["private"])
        self.assertEqual(agents, ["agy"])
        self.assertEqual([c.args[1].decode() for c in output.call_args_list],
                         ["@ask still working…\n", "full reply" * 1000 + "\n"])

    def test_last(self):
        _, err = self.transcript("@ask hi\n/last\n/new\n/last\n/quit\n")
        self.assertEqual(err.splitlines().count("agy"), 1)
        self.assertIn("Nothing to replay.", err)
        self.assertEqual(err.count("working…"), 1)

    def test_chat_context(self):
        _, sent, prompts = self.chat(
            ["x" * 9000, "Fix it", "local only secret", "Build this", "@ask public", "/new", "Explain B"],
            ["ok"] * 4, ["ask", "build", "sensitive", "private answer", "still private", "ask"])
        self.assertEqual(prompts[3], "local only secret")
        self.assertIn("private answer", prompts[4])
        self.assertIn("User: Build this", prompts[4])
        self.assertNotIn("private answer", prompts[5])
        self.assertNotIn("public", prompts[5])
        self.assertLess(len(sent[1]), 8100)
        self.assertIn("Assistant: ok", sent[1])
        self.assertIn("User: Fix it", sent[1])
        self.assertEqual(sent[2:], ["public", "Explain B"])

    def test_error_surfacing(self):
        self.config.write_text(CLAUDE_ONLY)
        (self.home / "codex").unlink()
        self.stub("claude", """input=$(cat)
case "$input" in
  *auth*) printf '\\033[31mNot logged in\\033[0m\\n' >&2; exit 2 ;;
  *) exit 3 ;;
esac
""")
        turns = "@build hi\n@review auth\n@review silent\n@ask ok\n/quit\n"
        out, err = self.transcript(turns)
        self.assertIn("@build failed:", err)
        self.assertIn("codex", err)
        self.assertIn("@review failed: Not logged in\n", err)
        self.assertNotIn("\x1b", err)
        self.assertIn("@review failed: exit 3\n", err)
        self.assertIn("agy\n", out)

    def test_cancel_kills_process_group(self):
        # Once the task arrives, interrupt Compainy with a child still running.
        self.stub("codex", """cat >/dev/null
trap 'wait; exit' TERM
sleep 10 &
echo $! > child.pid
kill -INT "$PPID"
wait
""")
        out = self.call(tty="@build slow\n@ask recovered\n/quit\n", message="@build canceled")
        self.assertIn("agy", out)
        with self.assertRaises(ProcessLookupError):
            os.kill(int((self.home / "child.pid").read_text()), 0)

    def test_recursion_guard(self):
        ran = self.home / "ran"
        self.stub("codex", 'echo "DEPTH=$COMPAINY_DEPTH"\ncat\n')
        self.stub("agy", f'touch {ran}\nexit 1\n')
        top = self.call("-p", "@build", "work")
        self.assertIn("DEPTH=1", top)
        self.assertIn("To delegate,", top)
        self.env["COMPAINY_DEPTH"] = "1"
        hop = self.call("-p", "@build", "work")
        self.assertIn("DEPTH=2", hop)
        self.assertNotIn("To delegate,", hop)
        self.env["COMPAINY_DEPTH"] = "2"
        self.call("-p", "@ask", "work", ok=False, message="delegation depth limit reached")
        self.assertFalse(ran.exists())
        self.call("-p", "@sensitive", "work", ok=False, message="delegation depth limit reached")

    def test_handoff_and_whole_turns(self):
        agents, sent, prompts = self.chat(
            ["Write a plan " + "a" * 3500, "Build this " + "b" * 3500, "Review the changes " + "c" * 3500,
             "Why did you change that?", "@sensitive secret", "@build", "Explain this"],
            ["ok1", "ok2", "ok3", "ok4", "ok5"], ["ask", "build", "review", "ask", "private"])
        self.assertEqual(agents, ["agy", "codex", "claude", "agy", "codex"])
        self.assertIn("User: Write a plan ", sent[1])
        self.assertIn("Assistant: ok1", sent[1])
        self.assertIn("User: Write a plan ", sent[2])
        self.assertIn("User: Build ", sent[2])
        self.assertNotIn("Write a plan ", sent[3])
        self.assertTrue(sent[3].startswith("Previous conversation:\nUser: Build "))
        self.assertIn("User: Review ", sent[3])
        self.assertIn("Assistant: ok3", sent[3])
        decision = json.loads(prompts[1].splitlines()[-1])
        self.assertEqual(decision["previous_role"], "ask")
        self.assertIn("Assistant: ok1", decision["history"])
        self.assertTrue(decision["request"].startswith("Build this"))
        self.assertEqual(prompts[-1], "secret")
        self.assertNotIn("secret", sent[4])
        self.assertNotIn("private", sent[4])
        self.assertNotIn("Previous conversation:", sent[4])
        self.assertTrue(sent[4].endswith("\n\nExplain this"))

    def test_permissions_and_fallback(self):
        self.assertIn("--dangerously-bypass", self.call("@build", "work"))
        review = self.call("@review", "work")
        self.assertIn("--permission-mode\nplan", review)
        self.assertIn("--no-session-persistence", review)
        self.assertNotIn("dangerously", review)
        self.stub("claude", "echo partial; exit 2\n")
        result = self.call("@review", "work", message="trying codex")
        self.assertNotIn("partial", result)
        self.assertIn("sandbox_mode=read-only", result)
        self.assertNotIn("dangerously", result)
        self.stub("codex", "sleep 5\n")
        self.config.write_text(CONFIG.replace("delegate_timeout = 480", "delegate_timeout = 0.1"))
        self.env["COMPAINY_DEPTH"] = "1"
        self.call("@build", "slow", ok=False, message="timed out, trying claude")

    def test_rules(self):
        secret = "sk-" + "a" * 30
        for data in ("diff --git a/file b/file", "@@ -1,2 +2,3 @@"):
            self.assertIn("review -> claude", self.call("--dry-run", data=data))
            self.assertIn("sensitive -> alfred", self.call("--dry-run", "@build", data=data + "\n" + secret))
        agents, _, prompts = self.chat(["@build", secret, "more", "@ask ok"], ["public"], ["private", "local"])
        self.assertEqual(agents, ["agy"])
        self.assertEqual(prompts[0], secret)
        self.assertIn("private", prompts[1])
        self.config.write_text(CONFIG.replace('sensitive = "alfred"', 'sensitive = ["alfred", "agy"]'))
        self.call("@ask", "public", ok=False, message="requires a local profile")

    def test_router_and_resume(self):
        calls = []

        def worker(profile, task, **kwargs):
            calls.append(kwargs)
            if len(calls) == 3:
                raise ValueError("expired")
            kwargs["meta"]["session"] = "abc"
            return "ok"

        choice = json.dumps(dict(role="continue", effort="low", confidence=0.9))
        override = json.dumps(dict(role="ask", effort="high", confidence=0.1))
        agents, sent, _ = self.chat(["@build first", "second", "third", "/new", "fourth", "@review"],
                                    worker, [choice, choice, override])
        self.assertEqual(agents, ["codex"] * 4 + ["claude"])
        self.assertEqual([c["session"] for c in calls], [None, "abc", "abc", None, None])
        self.assertEqual(calls[1]["effort"], "low")
        self.assertEqual(sent[1:3], ["second", "third"])
        self.assertIn("User: second", sent[3])
        self.assertEqual(sent[-1], "fourth")
        agents, _, _ = self.chat(["question"], ["ok"], [ConnectionRefusedError()])
        self.assertEqual(agents, ["agy"])

    def test_native_session_and_telemetry(self):
        self.config.write_text(CONFIG.replace("telemetry = false", "telemetry = true"))
        self.stub("claude", """echo "$@" >> args
cat >> prompts
echo '{"type":"stream_event","event":{"delta":{"type":"text_delta","text":"reply"}}}'
echo '{"type":"result","session_id":"sid","result":"reply","usage":{"input_tokens":3,"output_tokens":5},"total_cost_usd":0.1}'
""")
        out, _ = self.transcript("@review original\n@review followup\n/new\n@review reset\n/quit\n")
        self.assertEqual(out.count("reply"), 3)
        self.assertEqual((self.home / "prompts").read_text(), "originalfollowupreset")
        args = (self.home / "args").read_text()
        self.assertEqual(args.count("--resume sid"), 1)
        self.assertNotIn("--no-session-persistence", args)
        self.assertEqual(self.call("@review", "once"), "reply\n")
        path = self.home / ".local/state/compainy/events.jsonl"
        log = path.read_text()
        self.assertNotRegex(log, "original|reply|sid|followup|once")
        self.assertTrue(json.loads(log.splitlines()[1])["resumed"])
        path.write_text('null\n{"role":"ask","profile":"agy"}\n' + log + '{"partial"')
        self.assertIn("32 tokens, $0.4000", self.call("stats"))

    def test_parallel_and_project(self):
        (self.home / ".compainy.toml").write_text("""
writers = ["review"]
[routes]
review = "agy"
[instructions]
review = "Project guidance"
""")
        result = self.call("@review+", "compare")
        for agent in ("claude", "codex"):
            self.assertIn(f"[@review / {agent}]", result)
        self.assertEqual(result.count("Project guidance"), 2)
        self.assertNotIn("dangerously", result)
        self.assertIn("No events", self.call("stats"))

    def test_doctor(self):
        self.config.write_text('[routes]\nask="one"\n[profiles.one]\nprint=["agy"]')
        self.assertIn("one OK", self.call("doctor"))
        (self.home / "agy").unlink()
        self.call("doctor", ok=False, message="Missing executable")

    def test_cancel_parallel(self):
        self.stub("claude", 'while ! test -f ready; do sleep .01; done\nkill -INT "$PPID"\nsleep 10\n')
        self.stub("codex", 'touch ready\nsleep 10\n')
        out = self.call(tty="@review+ slow\n@ask recovered\n/quit\n", message="@review canceled")
        self.assertIn("agy", out)

    def test_vote_and_effort_flags(self):
        command = runpy.run_path(str(CLI))["command"]
        profiles = tomllib.loads(CONFIG)["profiles"]
        for name in AGENTS:
            profile = profiles[name]
            argv, _ = command(profile, "vote", "survey", [], write=True)
            self.assertNotIn("dangerously", " ".join(argv))
            self.assertIn(profile["read_flags"][0], argv)
        argv, stdin = command(profiles["codex"], "resume", "next", [], effort="low", session="sid")
        self.assertIn("model_reasoning_effort=low", argv)
        self.assertIn("sid", argv)
        self.assertEqual(stdin, "next")

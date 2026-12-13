//! Runs the binary against `fixtures/vault` and snapshots its output.

use std::process::Command;

fn cairn(args: &str) -> String {
    let vault = concat!(env!("CARGO_MANIFEST_DIR"), "/../../fixtures/vault");
    let out = Command::new(env!("CARGO_BIN_EXE_cairn"))
        .args(["--vault", vault])
        .args(args.split_whitespace())
        .output()
        .unwrap();
    String::from_utf8(out.stdout).unwrap() + &String::from_utf8(out.stderr).unwrap()
}

#[test]
fn lint() {
    insta::assert_snapshot!(cairn("lint"));
}

#[test]
fn lint_json() {
    let json = cairn("lint --json");
    let vault = std::fs::canonicalize(concat!(env!("CARGO_MANIFEST_DIR"), "/../../fixtures/vault")).unwrap();
    insta::assert_snapshot!(json.replace(&vault.display().to_string(), "<vault>").replace(concat!(env!("CARGO_MANIFEST_DIR"), "/../../fixtures/vault"), "<vault>"));
}

#[test]
fn orphans() {
    insta::assert_snapshot!(cairn("orphans"));
}

#[test]
fn backlinks() {
    insta::assert_snapshot!(cairn("backlinks systems-thinking"));
}

#[test]
fn ambiguous_query() {
    insta::assert_snapshot!(cairn("backlinks 2020010"));
}

#[test]
fn graph_json() {
    insta::assert_snapshot!(cairn("graph --json"));
}

#[test]
fn graph_never_leaks_private_notes() {
    let graph = cairn("graph --json");
    assert!(!graph.contains("private-client"), "{graph}");
    assert!(cairn("graph --json --include-private").contains("private-client"));
}

mod guard {
    use std::io::Write;
    use std::process::{Command, Stdio};

    const VAULT: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../fixtures/vault");
    const PRIVATE: &str = "202001111900-private-client.md";

    /// Runs `cairn guard` with `input` on stdin; returns the exit code and stderr.
    fn guard(input: &str) -> (i32, String) {
        let mut child = Command::new(env!("CARGO_BIN_EXE_cairn"))
            .args(["--vault", VAULT, "guard"])
            .stdin(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        child.stdin.take().unwrap().write_all(input.as_bytes()).unwrap();
        let out = child.wait_with_output().unwrap();
        (out.status.code().unwrap(), String::from_utf8(out.stderr).unwrap())
    }

    fn call(tool: &str, cwd: &str, tool_input: serde_json::Value) -> i32 {
        guard(&serde_json::json!({ "tool_name": tool, "cwd": cwd, "tool_input": tool_input }).to_string()).0
    }

    #[test]
    fn blocks_private_files() {
        assert_eq!(call("Read", "/", serde_json::json!({ "file_path": format!("{VAULT}/{PRIVATE}") })), 2);
        assert_eq!(call("Read", VAULT, serde_json::json!({ "file_path": PRIVATE })), 2);
        assert_eq!(call("Edit", &format!("{VAULT}/.trash"), serde_json::json!({ "file_path": format!("../{PRIVATE}") })), 2);
        assert_eq!(call("Grep", VAULT, serde_json::json!({ "pattern": "x", "paths": ["202001010900-systems-thinking.md", PRIVATE] })), 2);
        assert_eq!(call("Bash", VAULT, serde_json::json!({ "command": "cat 202001111900-private-client.md | head" })), 2);
    }

    #[test]
    fn allows_everything_else() {
        assert_eq!(call("Read", VAULT, serde_json::json!({ "file_path": "202001010900-systems-thinking.md" })), 0);
        assert_eq!(call("Grep", VAULT, serde_json::json!({ "pattern": "x", "path": VAULT })), 0);
        assert_eq!(call("Glob", VAULT, serde_json::json!({ "pattern": "*.md" })), 0);
        assert_eq!(call("Bash", VAULT, serde_json::json!({ "command": "cairn lint" })), 0);
        assert_eq!(call("Read", "/", serde_json::json!({ "file_path": "/etc/hosts" })), 0);
        assert_eq!(call("Read", VAULT, serde_json::json!({ "file_path": ".git/config" })), 0);
    }

    #[test]
    fn explains_and_fails_closed() {
        let (code, reason) = guard(&serde_json::json!({ "tool_input": { "file_path": format!("{VAULT}/{PRIVATE}") } }).to_string());
        assert_eq!(code, 2);
        assert!(reason.contains("is private"), "{reason}");
        assert_eq!(guard("not json").0, 2);
    }
}

#[test]
fn new_note() {
    let dir = std::env::temp_dir().join(format!("cairn-new-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let run = |args: &[&str]| {
        Command::new(env!("CARGO_BIN_EXE_cairn")).arg("--vault").arg(&dir).args(args).output().unwrap()
    };
    let out = run(&["new", "Boehm's", "Curve!", "--at", "202612131405"]);
    assert!(out.status.success());
    assert_eq!(String::from_utf8(out.stdout).unwrap().trim(), dir.join("202612131405-boehms-curve.md").display().to_string());
    assert!(!run(&["new", "Boehm's curve", "--at", "202612131405"]).status.success(), "second create must fail");
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn similar_explains_missing_ollama() {
    let out = cairn("similar systems-thinking --ollama 127.0.0.1:9");
    assert!(out.contains("can't reach Ollama"), "{out}");
}

#[test]
fn desk() {
    insta::assert_snapshot!(cairn("desk systems"));
}

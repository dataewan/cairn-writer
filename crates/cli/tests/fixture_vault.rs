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

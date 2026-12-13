//! Smoke test against the real vault, which isn't committed:
//! `ZETTELKASTENDIR=~/Desktop/zettelkasten cargo test -- --ignored`

use std::time::Instant;

use cairn_core::Vault;

#[test]
#[ignore]
fn loads_real_vault() {
    let root = std::env::var("ZETTELKASTENDIR").expect("set ZETTELKASTENDIR");
    let start = Instant::now();
    let vault = Vault::load(root.as_ref()).unwrap();
    let elapsed = start.elapsed();

    let notes = vault.notes().count();
    let graph = vault.graph(false);
    let private: Vec<_> = vault.notes().filter(|n| n.private).map(|n| n.id.clone()).collect();
    println!("{notes} notes, {} edges, {} dangling, {} private, loaded in {elapsed:?}", graph.edges.len(), graph.dangling.len(), private.len());

    assert!(notes > 700, "only {notes} notes");
    assert!(graph.edges.len() > 300, "only {} edges", graph.edges.len());
    for id in &private {
        assert!(graph.notes.iter().all(|n| &n.id != id), "{id} in graph");
        assert!(graph.edges.iter().all(|e| &e.from != id && &e.to != id), "{id} in an edge");
    }
    assert!(elapsed.as_millis() < 200 || cfg!(debug_assertions), "took {elapsed:?}");
}

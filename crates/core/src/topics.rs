//! Naming topics: the words that set a group of notes apart from the rest (class-based TF-IDF,
//! as BERTopic does it). Each topic's notes are treated as one document; a word scores highly
//! when it's common in that topic and rare across the others.

use crate::{NoteId, Vault};
use std::collections::{HashMap, HashSet};

/// Common words that never name a topic.
const STOP: &str = "a about above after again against all also am an and any are aren't as at be because been before being below between both but by can can't cannot could couldn't did didn't do does doesn't doing don't down during each even every few for from further get gets got had hadn't has hasn't have haven't having he her here hers herself him himself his how however i if in into is isn't it it's its itself just let's like made make makes many may me might more most much must my myself new no nor not now of off often on once one only or other others our ours ourselves out over own per quite rather really same say says see seems she should shouldn't so some something such than that that's the their theirs them themselves then there there's these they this those through thus to too two under until up upon us use used uses using very via want was wasn't way ways we well were weren't what what's when where which while who whom why will with within without won't would wouldn't yet you your yours yourself yourselves also e.g i.e etc com www http https md they're they've we're we've i'm i've i'd you're you've you'd he's she's todo went thing things lot good going know think take takes back still around put need needs got getting";

/// The words of a note: lower case, at least three letters, without link addresses or code.
fn words(text: &str) -> Vec<String> {
    let mut clean = String::with_capacity(text.len());
    let mut in_code = false;
    for line in text.lines() {
        if line.trim_start().starts_with("```") || line.trim_start().starts_with("~~~") {
            in_code = !in_code;
            continue;
        }
        if in_code {
            continue;
        }
        // Drop link destinations `](...)`, keeping the link text.
        let mut rest = line;
        while let Some(i) = rest.find("](") {
            clean.push_str(&rest[..i]);
            rest = &rest[i + 2..];
            rest = rest.find(')').map_or("", |j| &rest[j + 1..]);
        }
        clean.push_str(rest);
        clean.push('\n');
    }
    let stop: HashSet<&str> = STOP.split_whitespace().collect();
    // Bare web addresses go whole, before they're split into pieces that look like words.
    let clean: String = clean.split_whitespace().filter(|t| !t.contains("://") && !t.starts_with("www.") && !t.starts_with("<http")).collect::<Vec<_>>().join(" ");
    clean
        .split(|c: char| !(c.is_alphanumeric() || c == '\'' || c == '-'))
        .map(|w| w.trim_matches(|c| c == '\'' || c == '-').to_lowercase())
        .filter(|w| w.chars().count() >= 3 && w.chars().any(|c| c.is_alphabetic()) && !stop.contains(w.as_str()))
        .collect()
}

/// The `n` words that best name each group of texts. A word must appear in at least two of a
/// group's texts (when it has two or more), so one long note can't name a topic by itself.
pub fn keywords(groups: &[Vec<String>], n: usize) -> Vec<Vec<String>> {
    // Per group: how often each word appears, and in how many of its texts.
    let counted: Vec<(HashMap<String, usize>, HashMap<String, usize>)> = groups
        .iter()
        .map(|texts| {
            let mut tf = HashMap::new();
            let mut df = HashMap::new();
            for text in texts {
                let ws = words(text);
                for w in &ws {
                    *tf.entry(w.clone()).or_insert(0) += 1;
                }
                for w in ws.into_iter().collect::<HashSet<_>>() {
                    *df.entry(w).or_insert(0) += 1;
                }
            }
            (tf, df)
        })
        .collect();
    // How often each word appears across all groups, and the average group's length in words.
    let mut total: HashMap<&str, usize> = HashMap::new();
    for (tf, _) in &counted {
        for (w, c) in tf {
            *total.entry(w.as_str()).or_insert(0) += c;
        }
    }
    let average = counted.iter().map(|(tf, _)| tf.values().sum::<usize>()).sum::<usize>() as f64 / groups.len().max(1) as f64;
    counted
        .iter()
        .zip(groups)
        .map(|((tf, df), texts)| {
            let length = tf.values().sum::<usize>().max(1) as f64;
            let need = texts.len().min(2);
            let mut scored: Vec<(f64, &String)> = tf
                .iter()
                .filter(|(w, _)| df[*w] >= need)
                .map(|(w, &c)| ((c as f64 / length) * (1.0 + average / total[w.as_str()] as f64).ln(), w))
                .collect();
            // Highest score first; ties alphabetically, so the names are stable.
            scored.sort_by(|a, b| b.0.total_cmp(&a.0).then_with(|| a.1.cmp(b.1)));
            // One of a word's singular and plural, not both.
            let mut chosen: Vec<String> = Vec::new();
            for (_, w) in scored {
                let same = |c: &String| c == &format!("{w}s") || w == &format!("{c}s") || c == &format!("{w}es") || w == &format!("{c}es");
                if !chosen.iter().any(same) {
                    chosen.push(w.clone());
                }
                if chosen.len() == n {
                    break;
                }
            }
            chosen
        })
        .collect()
}

/// `keywords` for groups of notes, read from the vault. Each note counts its title twice.
pub fn topic_keywords(vault: &Vault, groups: &[Vec<NoteId>], n: usize) -> Vec<Vec<String>> {
    let texts: Vec<Vec<String>> = groups
        .iter()
        .map(|ids| {
            ids.iter()
                .filter_map(|id| vault.notes().find(|note| &note.id == id))
                .map(|note| format!("{t}\n{t}\n{}", std::fs::read_to_string(&note.path).unwrap_or_default(), t = note.title))
                .collect()
        })
        .collect();
    keywords(&texts, n)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn group(texts: &[&str]) -> Vec<String> {
        texts.iter().map(|t| t.to_string()).collect()
    }

    #[test]
    fn names_each_group_by_what_sets_it_apart() {
        let groups = vec![
            group(&["Tea brewing and green tea leaves.", "Black tea and oolong tea. Brewing matters.", "The garden in spring."]),
            group(&["Stocks and flows in systems thinking.", "Feedback loops and stocks.", "Systems have delays and flows."]),
        ];
        let k = keywords(&groups, 2);
        assert_eq!(k[0][0], "tea");
        assert!(k[0].contains(&"brewing".to_string()));
        assert!(k[1].contains(&"stocks".to_string()) || k[1].contains(&"flows".to_string()));
    }

    #[test]
    fn a_word_shared_by_every_group_ranks_below_distinctive_ones() {
        let groups = vec![
            group(&["notes about tea notes", "notes on tea and notes"]),
            group(&["notes about maps notes", "notes on maps and notes"]),
        ];
        let k = keywords(&groups, 1);
        assert_eq!(k, vec![vec!["tea".to_string()], vec!["maps".to_string()]]);
    }

    #[test]
    fn one_long_note_cant_name_a_topic_alone() {
        let groups = vec![group(&["zebra zebra zebra zebra zebra and tea", "tea time"]), group(&["other things entirely", "other matters"])];
        assert_eq!(keywords(&groups, 1)[0], vec!["tea".to_string()]);
    }

    #[test]
    fn a_name_has_one_of_singular_and_plural() {
        let groups = vec![group(&["agents and an agent with context", "agent agents context"]), group(&["other things entirely", "other matters"])];
        assert_eq!(keywords(&groups, 2)[0], vec!["agent".to_string(), "context".to_string()]);
    }

    #[test]
    fn skips_stop_words_link_addresses_and_code() {
        let w = words("The [cafe](./202001010000-espresso.md) and https://example.com\n```\nfunction code\n```\nThey're here");
        assert_eq!(w, vec!["cafe".to_string()]);
    }
}

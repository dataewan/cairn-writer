//! The Reader's feeds: a tree of folders and feeds, OPML in and out, reading RSS, Atom and JSON
//! feeds, finding a site's feed, and keeping the articles. All kept in the app's own data folder,
//! never in the vault.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::{Deserialize, Serialize};

/// A folder of feeds (and folders), or a feed.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Node {
    Folder { name: String, children: Vec<Node> },
    Feed { title: String, url: String, site: Option<String> },
}

impl Node {
    /// Every feed's URL in this node and below.
    pub fn feed_urls(&self) -> Vec<String> {
        match self {
            Node::Feed { url, .. } => vec![url.clone()],
            Node::Folder { children, .. } => children.iter().flat_map(Node::feed_urls).collect(),
        }
    }
}

/// An article from a feed.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Article {
    /// The feed's own id for it (its guid), or its link.
    pub id: String,
    /// The URL of the feed it came from.
    pub feed: String,
    pub title: String,
    pub link: Option<String>,
    /// When it was published (or last updated), RFC 3339.
    pub published: Option<String>,
    /// The feed's summary, as HTML.
    pub summary: Option<String>,
    /// The full text, as HTML, when the feed has it.
    pub content: Option<String>,
}

/// What a feed says about itself.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct FeedInfo {
    pub title: String,
    /// The site it's from.
    pub site: Option<String>,
}

/// Reads a feed (RSS, Atom or JSON Feed). `url` is the feed's own address, kept on each article.
pub fn parse_feed(bytes: &[u8], url: &str) -> Result<(FeedInfo, Vec<Article>), String> {
    let feed = feed_rs::parser::parse(bytes).map_err(|e| format!("not a feed: {e}"))?;
    let site = feed.links.iter().find(|l| l.rel.as_deref() != Some("self")).map(|l| l.href.clone());
    let title = feed.title.map(|t| t.content.trim().to_string()).filter(|t| !t.is_empty()).unwrap_or_else(|| url.to_string());
    let articles = feed
        .entries
        .into_iter()
        .map(|e| {
            let link = e.links.first().map(|l| l.href.clone());
            Article {
                id: if e.id.is_empty() { link.clone().unwrap_or_default() } else { e.id },
                feed: url.to_string(),
                title: e.title.map(|t| t.content.trim().to_string()).filter(|t| !t.is_empty()).unwrap_or_else(|| "Untitled".into()),
                link,
                published: e.published.or(e.updated).map(|d| d.timestamp().to_string()),
                summary: e.summary.map(|s| s.content),
                content: e.content.and_then(|c| c.body),
            }
        })
        .collect();
    Ok((FeedInfo { title, site }, articles))
}

/// A site's feed, from the `<link rel="alternate">` tags on its page; relative links are made
/// absolute against `base`.
pub fn discover(html: &str, base: &str) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    let mut from = 0;
    while let Some(i) = lower[from..].find("<link") {
        let start = from + i;
        let end = lower[start..].find('>').map_or(lower.len(), |j| start + j);
        let tag = &html[start..end];
        let tag_lower = &lower[start..end];
        from = end;
        let is_feed = tag_lower.contains("alternate")
            && ["application/rss+xml", "application/atom+xml", "application/feed+json", "application/json"].iter().any(|t| tag_lower.contains(t));
        if is_feed && let Some(href) = attribute(tag, "href") {
            return Some(absolute(&href, base));
        }
    }
    None
}

/// The value of attribute `name` in an HTML tag.
fn attribute(tag: &str, name: &str) -> Option<String> {
    let lower = tag.to_ascii_lowercase();
    let mut from = 0;
    while let Some(i) = lower[from..].find(name) {
        let at = from + i;
        from = at + name.len();
        // A whole attribute name, followed by =.
        if at > 0 && !lower.as_bytes()[at - 1].is_ascii_whitespace() {
            continue;
        }
        let rest = tag[at + name.len()..].trim_start();
        let Some(rest) = rest.strip_prefix('=') else { continue };
        let rest = rest.trim_start();
        let value = match rest.chars().next()? {
            q @ ('"' | '\'') => rest[1..].split(q).next()?.to_string(),
            // Unquoted (href=/rss/): up to a space or the tag's end. A / is part of the value.
            _ => rest.split(|c: char| c.is_whitespace() || c == '>').next()?.to_string(),
        };
        return Some(value.replace("&amp;", "&"));
    }
    None
}

/// `href` made absolute against the page at `base`.
pub fn absolute(href: &str, base: &str) -> String {
    if href.contains("://") {
        return href.to_string();
    }
    let scheme = base.split("://").next().unwrap_or("https");
    if let Some(rest) = href.strip_prefix("//") {
        return format!("{scheme}://{rest}");
    }
    let after_scheme = base.split_once("://").map_or(base, |(_, r)| r);
    let host = after_scheme.split('/').next().unwrap_or("");
    if href.starts_with('/') {
        return format!("{scheme}://{host}{href}");
    }
    let path = &after_scheme[host.len()..];
    let dir = &path[..path.rfind('/').map_or(0, |i| i + 1)];
    let dir = if dir.is_empty() { "/" } else { dir };
    format!("{scheme}://{host}{dir}{href}")
}

/// Reads an OPML file's outlines: outlines with an `xmlUrl` are feeds, the rest folders.
pub fn from_opml(text: &str) -> Result<Vec<Node>, String> {
    use quick_xml::events::{BytesStart, Event};
    let mut reader = quick_xml::Reader::from_str(text);
    // Outlines open, innermost last: a folder's name and what's in it, or None for a feed. The
    // bottom one holds the top level.
    let mut stack: Vec<Option<(String, Vec<Node>)>> = vec![Some((String::new(), vec![]))];
    let mut in_body = false;
    loop {
        let (e, closes): (BytesStart, bool) = match reader.read_event().map_err(|e| format!("not OPML: {e}"))? {
            Event::Start(e) if e.name().as_ref() == "body" => {
                in_body = true;
                continue;
            }
            Event::End(e) if e.name().as_ref() == "body" => break,
            Event::Start(e) if in_body && e.name().as_ref() == "outline" => (e, false),
            Event::Empty(e) if in_body && e.name().as_ref() == "outline" => (e, true),
            Event::End(e) if in_body && e.name().as_ref() == "outline" => {
                close(&mut stack);
                continue;
            }
            Event::Eof => break,
            _ => continue,
        };
        let get = |key: &str| {
            e.attributes()
                .flatten()
                .find(|a| a.key.as_ref() == key)
                .and_then(|a| a.normalized_value(quick_xml::XmlVersion::Implicit1_0).ok())
                .map(|v| v.trim().to_string())
                .filter(|v| !v.is_empty())
        };
        let title = get("title").or_else(|| get("text"));
        match get("xmlUrl") {
            Some(url) => {
                let feed = Node::Feed { title: title.unwrap_or_else(|| url.clone()), url, site: get("htmlUrl") };
                if let Some(Some((_, children))) = stack.last_mut() {
                    children.push(feed);
                }
                stack.push(None);
            }
            None => stack.push(Some((title.unwrap_or_default(), vec![]))),
        }
        if closes {
            close(&mut stack);
        }
    }
    while stack.len() > 1 {
        close(&mut stack);
    }
    Ok(stack.pop().flatten().map(|(_, nodes)| nodes).unwrap_or_default())
}

/// Closes the innermost outline: a folder goes into its parent; a feed is there already.
fn close(stack: &mut Vec<Option<(String, Vec<Node>)>>) {
    if stack.len() < 2 {
        return;
    }
    if let Some((name, children)) = stack.pop().unwrap()
        && let Some(Some((_, parent))) = stack.last_mut()
    {
        parent.push(Node::Folder { name, children });
    }
}

/// The tree as an OPML file, folders and all.
pub fn to_opml(nodes: &[Node]) -> String {
    fn esc(s: &str) -> String {
        s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
    }
    fn write(out: &mut String, nodes: &[Node], depth: usize) {
        let pad = "  ".repeat(depth + 2);
        for n in nodes {
            match n {
                Node::Feed { title, url, site } => {
                    let site = site.as_deref().map(|s| format!(" htmlUrl=\"{}\"", esc(s))).unwrap_or_default();
                    out.push_str(&format!("{pad}<outline type=\"rss\" text=\"{t}\" title=\"{t}\" xmlUrl=\"{u}\"{site}/>\n", t = esc(title), u = esc(url)));
                }
                Node::Folder { name, children } => {
                    out.push_str(&format!("{pad}<outline text=\"{t}\" title=\"{t}\">\n", t = esc(name)));
                    write(out, children, depth + 1);
                    out.push_str(&format!("{pad}</outline>\n"));
                }
            }
        }
    }
    let mut out = String::from("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<opml version=\"2.0\">\n  <head>\n    <title>Cairn feeds</title>\n  </head>\n  <body>\n");
    write(&mut out, nodes, 0);
    out.push_str("  </body>\n</opml>\n");
    out
}

/// How many articles are kept in all, across every feed: the newest, plus any highlighted.
const KEEP: usize = 300;

/// The Reader's saved state: the tree, and each feed's articles.
#[derive(Serialize, Deserialize, Default, Debug)]
pub struct Store {
    pub tree: Vec<Node>,
    /// Each feed's articles, newest first, by feed URL.
    pub articles: HashMap<String, Vec<Article>>,
    /// When each feed was last fetched, and what went wrong if it failed.
    #[serde(default)]
    pub fetched: HashMap<String, Fetched>,
    /// The articles marked read, by `key(feed, id)`.
    #[serde(default)]
    pub read: HashSet<String>,
    /// The articles marked interesting, by `key(feed, id)`. They're kept however old.
    #[serde(default)]
    pub interesting: HashSet<String>,
    /// The parts of articles marked interesting (a paragraph or section's text), by `key(feed, id)`.
    #[serde(default)]
    pub highlights: HashMap<String, Vec<String>>,
}

/// An article's key in the read set: its feed and its id (ids are only unique within a feed).
pub fn key(feed: &str, id: &str) -> String {
    format!("{feed}\u{1}{id}")
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct Fetched {
    pub at: String,
    pub error: Option<String>,
}

impl Store {
    pub fn path(dir: &Path) -> PathBuf {
        dir.join("reader.json")
    }

    pub fn load(dir: &Path) -> Store {
        std::fs::read(Self::path(dir)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
    }

    /// Saves, through a temporary file so a crash never leaves half a file.
    pub fn save(&self, dir: &Path) -> Result<(), String> {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        let tmp = dir.join("reader.json.tmp");
        std::fs::write(&tmp, serde_json::to_vec(self).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        std::fs::rename(&tmp, Self::path(dir)).map_err(|e| e.to_string())
    }

    /// Adds a feed's latest articles to those it has: new ones in, known ones updated, newest
    /// first, the oldest dropped past KEEP. Returns how many were new.
    pub fn merge(&mut self, url: &str, fresh: Vec<Article>) -> usize {
        let list = self.articles.entry(url.to_string()).or_default();
        let mut added = 0;
        for article in fresh {
            if let Some(old) = list.iter_mut().find(|a| a.id == article.id) {
                *old = article;
            } else {
                added += 1;
                list.push(article);
            }
        }
        list.sort_by(|a, b| b.published.cmp(&a.published));
        self.prune();
        added
    }

    /// Keeps the newest KEEP articles across every feed, and any older ones highlighted (as a
    /// whole or in parts); the rest go, with what was known about them.
    fn prune(&mut self) {
        let marked = |s: &Self, a: &Article| {
            let k = key(&a.feed, &a.id);
            s.interesting.contains(&k) || s.highlights.contains_key(&k)
        };
        let mut dates: Vec<&Option<String>> = self.articles.values().flatten().filter(|a| !marked(self, a)).map(|a| &a.published).collect();
        if dates.len() <= KEEP {
            return;
        }
        dates.sort_by(|a, b| b.cmp(a));
        // The newest KEEP stay; ties at the cut all stay, so which feed loses one isn't arbitrary.
        let cut = dates[KEEP - 1].clone();
        let keep: HashSet<String> = self.articles.values().flatten().filter(|a| marked(self, a) || a.published >= cut).map(|a| key(&a.feed, &a.id)).collect();
        for list in self.articles.values_mut() {
            list.retain(|a| keep.contains(&key(&a.feed, &a.id)));
        }
        self.forget_dropped();
    }

    /// Marks an article interesting, or not.
    pub fn set_interesting(&mut self, feed: &str, id: &str, on: bool) {
        if on {
            self.interesting.insert(key(feed, id));
        } else {
            self.interesting.remove(&key(feed, id));
        }
    }

    /// Sets the parts of an article marked interesting (none removes them all).
    pub fn set_highlights(&mut self, feed: &str, id: &str, parts: Vec<String>) {
        if parts.is_empty() {
            self.highlights.remove(&key(feed, id));
        } else {
            self.highlights.insert(key(feed, id), parts);
        }
    }

    pub fn is_interesting(&self, article: &Article) -> bool {
        self.interesting.contains(&key(&article.feed, &article.id))
    }

    pub fn highlights_of(&self, article: &Article) -> Vec<String> {
        self.highlights.get(&key(&article.feed, &article.id)).cloned().unwrap_or_default()
    }

    /// Every article marked interesting, or with parts marked, newest first.
    pub fn marked(&self) -> Vec<&Article> {
        let mut out: Vec<&Article> = self.articles.values().flatten().filter(|a| self.is_interesting(a) || !self.highlights_of(a).is_empty()).collect();
        out.sort_by(|a, b| b.published.cmp(&a.published));
        out
    }

    /// Marks an article read, or unread.
    pub fn set_read(&mut self, feed: &str, id: &str, read: bool) {
        if read {
            self.read.insert(key(feed, id));
        } else {
            self.read.remove(&key(feed, id));
        }
    }

    pub fn is_read(&self, article: &Article) -> bool {
        self.read.contains(&key(&article.feed, &article.id))
    }

    /// How many of each feed's articles are unread.
    pub fn unread(&self) -> HashMap<String, usize> {
        self.articles.iter().map(|(url, list)| (url.clone(), list.iter().filter(|a| !self.is_read(a)).count())).collect()
    }

    /// Forgets read marks for articles no longer kept.
    fn forget_dropped(&mut self) {
        let kept: HashSet<String> = self.articles.values().flatten().map(|a| key(&a.feed, &a.id)).collect();
        self.read.retain(|k| kept.contains(k));
        self.interesting.retain(|k| kept.contains(k));
        self.highlights.retain(|k, _| kept.contains(k));
    }

    /// Every feed's URL in the tree.
    pub fn feed_urls(&self) -> Vec<String> {
        self.tree.iter().flat_map(Node::feed_urls).collect()
    }

    /// Drops the articles of feeds no longer in the tree.
    pub fn forget_removed(&mut self) {
        let urls: HashSet<String> = self.feed_urls().into_iter().collect();
        self.articles.retain(|url, _| urls.contains(url));
        self.fetched.retain(|url, _| urls.contains(url));
        self.forget_dropped();
    }
}

/// HTML as Markdown, without runs of blank lines.
pub fn to_markdown(html: &str) -> String {
    let md = htmd::convert(html).unwrap_or_default();
    let mut out = String::new();
    let mut blanks = 0;
    for line in md.lines() {
        if line.trim().is_empty() {
            blanks += 1;
            if blanks > 1 {
                continue;
            }
        } else {
            blanks = 0;
        }
        out.push_str(line.trim_end());
        out.push('\n');
    }
    out.trim().to_string()
}

/// Roughly how much text HTML holds, tags left out.
fn text_length(html: &str) -> usize {
    let mut n = 0;
    let mut in_tag = false;
    for c in html.chars() {
        match c {
            '<' => in_tag = true,
            '>' => in_tag = false,
            c if !in_tag && !c.is_whitespace() => n += 1,
            _ => {}
        }
    }
    n
}

/// A page's main text, as Firefox's Reader mode finds it, in HTML.
pub fn extract(page: &str, url: &str) -> Option<String> {
    let mut readability = dom_smoothie::Readability::new(page, Some(url), None).ok()?;
    let article = readability.parse().ok()?;
    Some(article.content.to_string())
}

/// Below this much text, a feed's article is taken to be a summary, and the page is read instead.
const SUMMARY_ONLY: usize = 1500;

/// An article to read, as Markdown, with its title as the heading: the feed's own text, or the
/// page's main text when the feed has only a summary (falling back to the summary if the page
/// can't be read).
pub fn read_article(article: &Article) -> String {
    let body = article.content.as_deref().or(article.summary.as_deref()).unwrap_or("");
    let mut html = body.to_string();
    if text_length(body) < SUMMARY_ONLY
        && let Some(link) = &article.link
        && let Ok(bytes) = get(&agent(), link)
        && let Some(main) = extract(&String::from_utf8_lossy(&bytes), link)
        && text_length(&main) > text_length(body)
    {
        html = main;
    }
    format!("# {}\n\n{}\n", article.title, to_markdown(&html))
}

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(20)))
        .user_agent("Cairn Reader")
        .build()
        .into()
}

fn get(agent: &ureq::Agent, url: &str) -> Result<Vec<u8>, String> {
    let mut response = agent.get(url).call().map_err(|e| format!("{url}: {e}"))?;
    response.body_mut().with_config().limit(20 * 1024 * 1024).read_to_vec().map_err(|e| format!("{url}: {e}"))
}

/// Fetches a feed. If `url` is a web page rather than a feed, finds the page's feed and fetches
/// that. Returns the feed's own URL with what it holds.
pub fn fetch(url: &str) -> Result<(String, FeedInfo, Vec<Article>), String> {
    let url = if url.contains("://") { url.to_string() } else { format!("https://{url}") };
    let agent = agent();
    let bytes = get(&agent, &url)?;
    if let Ok((info, articles)) = parse_feed(&bytes, &url) {
        return Ok((url, info, articles));
    }
    let page = String::from_utf8_lossy(&bytes);
    if let Some(feed) = discover(&page, &url) {
        let bytes = get(&agent, &feed)?;
        let (info, articles) = parse_feed(&bytes, &feed)?;
        return Ok((feed, info, articles));
    }
    // The page doesn't name its feed: try where blogs usually keep one.
    for feed in guesses(&url) {
        if let Ok(bytes) = get(&agent, &feed)
            && let Ok((info, articles)) = parse_feed(&bytes, &feed)
        {
            return Ok((feed, info, articles));
        }
    }
    Err(format!("{url} has no feed that could be found: it doesn't name one, and none is at the usual addresses"))
}

/// Where a site's feed usually is, for a page that doesn't say: beside the page (a blog section's
/// own feed), then at the top of the site. WordPress, Substack and Ghost use feed or rss/, Jekyll
/// feed.xml, Hugo index.xml, others rss.xml or atom.xml.
pub fn guesses(url: &str) -> Vec<String> {
    const NAMES: [&str; 7] = ["feed", "rss/", "feed.xml", "rss.xml", "atom.xml", "index.xml", "rss"];
    let after_scheme = url.split_once("://").map_or(url, |(_, r)| r);
    let scheme = url.split("://").next().unwrap_or("https");
    let host = after_scheme.split('/').next().unwrap_or("");
    let path = after_scheme[host.len()..].split(['?', '#']).next().unwrap_or("").trim_end_matches('/');
    let mut out = Vec::new();
    for base in [path, ""] {
        for name in NAMES {
            let guess = format!("{scheme}://{host}{base}/{name}");
            if !out.contains(&guess) {
                out.push(guess);
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const RSS: &str = r#"<?xml version="1.0"?>
<rss version="2.0"><channel>
  <title>Example Blog</title><link>https://example.com/</link>
  <item><title>Second</title><link>https://example.com/2</link><guid>post-2</guid>
    <pubDate>Tue, 02 Jan 2024 10:00:00 GMT</pubDate><description>&lt;p&gt;Two&lt;/p&gt;</description></item>
  <item><title>First</title><link>https://example.com/1</link><guid>post-1</guid>
    <pubDate>Mon, 01 Jan 2024 10:00:00 GMT</pubDate></item>
</channel></rss>"#;

    #[test]
    fn reads_a_feed() {
        let (info, articles) = parse_feed(RSS.as_bytes(), "https://example.com/feed").unwrap();
        assert_eq!(info, FeedInfo { title: "Example Blog".into(), site: Some("https://example.com/".into()) });
        assert_eq!(articles.len(), 2);
        assert_eq!(articles[0].id, "post-2");
        assert_eq!(articles[0].title, "Second");
        assert_eq!(articles[0].link.as_deref(), Some("https://example.com/2"));
        assert_eq!(articles[0].summary.as_deref(), Some("<p>Two</p>"));
        assert!(articles[0].published.as_deref().unwrap().starts_with("2024-01-02T10:00:00"));
        assert_eq!(articles[0].feed, "https://example.com/feed");
    }

    #[test]
    fn finds_a_sites_feed() {
        let html = r#"<html><head><link rel="stylesheet" href="/s.css"><LINK rel="alternate" type="application/rss+xml" title="RSS" href="/feed.xml?a=1&amp;b=2"></head></html>"#;
        assert_eq!(discover(html, "https://example.com/blog/post").as_deref(), Some("https://example.com/feed.xml?a=1&b=2"));
        assert_eq!(discover("<html></html>", "https://example.com"), None);
        // Unquoted attributes, as eugeneyan.com has them.
        let html = "<link rel=alternate type=text/markdown href=/llms.txt><link rel=alternate type=application/rss+xml title=eugeneyan.com href=/rss/>";
        assert_eq!(discover(html, "https://eugeneyan.com/").as_deref(), Some("https://eugeneyan.com/rss/"));
        assert_eq!(absolute("feed", "https://example.com/blog/post"), "https://example.com/blog/feed");
        assert_eq!(absolute("//cdn.example.com/f", "https://example.com/"), "https://cdn.example.com/f");
        assert_eq!(absolute("feed", "https://example.com"), "https://example.com/feed");
    }

    #[test]
    fn guesses_where_a_feed_might_be() {
        let g = guesses("https://example.com/blog/?page=2");
        assert_eq!(g[0], "https://example.com/blog/feed");
        assert!(g.contains(&"https://example.com/feed.xml".to_string()));
        assert_eq!(g.len(), 14);
        // At the top of the site, beside the page and the top are the same place.
        assert_eq!(guesses("https://example.com").len(), 7);
    }

    const OPML: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<opml version="1.0"><head><title>Subs</title></head><body>
  <outline text="Tech" title="Tech">
    <outline type="rss" text="A &amp; B" xmlUrl="https://a.example/feed" htmlUrl="https://a.example/"/>
    <outline text="Deeper"><outline type="rss" text="C" xmlUrl="https://c.example/rss"></outline></outline>
  </outline>
  <outline type="rss" text="Top" xmlUrl="https://top.example/atom"/>
</body></opml>"#;

    fn feed(title: &str, url: &str, site: Option<&str>) -> Node {
        Node::Feed { title: title.into(), url: url.into(), site: site.map(Into::into) }
    }

    #[test]
    fn reads_opml_with_folders() {
        let tree = from_opml(OPML).unwrap();
        assert_eq!(
            tree,
            vec![
                Node::Folder {
                    name: "Tech".into(),
                    children: vec![
                        feed("A & B", "https://a.example/feed", Some("https://a.example/")),
                        Node::Folder { name: "Deeper".into(), children: vec![feed("C", "https://c.example/rss", None)] },
                    ],
                },
                feed("Top", "https://top.example/atom", None),
            ]
        );
    }

    #[test]
    fn opml_goes_out_and_back_unchanged() {
        let tree = from_opml(OPML).unwrap();
        assert_eq!(from_opml(&to_opml(&tree)).unwrap(), tree);
        assert!(to_opml(&tree).contains("text=\"A &amp; B\""));
    }

    /// Over the network, so only when asked: cargo test -- --ignored fetches_a_real_feed
    #[test]
    #[ignore]
    fn fetches_a_real_feed() {
        let (url, info, articles) = fetch("https://blog.rust-lang.org/feed.xml").unwrap();
        assert_eq!(url, "https://blog.rust-lang.org/feed.xml");
        assert!(!info.title.is_empty() && !articles.is_empty());
        // From the site's own page, finding its feed.
        let (found, _, _) = fetch("blog.rust-lang.org").unwrap();
        assert!(found.contains("feed"), "{found}");
        // An article's main text, read from its page when the feed has only a summary.
        let mut article = articles[0].clone();
        article.content = None;
        article.summary = Some("A summary.".into());
        let md = read_article(&article);
        assert!(md.len() > 1500, "{md}");
    }

    #[test]
    fn html_becomes_markdown() {
        let md = to_markdown("<h2>Part</h2><p>Some <strong>bold</strong> and <a href=\"https://x.example\">a link</a>.</p><p></p><p></p><ul><li>one</li><li>two</li></ul>");
        assert!(md.starts_with("## Part\n\nSome **bold** and [a link](https://x.example)."), "{md}");
        assert!(!md.contains("\n\n\n"));
        assert!(md.contains("one") && md.contains("two"));
    }

    #[test]
    fn a_feed_with_the_full_text_is_read_from_the_feed() {
        let long = format!("<p>{}</p>", "word ".repeat(400));
        let article = Article { id: "1".into(), feed: "f".into(), title: "Title".into(), link: None, published: None, summary: Some("short".into()), content: Some(long) };
        let md = read_article(&article);
        assert!(md.starts_with("# Title\n\nword word"));
    }

    #[test]
    fn remembers_what_was_read_while_its_article_is_kept() {
        let mut store = Store::default();
        let (_, articles) = parse_feed(RSS.as_bytes(), "f").unwrap();
        store.merge("f", articles.clone());
        store.set_read("f", "post-1", true);
        assert!(store.is_read(&articles[1]) && !store.is_read(&articles[0]));
        assert_eq!(store.unread()["f"], 1);
        store.set_read("f", "post-1", false);
        assert_eq!(store.unread()["f"], 2);
        store.set_read("f", "post-1", true);
        store.tree = vec![];
        store.forget_removed();
        assert!(store.read.is_empty());
    }

    #[test]
    fn keeps_the_newest_across_every_feed() {
        let mut store = Store::default();
        let article = |feed: &str, i: usize| Article { id: format!("{i}"), feed: feed.into(), title: format!("{i}"), link: None, published: Some(format!("2024-01-{:02}T{:02}:{:02}:00Z", 1 + i / 1440, i / 60 % 24, i % 60)), summary: None, content: None };
        // Old articles in one feed, newer in another: the newest KEEP in all stay.
        store.merge("old", (0..200).map(|i| article("old", i)).collect());
        store.merge("new", (200..400).map(|i| article("new", i)).collect());
        assert_eq!(store.articles.values().flatten().count(), KEEP);
        assert_eq!(store.articles["new"].len(), 200);
        assert_eq!(store.articles["old"].len(), 100);
        assert_eq!(store.articles["old"].last().unwrap().id, "100");
    }

    #[test]
    fn keeps_interesting_articles_however_old() {
        let mut store = Store::default();
        let article = |i: usize| Article { id: format!("{i}"), feed: "f".into(), title: format!("{i}"), link: None, published: Some(format!("2024-01-01T00:{:02}:{:02}Z", i / 60, i % 60)), summary: None, content: None };
        store.merge("f", (0..KEEP).map(article).collect());
        store.set_interesting("f", "0", true);
        store.set_highlights("f", "1", vec!["A paragraph.".into()]);
        // Newer articles push the oldest out, but not the ones marked.
        store.merge("f", (KEEP..KEEP + 5).map(article).collect());
        let ids: HashSet<String> = store.articles["f"].iter().map(|a| a.id.clone()).collect();
        assert!(ids.contains("0") && ids.contains("1") && !ids.contains("2"));
        assert_eq!(store.marked().len(), 2);
        assert_eq!(store.highlights_of(&article(1)), vec!["A paragraph.".to_string()]);
        store.set_highlights("f", "1", vec![]);
        assert_eq!(store.marked().len(), 1);
    }

    #[test]
    fn keeps_articles_newest_first_without_repeats() {
        let mut store = Store::default();
        let (_, articles) = parse_feed(RSS.as_bytes(), "f").unwrap();
        assert_eq!(store.merge("f", articles.clone()), 2);
        assert_eq!(store.merge("f", articles), 0);
        let titles: Vec<_> = store.articles["f"].iter().map(|a| a.title.as_str()).collect();
        assert_eq!(titles, ["Second", "First"]);
        // A feed taken out of the tree takes its articles with it.
        store.tree = vec![feed("Other", "g", None)];
        store.forget_removed();
        assert!(store.articles.is_empty());
    }
}

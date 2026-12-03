//! Daily News: RSS / Atom / JSON feeds you add yourself, fetched by Rust and cached for offline reading.

use feed_rs::model::Entry;
use rusqlite::{Connection, params};
use serde::Serialize;
use tauri::State;

use crate::db::{Db, new_id, now_ms};
use crate::error::{Error, Result, invalid};

/// Feeds aren't re-downloaded more often than this unless forced.
const MIN_REFRESH_MS: i64 = 30 * 60_000;
/// Articles older than this are pruned from the cache.
const KEEP_MS: i64 = 7 * 86_400_000;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Feed {
    pub id: String,
    pub url: String,
    pub title: Option<String>,
    pub enabled: bool,
    pub last_fetched_at: Option<i64>,
    pub last_error: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Article {
    pub id: String,
    pub feed_id: String,
    pub feed_title: Option<String>,
    pub url: Option<String>,
    pub title: String,
    pub summary: Option<String>,
    pub image_url: Option<String>,
    pub published_at: Option<i64>,
    pub read_at: Option<i64>,
}

// ---------------------------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------------------------

#[tauri::command]
pub async fn feeds_list(db: State<'_, Db>) -> Result<Vec<Feed>> {
    list_feeds(&db.conn())
}

/// Downloads and validates the feed, then stores it with its current articles.
#[tauri::command]
pub async fn feed_add(db: State<'_, Db>, url: String, name: Option<String>) -> Result<Feed> {
    let name = name.map(|n| n.trim().to_string()).filter(|n| !n.is_empty());
    let url = normalize_url(&url)?;
    let exists: bool = db.conn().query_row(
        "SELECT EXISTS (SELECT 1 FROM news_feed WHERE url = ?1 AND deleted_at IS NULL)",
        [&url],
        |r| r.get(0),
    )?;
    if exists {
        return invalid("You already follow this feed");
    }
    let fetched = fetch(&url, None, None)
        .await?
        .ok_or_else(|| Error::Network("Empty response".into()))?;
    let feed = parse(&fetched.body)?;
    let now = now_ms();
    let id = new_id();
    {
        let conn = db.conn();
        // Your name wins; otherwise the feed's own title.
        let title = name.or_else(|| {
            feed.title
                .as_ref()
                .map(|t| t.content.trim().to_string())
                .filter(|t| !t.is_empty())
        });
        let order: f64 = conn.query_row(
            "SELECT COALESCE(MAX(sort_order), 0) + 1 FROM news_feed",
            [],
            |r| r.get(0),
        )?;
        conn.execute(
            "INSERT INTO news_feed (id, url, title, enabled, sort_order, created_at, updated_at)
             VALUES (?1, ?2, ?3, 1, ?4, ?5, ?5)",
            params![id, url, title, order, now],
        )?;
        store_entries(&conn, &id, &feed.entries, now)?;
        record_fetch(
            &conn,
            &id,
            now,
            fetched.etag.as_deref(),
            fetched.last_modified.as_deref(),
            None,
        )?;
    }
    list_feeds(&db.conn())?
        .into_iter()
        .find(|f| f.id == id)
        .ok_or(Error::NotFound)
}

/// Renames a feed (the name shown on the Home news card).
#[tauri::command]
pub async fn feed_rename(db: State<'_, Db>, id: String, name: String) -> Result<()> {
    let name = name.trim();
    if name.is_empty() {
        return invalid("Name is required");
    }
    db.conn().execute(
        "UPDATE news_feed SET title = ?2, updated_at = ?3 WHERE id = ?1",
        params![id, name, now_ms()],
    )?;
    Ok(())
}

#[tauri::command]
pub async fn feed_set_enabled(db: State<'_, Db>, id: String, enabled: bool) -> Result<()> {
    db.conn().execute(
        "UPDATE news_feed SET enabled = ?2, updated_at = ?3 WHERE id = ?1",
        params![id, enabled, now_ms()],
    )?;
    Ok(())
}

#[tauri::command]
pub async fn feed_delete(db: State<'_, Db>, id: String) -> Result<()> {
    let conn = db.conn();
    conn.execute("DELETE FROM news_article WHERE feed_id = ?1", [&id])?;
    conn.execute("DELETE FROM news_feed_fetch WHERE feed_id = ?1", [&id])?;
    conn.execute(
        "UPDATE news_feed SET deleted_at = ?2, updated_at = ?2 WHERE id = ?1",
        params![id, now_ms()],
    )?;
    Ok(())
}

/// Re-downloads enabled feeds (all of them if `force`, else only stale ones). Failures are recorded per feed.
#[tauri::command]
pub async fn news_refresh(db: State<'_, Db>, force: bool) -> Result<()> {
    let now = now_ms();
    let due: Vec<(String, String, Option<String>, Option<String>)> = {
        let conn = db.conn();
        let mut stmt = conn.prepare(
            "SELECT f.id, f.url, x.etag, x.last_modified FROM news_feed f
             LEFT JOIN news_feed_fetch x ON x.feed_id = f.id
             WHERE f.deleted_at IS NULL AND f.enabled = 1
               AND (?1 OR x.last_fetched_at IS NULL OR x.last_fetched_at < ?2)",
        )?;
        stmt.query_map(params![force, now - MIN_REFRESH_MS], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
        })?
        .collect::<rusqlite::Result<_>>()?
    };
    for (id, url, etag, modified) in due {
        // Forced refreshes skip conditional headers so a fresh copy is always parsed.
        let (etag, modified) = if force {
            (None, None)
        } else {
            (etag, modified)
        };
        let result = fetch(&url, etag.as_deref(), modified.as_deref()).await;
        let conn = db.conn();
        match result {
            Ok(Some(f)) => match parse(&f.body) {
                Ok(feed) => {
                    store_entries(&conn, &id, &feed.entries, now)?;
                    record_fetch(
                        &conn,
                        &id,
                        now,
                        f.etag.as_deref(),
                        f.last_modified.as_deref(),
                        None,
                    )?;
                }
                Err(e) => record_fetch(&conn, &id, now, None, None, Some(&e.to_string()))?,
            },
            Ok(None) => record_fetch(&conn, &id, now, etag.as_deref(), modified.as_deref(), None)?, // 304
            Err(e) => record_fetch(
                &conn,
                &id,
                now,
                etag.as_deref(),
                modified.as_deref(),
                Some(&e.to_string()),
            )?,
        }
    }
    db.conn().execute(
        "DELETE FROM news_article WHERE COALESCE(published_at, fetched_at) < ?1",
        [now - KEEP_MS],
    )?;
    Ok(())
}

/// Newest cached articles from enabled feeds.
#[tauri::command]
pub async fn news_list(db: State<'_, Db>, limit: i64) -> Result<Vec<Article>> {
    list_articles(&db.conn(), limit)
}

#[tauri::command]
pub async fn article_mark_read(db: State<'_, Db>, id: String) -> Result<()> {
    db.conn().execute(
        "UPDATE news_article SET read_at = COALESCE(read_at, ?2) WHERE id = ?1",
        params![id, now_ms()],
    )?;
    Ok(())
}

// ---------------------------------------------------------------------------------------------
// Logic
// ---------------------------------------------------------------------------------------------

fn normalize_url(url: &str) -> Result<String> {
    let url = url.trim();
    let url = if url.contains("://") {
        url.to_string()
    } else {
        format!("https://{url}")
    };
    if !(url.starts_with("https://") || url.starts_with("http://")) || url.len() < 12 {
        return invalid("Enter a feed address, e.g. https://example.com/rss");
    }
    Ok(url)
}

pub fn list_feeds(conn: &Connection) -> Result<Vec<Feed>> {
    let mut stmt = conn.prepare(
        "SELECT f.id, f.url, f.title, f.enabled, x.last_fetched_at, x.last_error
         FROM news_feed f LEFT JOIN news_feed_fetch x ON x.feed_id = f.id
         WHERE f.deleted_at IS NULL ORDER BY f.sort_order",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(Feed {
            id: r.get(0)?,
            url: r.get(1)?,
            title: r.get(2)?,
            enabled: r.get(3)?,
            last_fetched_at: r.get(4)?,
            last_error: r.get(5)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

pub fn list_articles(conn: &Connection, limit: i64) -> Result<Vec<Article>> {
    let mut stmt = conn.prepare(
        "SELECT a.id, a.feed_id, f.title, a.url, a.title, a.summary, a.image_url, a.published_at, a.read_at
         FROM news_article a JOIN news_feed f ON f.id = a.feed_id
         WHERE f.deleted_at IS NULL AND f.enabled = 1
         ORDER BY COALESCE(a.published_at, a.fetched_at) DESC LIMIT ?1",
    )?;
    let rows = stmt.query_map([limit.clamp(1, 200)], |r| {
        Ok(Article {
            id: r.get(0)?,
            feed_id: r.get(1)?,
            feed_title: r.get(2)?,
            url: r.get(3)?,
            title: r.get(4)?,
            summary: r.get(5)?,
            image_url: r.get(6)?,
            published_at: r.get(7)?,
            read_at: r.get(8)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

fn record_fetch(
    conn: &Connection,
    feed_id: &str,
    at: i64,
    etag: Option<&str>,
    modified: Option<&str>,
    error: Option<&str>,
) -> Result<()> {
    conn.execute(
        "INSERT INTO news_feed_fetch (feed_id, last_fetched_at, etag, last_modified, last_error)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT (feed_id) DO UPDATE SET last_fetched_at = excluded.last_fetched_at, etag = excluded.etag,
           last_modified = excluded.last_modified, last_error = excluded.last_error",
        params![feed_id, at, etag, modified, error],
    )?;
    Ok(())
}

pub fn parse(body: &[u8]) -> Result<feed_rs::model::Feed> {
    feed_rs::parser::parse(body)
        .map_err(|e| Error::Invalid(format!("That doesn't look like an RSS/Atom feed ({e})")))
}

/// Inserts new entries; existing ones (same guid) keep their read state.
pub fn store_entries(conn: &Connection, feed_id: &str, entries: &[Entry], now: i64) -> Result<()> {
    let tx = conn.unchecked_transaction()?;
    for e in entries {
        let Some(title) = e
            .title
            .as_ref()
            .map(|t| clean_text(&t.content, 300))
            .filter(|t| !t.is_empty())
        else {
            continue;
        };
        let url = e.links.first().map(|l| l.href.clone());
        let guid = if e.id.is_empty() {
            url.clone().unwrap_or_else(|| title.clone())
        } else {
            e.id.clone()
        };
        let summary = e
            .summary
            .as_ref()
            .map(|s| s.content.clone())
            .or_else(|| e.content.as_ref().and_then(|c| c.body.clone()))
            .map(|s| clean_text(&s, 280))
            .filter(|s| !s.is_empty());
        let image = e
            .media
            .iter()
            .flat_map(|m| {
                m.thumbnails.iter().map(|t| t.image.uri.clone()).chain(
                    m.content
                        .iter()
                        .filter_map(|c| c.url.as_ref().map(|u| u.to_string())),
                )
            })
            .next();
        let published = e
            .published
            .as_ref()
            .or(e.updated.as_ref())
            .map(|d| d.timestamp().as_millisecond());
        tx.execute(
            "INSERT INTO news_article (id, feed_id, guid, url, title, summary, image_url, published_at, fetched_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
             ON CONFLICT (feed_id, guid) DO UPDATE SET title = excluded.title, summary = excluded.summary,
               url = excluded.url, image_url = excluded.image_url",
            params![new_id(), feed_id, guid, url, title, summary, image, published, now],
        )?;
    }
    tx.commit()?;
    Ok(())
}

/// Strips HTML tags, decodes common entities, collapses whitespace and truncates on a word boundary.
fn clean_text(html: &str, max: usize) -> String {
    let mut out = String::with_capacity(html.len());
    let mut in_tag = false;
    for ch in html.chars() {
        match ch {
            '<' => in_tag = true,
            '>' if in_tag => {
                in_tag = false;
                out.push(' ');
            }
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    let decoded = out
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&#8217;", "’")
        .replace("&#8220;", "“")
        .replace("&#8221;", "”");
    let text = decoded.split_whitespace().collect::<Vec<_>>().join(" ");
    if text.chars().count() <= max {
        return text;
    }
    let cut: String = text.chars().take(max).collect();
    let cut = cut.rsplit_once(' ').map(|(a, _)| a).unwrap_or(&cut);
    format!("{cut}…")
}

struct Fetched {
    body: Vec<u8>,
    etag: Option<String>,
    last_modified: Option<String>,
}

/// GET with conditional headers; `Ok(None)` on 304 Not Modified.
async fn fetch(url: &str, etag: Option<&str>, modified: Option<&str>) -> Result<Option<Fetched>> {
    let net = |e: reqwest::Error| Error::Network(e.to_string());
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .user_agent("OpenLife-RSS/0.1")
        .build()
        .map_err(net)?;
    let mut req = client.get(url);
    if let Some(e) = etag {
        req = req.header("If-None-Match", e);
    }
    if let Some(m) = modified {
        req = req.header("If-Modified-Since", m);
    }
    let resp = req.send().await.map_err(net)?;
    if resp.status() == reqwest::StatusCode::NOT_MODIFIED {
        return Ok(None);
    }
    let resp = resp.error_for_status().map_err(net)?;
    let header = |name: &str| {
        resp.headers()
            .get(name)
            .and_then(|v| v.to_str().ok())
            .map(str::to_string)
    };
    let (etag, last_modified) = (header("etag"), header("last-modified"));
    let body = resp.bytes().await.map_err(net)?.to_vec();
    Ok(Some(Fetched {
        body,
        etag,
        last_modified,
    }))
}

// ---------------------------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    const RSS: &str = r#"<?xml version="1.0"?>
<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/"><channel><title>Test News</title>
  <item><title>First &amp; foremost</title><link>https://ex.com/1</link><guid>a1</guid>
    <description><![CDATA[<p>Hello <b>world</b>&nbsp;today</p>]]></description>
    <pubDate>Tue, 01 Dec 2026 08:00:00 GMT</pubDate>
    <media:thumbnail url="https://ex.com/1.jpg"/></item>
  <item><title>Second</title><link>https://ex.com/2</link><guid>a2</guid></item>
</channel></rss>"#;

    const ATOM: &str = r#"<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom"><title>Atom Site</title><id>urn:x</id><updated>2026-12-01T10:00:00Z</updated>
  <entry><title>Atom entry</title><id>urn:e1</id><link href="https://ex.com/a"/><updated>2026-12-01T09:00:00Z</updated>
    <summary>Short summary</summary></entry>
</feed>"#;

    fn add_feed(conn: &Connection, url: &str) -> String {
        let id = new_id();
        conn.execute(
            "INSERT INTO news_feed (id, url, enabled, sort_order, created_at, updated_at) VALUES (?1, ?2, 1, 1, 0, 0)",
            params![id, url],
        )
        .unwrap();
        id
    }

    #[test]
    fn parses_rss_and_atom_and_dedups() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.conn();
        let rss = add_feed(&conn, "https://ex.com/rss");
        let atom = add_feed(&conn, "https://ex.com/atom");
        let now = now_ms();
        store_entries(&conn, &rss, &parse(RSS.as_bytes()).unwrap().entries, now).unwrap();
        store_entries(&conn, &rss, &parse(RSS.as_bytes()).unwrap().entries, now).unwrap(); // re-fetch: no duplicates
        store_entries(&conn, &atom, &parse(ATOM.as_bytes()).unwrap().entries, now).unwrap();

        let list = list_articles(&conn, 50).unwrap();
        assert_eq!(list.len(), 3);
        let first = list
            .iter()
            .find(|a| a.url.as_deref() == Some("https://ex.com/1"))
            .unwrap();
        assert_eq!(first.title, "First & foremost");
        assert_eq!(first.summary.as_deref(), Some("Hello world today"));
        assert_eq!(first.image_url.as_deref(), Some("https://ex.com/1.jpg"));
        assert!(
            list.iter()
                .any(|a| a.title == "Atom entry" && a.summary.as_deref() == Some("Short summary"))
        );
    }

    #[test]
    fn rejects_non_feeds_and_cleans_text() {
        assert!(parse(b"<html><body>nope</body></html>").is_err());
        assert_eq!(clean_text("a <i>b</i>   c", 100), "a b c");
        assert_eq!(clean_text("one two three four", 9), "one two…");
        assert!(normalize_url("ftp://x").is_err());
        assert_eq!(
            normalize_url("example.com/rss").unwrap(),
            "https://example.com/rss"
        );
    }
}

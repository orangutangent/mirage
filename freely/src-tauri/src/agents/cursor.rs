use serde_json::{json, Value};
pub fn clean(text: &str) -> String {
    let mut chars = text.chars();
    let mut plain = String::new();
    while let Some(c) = chars.next() {
        if c != '\x1b' {
            plain.push(c);
            continue;
        }
        match chars.next() {
            Some('[') => {
                chars.by_ref().find(|c| ('@'..='~').contains(c));
            }
            Some(']') => {
                chars.by_ref().find(|c| matches!(c, '\x07' | '\x1b'));
            }
            _ => {}
        }
    }
    plain
}

pub fn models(raw: &str) -> Vec<Value> {
    let mut list = vec![json!({"id":"auto","label":"Auto","contextWindow":200000})];
    for line in clean(raw).lines() {
        let line = line
            .trim()
            .trim_end_matches(" (current, default)")
            .trim_end_matches(" (default)")
            .trim_end_matches(" (current)");
        let (id, label) = line.split_once(" - ").unwrap_or((line, line));
        if id.is_empty()
            || id.starts_with('-')
            || id.contains(':')
            || id.contains(char::is_whitespace)
            || list.iter().any(|m| m["id"] == id)
        {
            continue;
        }
        list.push(json!({"id":id,"label":label,"contextWindow":200000}));
    }
    list
}

pub fn text(v: &Value) -> String {
    content(&v["message"]["content"])
}
pub fn content(content: &Value) -> String {
    if let Some(s) = content.as_str() {
        return s.into();
    }
    content
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|b| b["text"].as_str())
        .collect()
}

pub fn delta(v: &Value, partial: &mut String) -> String {
    let chunk = text(v);
    if chunk.is_empty() {
        return String::new();
    }
    if v["timestamp_ms"].is_number() {
        partial.push_str(&chunk);
        return chunk;
    }
    let prev = std::mem::take(partial);
    if prev.is_empty() {
        return chunk;
    }
    chunk.strip_prefix(&prev).unwrap_or("").to_owned()
}

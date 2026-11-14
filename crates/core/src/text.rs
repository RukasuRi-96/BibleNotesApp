//! Helpers for MySword scripture markup (a GBF-like tag set mixed with HTML).
//!
//! Common tags:
//!   `<WG1234>` / `<WH1234>`  Strong's number for the preceding word
//!   `<WT...>`                morphology
//!   `<FI>..<Fi>`             italic (words supplied by translators)
//!   `<FR>..<Fr>`             words of Jesus (red letter)
//!   `<RF>..<Rf>`             translator note
//!   `<TS>..<Ts>` (TS1..TS3)  heading
//!   `<CM>` / `<CL>`          paragraph / line break

/// Extract plain, searchable text from a scripture string: removes all tags and
/// drops the content of notes and headings.
pub fn plain_text(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut skip_depth = 0usize; // inside <RF> or <TS>
    let mut rest = s;
    while let Some(lt) = rest.find('<') {
        if skip_depth == 0 {
            out.push_str(&rest[..lt]);
        }
        let after = &rest[lt + 1..];
        match after.find('>') {
            Some(gt) => {
                let tag = &after[..gt];
                let name: String = tag.chars().take_while(|c| c.is_ascii_alphanumeric()).collect();
                if name == "RF" || name == "TS" || name.starts_with("TS") && name[2..].chars().all(|c| c.is_ascii_digit()) {
                    skip_depth += 1;
                } else if (name == "Rf" || name == "Ts") && skip_depth > 0 {
                    skip_depth -= 1;
                } else if skip_depth == 0 && (name == "CM" || name == "CL" || name == "br") {
                    out.push(' ');
                }
                rest = &after[gt + 1..];
            }
            None => {
                // stray '<' – keep it literally
                if skip_depth == 0 {
                    out.push('<');
                }
                rest = after;
            }
        }
    }
    if skip_depth == 0 {
        out.push_str(rest);
    }
    decode_entities(&collapse_ws(&out))
}

fn collapse_ws(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut prev_space = true;
    for c in s.chars() {
        if c.is_whitespace() {
            if !prev_space {
                out.push(' ');
            }
            prev_space = true;
        } else {
            out.push(c);
            prev_space = false;
        }
    }
    if out.ends_with(' ') {
        out.pop();
    }
    out
}

fn decode_entities(s: &str) -> String {
    if !s.contains('&') {
        return s.to_string();
    }
    s.replace("&nbsp;", " ")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&#x27;", "'")
        .replace("&amp;", "&")
}

/// Strong's numbers in a scripture string, normalised to e.g. "G26" / "H157".
pub fn strongs_in(s: &str) -> Vec<String> {
    let mut out = Vec::new();
    let b = s.as_bytes();
    let mut i = 0;
    while i + 3 < b.len() {
        if b[i] == b'<' && b[i + 1] == b'W' && (b[i + 2] == b'G' || b[i + 2] == b'H') {
            let mut j = i + 3;
            while j < b.len() && b[j].is_ascii_digit() {
                j += 1;
            }
            if j > i + 3 {
                let num: u32 = s[i + 3..j].parse().unwrap_or(0);
                out.push(format!("{}{}", b[i + 2] as char, num));
            }
            i = j;
        } else {
            i += 1;
        }
    }
    out
}

/// Normalise user input like "g0026", "G26", "26" (with default testament) to "G26".
pub fn normalize_strong(s: &str) -> Option<String> {
    let s = s.trim();
    let mut chars = s.chars();
    let first = chars.next()?.to_ascii_uppercase();
    if first != 'G' && first != 'H' {
        return None;
    }
    let digits: String = chars.as_str().chars().take_while(|c| c.is_ascii_digit()).collect();
    if digits.is_empty() || digits.len() > 5 {
        return None;
    }
    let rest = &chars.as_str()[digits.len()..];
    if !rest.chars().all(|c| c.is_ascii_alphabetic()) || rest.len() > 1 {
        return None;
    }
    let n: u32 = digits.parse().ok()?;
    Some(format!("{first}{n}"))
}

/// Decode `%XX` escapes (as produced by JavaScript's `encodeURIComponent`) and `+`.
pub fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Some(v) = std::str::from_utf8(&b[i + 1..i + 3]).ok().and_then(|h| u8::from_str_radix(h, 16).ok()) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(if b[i] == b'+' { b' ' } else { b[i] });
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plain_text_strips_tags_notes_and_headings() {
        let s = "<TS>The Creation<Ts>In the beginning<WH7225> God<WH430> <FI>was<Fi> here.<RF>a note<Rf><CM>Next";
        assert_eq!(plain_text(s), "In the beginning God was here. Next");
    }

    #[test]
    fn plain_text_handles_numbered_headings_and_entities() {
        let s = "<TS1>Title<Ts><TS2>Sub<Ts>Tom &amp; Jerry<br/>x";
        assert_eq!(plain_text(s), "Tom & Jerry x");
    }

    #[test]
    fn strongs_extraction() {
        let s = "created<WH1254><WH853> the heaven<WH8064> loved<WG25> x<WG0026>";
        assert_eq!(strongs_in(s), vec!["H1254", "H853", "H8064", "G25", "G26"]);
    }

    #[test]
    fn percent_decoding() {
        assert_eq!(percent_decode("Sermons%2FJohn%203%3A16%20%C3%BC.bnote"), "Sermons/John 3:16 ü.bnote");
        assert_eq!(percent_decode("a+b%"), "a b%");
    }

    #[test]
    fn strong_normalisation() {
        assert_eq!(normalize_strong("g0026").as_deref(), Some("G26"));
        assert_eq!(normalize_strong("H157").as_deref(), Some("H157"));
        assert_eq!(normalize_strong("H1254a").as_deref(), Some("H1254"));
        assert_eq!(normalize_strong("love"), None);
        assert_eq!(normalize_strong("G"), None);
    }
}

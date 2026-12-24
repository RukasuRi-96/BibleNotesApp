//! The date a note is about, for sorting the notes list.
//!
//! New notes are named after the day they were written ("Sunday, 22 November 2026",
//! "Sunday, December 13, 2026", "Sonntag, 22. November 2026", …), so a date in the title is
//! the note's date. Notes without one use the day they were created. Writing on an old note
//! later does not change either, so the list keeps the order of the sermons.

const MONTHS: &[(&str, u32)] = &[
    ("january", 1),
    ("jan", 1),
    ("januar", 1),
    ("jänner", 1),
    ("february", 2),
    ("feb", 2),
    ("februar", 2),
    ("march", 3),
    ("mar", 3),
    ("märz", 3),
    ("mär", 3),
    ("mrz", 3),
    ("april", 4),
    ("apr", 4),
    ("may", 5),
    ("mai", 5),
    ("june", 6),
    ("jun", 6),
    ("juni", 6),
    ("july", 7),
    ("jul", 7),
    ("juli", 7),
    ("august", 8),
    ("aug", 8),
    ("september", 9),
    ("sep", 9),
    ("sept", 9),
    ("october", 10),
    ("oct", 10),
    ("oktober", 10),
    ("okt", 10),
    ("november", 11),
    ("nov", 11),
    ("december", 12),
    ("dec", 12),
    ("dezember", 12),
    ("dez", 12),
];

fn month_of(word: &str) -> Option<u32> {
    let w = word.to_lowercase();
    MONTHS.iter().find(|(name, _)| *name == w).map(|&(_, m)| m)
}

fn days_in_month(y: i64, m: u32) -> u32 {
    match m {
        2 if (y % 4 == 0 && y % 100 != 0) || y % 400 == 0 => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    }
}

fn valid(y: i64, m: u32, d: u32) -> bool {
    (1900..=2200).contains(&y) && (1..=12).contains(&m) && d >= 1 && d <= days_in_month(y, m)
}

/// Days since 1970-01-01 of a calendar date (proleptic Gregorian).
fn days_from_civil(y: i64, m: u32, d: u32) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (m as i64 + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d as i64 - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// The calendar year of a time (ms since 1970, UTC).
fn year_of(ms: u64) -> i64 {
    let days = (ms / 86_400_000) as i64;
    // civil_from_days, year only
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    yoe + era * 400 + if m <= 2 { 1 } else { 0 }
}

/// A date written in a note's title, as (year, month, day). A title without a year takes the
/// year from `fallback_ms` (when the note was made).
pub fn date_in_title(title: &str, fallback_ms: u64) -> Option<(i64, u32, u32)> {
    let words: Vec<&str> = title.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).collect();
    let number = |w: &str| -> Option<i64> { (w.len() <= 4 && w.bytes().all(|b| b.is_ascii_digit())).then(|| w.parse().ok()).flatten() };
    let day = |w: Option<&&str>| w.and_then(|w| number(w)).filter(|n| (1..=31).contains(n)).map(|n| n as u32);
    let year = words.iter().filter(|w| w.len() == 4).find_map(|w| number(w).filter(|n| (1900..=2200).contains(n)));

    // "22 November 2026", "November 22, 2026", "22. November 2026"
    for (i, w) in words.iter().enumerate() {
        let Some(m) = month_of(w) else { continue };
        let d = day(i.checked_sub(1).and_then(|j| words.get(j))).or_else(|| day(words.get(i + 1)));
        if let Some(d) = d {
            let y = year.unwrap_or_else(|| year_of(fallback_ms));
            if valid(y, m, d) {
                return Some((y, m, d));
            }
        }
    }
    // "2026-11-22" and "22.11.2026"
    for win in words.windows(3) {
        let (a, b, c) = (number(win[0]), number(win[1]), number(win[2]));
        let (Some(a), Some(b), Some(c)) = (a, b, c) else { continue };
        let (y, m, d) = if win[0].len() == 4 { (a, b, c) } else if win[2].len() == 4 { (c, b, a) } else { continue };
        if (1..=12).contains(&m) && (1..=31).contains(&d) && valid(y, m as u32, d as u32) {
            return Some((y, m as u32, d as u32));
        }
    }
    None
}

/// The note's date (ms since 1970): the date in its title at noon, otherwise when it was created.
pub fn note_date(title: &str, created_ms: u64) -> u64 {
    match date_in_title(title, created_ms) {
        Some((y, m, d)) => (days_from_civil(y, m, d) * 86_400_000 + 12 * 3_600_000).max(0) as u64,
        None => created_ms,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const DEC_2026: u64 = 1_797_000_000_000; // 11 December 2026

    #[test]
    fn reads_the_dates_new_notes_are_named_after() {
        assert_eq!(date_in_title("Sunday, 22 November 2026", 0), Some((2026, 11, 22)));
        assert_eq!(date_in_title("Sunday, December 13, 2026 (16)", 0), Some((2026, 12, 13)));
        assert_eq!(date_in_title("Sonntag, 22. November 2026", 0), Some((2026, 11, 22)));
        assert_eq!(date_in_title("Monday, 14 December", DEC_2026), Some((2026, 12, 14)));
        assert_eq!(date_in_title("Sunday, 22 November 2026 (edited on this device 2026-12-24 10.30)", 0), Some((2026, 11, 22)));
        assert_eq!(date_in_title("3 Mär 2025 Predigt", 0), Some((2025, 3, 3)));
        assert_eq!(date_in_title("Sermon 2026-11-22", 0), Some((2026, 11, 22)));
        assert_eq!(date_in_title("Predigt 22.11.2026", 0), Some((2026, 11, 22)));
    }

    #[test]
    fn titles_without_a_date() {
        for t in ["Pece drafts", "Mark 4 study", "May God bless", "Psalm 23", "Untitled (2)", "31 February 2026"] {
            assert_eq!(date_in_title(t, DEC_2026), None, "{t}");
        }
        assert_eq!(note_date("Pece drafts", 123), 123);
    }

    #[test]
    fn dates_become_times() {
        assert_eq!(days_from_civil(1970, 1, 1), 0);
        assert_eq!(days_from_civil(2026, 12, 24), 20_811);
        assert_eq!(year_of(DEC_2026), 2026);
        assert_eq!(year_of(0), 1970);
        assert!(note_date("Sunday, 20 December 2026", 0) > note_date("Sunday, 13 December 2026", 0));
        assert!(note_date("Sunday, 6 December 2026", 0) > note_date("Sunday, 29 November 2026", 0));
    }
}

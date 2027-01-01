const MODIFIER_SYMBOLS: [char; 4] = ['⌘', '⌃', '⌥', '⇧'];
const MODIFIER_WORDS: [&str; 4] = ["Ctrl", "Alt", "Shift", "Meta"];
const SYMBOL_STROKE_SEPARATOR: char = ' ';
const WORD_STROKE_SEPARATOR: &str = ", ";
const NUMPAD_PREFIX: &str = "NumPad ";

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Strokes {
    pub strokes: Vec<Vec<String>>,
    pub joiner: bool,
}

pub fn strokes_of(keys: &str) -> Strokes {
    if keys.contains(MODIFIER_SYMBOLS) {
        Strokes { strokes: symbol_strokes(keys), joiner: false }
    } else {
        Strokes { strokes: word_strokes(keys), joiner: true }
    }
}

fn symbol_strokes(keys: &str) -> Vec<Vec<String>> {
    let mut strokes = Vec::new();
    let mut rest = keys.trim_start_matches(SYMBOL_STROKE_SEPARATOR);
    while !rest.is_empty() {
        let (stroke, after) = split_symbol_stroke(rest);
        strokes.push(stroke);
        rest = after.trim_start_matches(SYMBOL_STROKE_SEPARATOR);
    }
    strokes
}

fn split_symbol_stroke(text: &str) -> (Vec<String>, &str) {
    let mut stroke = Vec::new();
    let mut rest = text;
    while let Some(symbol) = rest.chars().next().filter(|first| MODIFIER_SYMBOLS.contains(first)) {
        let modifier = symbol.to_string();
        if stroke.contains(&modifier) {
            return (stroke, rest);
        }
        rest = &rest[modifier.len()..];
        stroke.push(modifier);
    }
    let (label, after) = rest.split_at(label_length(rest));
    if !label.is_empty() {
        stroke.push(label.to_owned());
    }
    (stroke, after)
}

fn label_length(text: &str) -> usize {
    let numpad_key = text.strip_prefix(NUMPAD_PREFIX).and_then(|after| after.chars().next());
    match numpad_key {
        Some(key) => NUMPAD_PREFIX.len() + key.len_utf8(),
        None => text.find(SYMBOL_STROKE_SEPARATOR).unwrap_or(text.len()),
    }
}

fn word_strokes(keys: &str) -> Vec<Vec<String>> {
    keys.split(WORD_STROKE_SEPARATOR).map(word_stroke).filter(|stroke| !stroke.is_empty()).collect()
}

fn word_stroke(text: &str) -> Vec<String> {
    let mut stroke = Vec::new();
    let mut rest = text;
    while let Some((modifier, after)) = split_leading_modifier(rest) {
        stroke.push(modifier.to_owned());
        rest = after;
    }
    if !rest.is_empty() {
        stroke.push(rest.to_owned());
    }
    stroke
}

fn split_leading_modifier(text: &str) -> Option<(&str, &str)> {
    text.split_once('+').filter(|(word, _)| MODIFIER_WORDS.contains(word))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn assert_strokes(keys: &str, strokes: &[&[&str]], joiner: bool) {
        let split = strokes_of(keys);
        assert_eq!(split.strokes, strokes, "{keys:?}");
        assert_eq!(split.joiner, joiner, "{keys:?}");
    }

    #[test]
    fn mac_symbols_split_without_a_joiner() {
        let table: [(&str, &[&[&str]]); 7] = [
            ("⇧⌘O", &[&["⇧", "⌘", "O"]]),
            ("⌘K ⌘I", &[&["⌘", "K"], &["⌘", "I"]]),
            ("⇧⇧", &[&["⇧"], &["⇧"]]),
            ("⌥⌥↑", &[&["⌥"], &["⌥", "↑"]]),
            ("⌘NumPad +", &[&["⌘", "NumPad +"]]),
            ("⌥F3", &[&["⌥", "F3"]]),
            ("⌘,", &[&["⌘", ","]]),
        ];
        for (keys, strokes) in table {
            assert_strokes(keys, strokes, false);
        }
    }

    #[test]
    fn words_split_with_a_joiner() {
        let table: [(&str, &[&[&str]]); 6] = [
            ("Ctrl+Shift+N", &[&["Ctrl", "Shift", "N"]]),
            ("Ctrl+K, Ctrl+I", &[&["Ctrl", "K"], &["Ctrl", "I"]]),
            ("Shift, Shift", &[&["Shift"], &["Shift"]]),
            ("Ctrl++", &[&["Ctrl", "+"]]),
            ("Ctrl+,, Ctrl+K", &[&["Ctrl", ","], &["Ctrl", "K"]]),
            ("Ctrl+NumPad +", &[&["Ctrl", "NumPad +"]]),
        ];
        for (keys, strokes) in table {
            assert_strokes(keys, strokes, true);
        }
    }

    #[test]
    fn key_without_a_modifier_is_one_key() {
        for keys in ["F7", "F7 F8"] {
            assert_strokes(keys, &[&[keys]], true);
        }
    }

    #[test]
    fn cut_text_gives_no_empty_key() {
        assert_strokes("⌘NumPad ", &[&["⌘", "NumPad"]], false);
        assert_strokes(" ⌘  K ", &[&["⌘"], &["K"]], false);
        assert_strokes("Ctrl+, ", &[&["Ctrl"]], true);
        assert_strokes("", &[], true);
    }
}

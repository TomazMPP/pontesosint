//! Text of an HTML page. Nothing is executed, loaded or kept as markup.

/// Elements whose content is not text of the page.
const SKIPPED: &[&str] =
    &["script", "style", "noscript", "template", "svg", "iframe", "object", "canvas", "select", "textarea"];
/// Elements that start a line.
const BLOCKS: &[&str] = &[
    "address", "article", "aside", "blockquote", "br", "dd", "div", "dl", "dt", "figcaption", "figure", "footer",
    "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "li", "main", "nav", "ol", "p", "pre", "section",
    "table", "tr", "ul",
];
const CELLS: &[&str] = &["td", "th"];

/// Names of the characters U+00A0 to U+00FF, in order.
const LATIN1: &str = "nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn \
    sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde \
    Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde \
    Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil \
    egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave \
    uacute ucirc uuml yacute thorn yuml";
const ENTITIES: &[(&str, char)] = &[
    ("amp", '&'),
    ("lt", '<'),
    ("gt", '>'),
    ("quot", '"'),
    ("apos", '\''),
    ("ndash", '–'),
    ("mdash", '—'),
    ("lsquo", '‘'),
    ("rsquo", '’'),
    ("ldquo", '“'),
    ("rdquo", '”'),
    ("bull", '•'),
    ("hellip", '…'),
    ("euro", '€'),
    ("trade", '™'),
];

pub struct Page {
    pub title: Option<String>,
    pub text: String,
}

/// Title and visible text, one line per block.
pub fn extract(html: &str) -> Page {
    // ASCII lowercase keeps every byte offset.
    let lower = html.to_ascii_lowercase();
    let mut title = None;
    let mut out = Lines::default();
    let mut at = 0;
    while let Some(found) = html[at..].find('<') {
        out.push(&html[at..at + found]);
        at += found;
        if lower[at..].starts_with("<!--") {
            at = after(&lower, at, "-->");
            continue;
        }
        let Some(tag) = tag(&lower[at..]) else {
            out.push("<");
            at += 1;
            continue;
        };
        at += tag.len;
        if !tag.closing && (tag.name == "title" || SKIPPED.contains(&tag.name)) {
            let end = lower[at..].find(&format!("</{}", tag.name)).map_or(html.len(), |e| at + e);
            if tag.name == "title" && title.is_none() {
                title = Some(text(&html[at..end])).filter(|t| !t.is_empty());
            }
            at = end;
        } else if BLOCKS.contains(&tag.name) {
            out.line();
        } else if CELLS.contains(&tag.name) {
            out.push(" ");
        }
    }
    out.push(&html[at..]);
    Page { title, text: out.text.trim_end().to_string() }
}

/// A fragment as one line of text.
pub fn text(html: &str) -> String {
    let mut out = Lines::default();
    let mut rest = html;
    while let Some(found) = rest.find('<') {
        out.push(&rest[..found]);
        rest = &rest[found..];
        let len = tag(rest).map_or(1, |t| t.len);
        if len == 1 {
            out.push("<");
        }
        rest = &rest[len..];
    }
    out.push(rest);
    out.text
}

/// Charset declared in the first bytes of a page, when the server sent none.
pub fn declared_charset(bytes: &[u8]) -> Option<String> {
    let head = String::from_utf8_lossy(&bytes[..bytes.len().min(1024)]).to_ascii_lowercase();
    let value = head.split_once("charset=")?.1.trim_start_matches(['"', '\'']);
    let label: String = value.chars().take_while(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_')).collect();
    (!label.is_empty()).then_some(label)
}

fn after(text: &str, from: usize, end: &str) -> usize {
    text[from..].find(end).map_or(text.len(), |e| from + e + end.len())
}

struct Tag<'a> {
    /// Empty for declarations.
    name: &'a str,
    closing: bool,
    len: usize,
}

/// Reads the tag at the start of `s`. `None` when the `<` is only text.
fn tag(s: &str) -> Option<Tag<'_>> {
    let closing = s.starts_with("</");
    let body = &s[if closing { 2 } else { 1 }..];
    let first = body.chars().next()?;
    if !first.is_ascii_alphabetic() && !matches!(first, '!' | '?') {
        return None;
    }
    let name_len = body.find(|c: char| !c.is_ascii_alphanumeric()).unwrap_or(body.len());
    let mut quote = None;
    let end = s.char_indices().find(|&(_, c)| {
        match (quote, c) {
            (None, '>') => return true,
            (None, '"' | '\'') => quote = Some(c),
            (Some(q), c) if q == c => quote = None,
            _ => {}
        }
        false
    });
    Some(Tag { name: &body[..name_len], closing, len: end.map_or(s.len(), |(i, _)| i + 1) })
}

/// Collapses white space as a browser would.
#[derive(Default)]
struct Lines {
    text: String,
    space: bool,
}

impl Lines {
    fn push(&mut self, raw: &str) {
        let mut rest = raw;
        while let Some(found) = rest.find('&') {
            self.plain(&rest[..found]);
            rest = &rest[found..];
            let (c, len) = entity(rest).unwrap_or(('&', 1));
            self.char(c);
            rest = &rest[len..];
        }
        self.plain(rest);
    }

    fn plain(&mut self, s: &str) {
        s.chars().for_each(|c| self.char(c));
    }

    fn char(&mut self, c: char) {
        if c.is_whitespace() {
            self.space = true;
        } else if !c.is_control() {
            if self.space && !self.text.is_empty() && !self.text.ends_with('\n') {
                self.text.push(' ');
            }
            self.space = false;
            self.text.push(c);
        }
    }

    fn line(&mut self) {
        self.space = false;
        if !self.text.is_empty() && !self.text.ends_with('\n') {
            self.text.push('\n');
        }
    }
}

/// The character a reference at the start of `s` stands for, and its length.
fn entity(s: &str) -> Option<(char, usize)> {
    let end = s.bytes().take(12).position(|b| b == b';')?;
    let name = &s[1..end];
    let c = if let Some(number) = name.strip_prefix('#') {
        let code = match number.strip_prefix(['x', 'X']) {
            Some(hex) => u32::from_str_radix(hex, 16).ok()?,
            None => number.parse().ok()?,
        };
        char::from_u32(code)?
    } else if let Some((_, c)) = ENTITIES.iter().find(|(n, _)| *n == name) {
        *c
    } else {
        char::from_u32(0xA0 + u32::try_from(LATIN1.split_whitespace().position(|n| n == name)?).ok()?)?
    };
    Some((c, end + 1))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_the_text_and_drops_the_rest() {
        let page = extract(
            "<!doctype html><HTML><head><title>Jo&atilde;o &amp; Cia</title>
             <style>p { color: red }</style><script>alert('<p>x</p>')</script></head>
             <body data-x=\"a > b\"><!-- secret <b>note</b> --><h1>T&iacute;tulo</h1>
             <p>Um   par&#225;grafo<br>em <b>duas</b>&nbsp;linhas</p>
             <table><tr><td>A</td><td>B</td></tr></table>
             <noscript>no</noscript><svg><title>icon</title><text>no</text></svg><iframe src=x>no</iframe>
             1 < 2 &unknown; &#x1F600;&#0;</body></HTML>",
        );
        assert_eq!(page.title.as_deref(), Some("João & Cia"));
        assert_eq!(page.text, "Título\nUm parágrafo\nem duas linhas\nA B\n1 < 2 &unknown; 😀");
    }

    #[test]
    fn broken_pages_do_not_panic() {
        for html in ["", "<", "<p", "</", "<a href=\"x", "<!--", "<script>alert(1)", "é<é", "&", "&#xZZ;", "<title>", "a&é;"] {
            extract(html);
            text(html);
        }
        assert_eq!(extract("<script>alert(1)").text, "");
        assert_eq!(extract("a <script src=x>b</SCRIPT >c").text, "a c");
    }

    #[test]
    fn fragments_become_one_line() {
        assert_eq!(text("um <strong>trecho</strong> de\n 1 < 2 &quot;busca&quot;"), "um trecho de 1 < 2 \"busca\"");
    }

    #[test]
    fn finds_the_declared_charset() {
        assert_eq!(declared_charset(b"<meta charset=\"ISO-8859-1\">").as_deref(), Some("iso-8859-1"));
        assert_eq!(
            declared_charset(b"<meta http-equiv=content-type content='text/html; charset=windows-1252'>").as_deref(),
            Some("windows-1252")
        );
        assert_eq!(declared_charset(b"<p>none</p>"), None);
    }
}

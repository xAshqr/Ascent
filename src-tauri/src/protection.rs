//! Phishing and malware protection: public domain blocklists, matched against each site you open.
//! Lists: malware-filter by curben (phishing-filter and urlhaus-filter, domain-based, updated
//! twice a day, built from PhishTank, OpenPhish, phishunt.io and abuse.ch URLhaus).

use std::collections::HashMap;

/// Each source has mirrors, tried in order.
pub const SOURCES: &[(&str, &[&str])] = &[
    (
        "phishing",
        &[
            "https://malware-filter.gitlab.io/malware-filter/phishing-filter-domains.txt",
            "https://curbengh.github.io/phishing-filter/phishing-filter-domains.txt",
            "https://malware-filter.pages.dev/phishing-filter-domains.txt",
        ],
    ),
    (
        "malware",
        &[
            "https://malware-filter.gitlab.io/malware-filter/urlhaus-filter-domains-online.txt",
            "https://curbengh.github.io/urlhaus-filter/urlhaus-filter-domains-online.txt",
            "https://malware-filter.pages.dev/urlhaus-filter-domains-online.txt",
        ],
    ),
];

/// Reads a domain list: one domain per line, "#" or "!" comments, hosts-file lines allowed.
pub fn parse_list(text: &str) -> impl Iterator<Item = String> + '_ {
    text.lines().filter_map(|line| {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') || line.starts_with('!') {
            return None;
        }
        // hosts format "0.0.0.0 example.com" -> last token
        let token = line.split_whitespace().last()?;
        let d = token.trim_end_matches('.').to_lowercase();
        if d.contains('.') && d != "localhost" {
            Some(d)
        } else {
            None
        }
    })
}

/// Builds the lookup table from (kind, list text) pairs.
pub fn build(lists: &[(&'static str, String)]) -> HashMap<String, &'static str> {
    let mut map = HashMap::new();
    for (kind, text) in lists {
        for d in parse_list(text) {
            map.entry(d).or_insert(*kind);
        }
    }
    map
}

/// Is this host, or any parent domain of it, on a list? Returns "phishing" or "malware".
pub fn lookup(map: &HashMap<String, &'static str>, host: &str) -> Option<&'static str> {
    let host = host.trim_end_matches('.').to_lowercase();
    let mut rest = host.as_str();
    loop {
        if let Some(kind) = map.get(rest) {
            return Some(kind);
        }
        match rest.split_once('.') {
            Some((_, parent)) if parent.contains('.') => rest = parent,
            _ => return None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_domains_and_hosts_lines() {
        let text = "# comment\n! also comment\nbad-login.example\n0.0.0.0 evil.test\n\nlocalhost\nnotadomain\n";
        let v: Vec<String> = parse_list(text).collect();
        assert_eq!(v, vec!["bad-login.example", "evil.test"]);
    }

    #[test]
    fn matches_subdomains_but_not_lookalikes() {
        let map = build(&[
            ("phishing", "paypa1-secure.com\n".into()),
            ("malware", "drop.evil.net\n".into()),
        ]);
        assert_eq!(lookup(&map, "paypa1-secure.com"), Some("phishing"));
        assert_eq!(lookup(&map, "login.paypa1-secure.com"), Some("phishing"));
        assert_eq!(lookup(&map, "x.drop.evil.net"), Some("malware"));
        assert_eq!(lookup(&map, "evil.net"), None);
        assert_eq!(lookup(&map, "classroom.google.com"), None);
        assert_eq!(lookup(&map, "notpaypa1-secure.com"), None);
    }
}

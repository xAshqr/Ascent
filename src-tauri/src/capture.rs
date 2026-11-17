//! Which pages count as study resources, so Ascent can collect them as you open them.
//! Pure functions, unit-tested below; the hooks that call them live in main.rs.

use tauri::Url;

/// A stable key for a resource, so the same file opened twice (or through a different
/// link) is only collected once. Google files are keyed by their file ID, PDFs by address.
pub fn study_key(url: &str) -> Option<String> {
    let u = Url::parse(url).ok()?;
    let host = u.host_str()?.trim_start_matches("www.");
    let segs: Vec<&str> = u.path_segments().map(|s| s.collect()).unwrap_or_default();
    let id_after_d = || {
        segs.iter()
            .position(|s| *s == "d")
            .and_then(|i| segs.get(i + 1))
            .filter(|id| id.len() >= 10)
            .map(|id| format!("g:{id}"))
    };
    match host {
        "docs.google.com" => {
            let kind = segs.first().copied().unwrap_or("");
            if matches!(kind, "document" | "spreadsheets" | "presentation" | "forms") {
                return id_after_d();
            }
            None
        }
        "drive.google.com" => {
            if segs.first() == Some(&"file") {
                return id_after_d();
            }
            if segs.first() == Some(&"open") {
                return u
                    .query_pairs()
                    .find(|(k, _)| k == "id")
                    .map(|(_, v)| format!("g:{v}"));
            }
            None
        }
        _ if u.path().to_ascii_lowercase().ends_with(".pdf") => {
            let mut bare = u.clone();
            bare.set_query(None);
            bare.set_fragment(None);
            Some(format!("u:{bare}"))
        }
        _ => None,
    }
}

/// Classroom and ManageBac pages: where resources usually come from. Their titles
/// ("Physics HL - Mr Smith") tell the Study lobby which subject a file belongs to.
pub fn is_school_page(url: &str) -> bool {
    let Ok(u) = Url::parse(url) else {
        return false;
    };
    let host = u.host_str().unwrap_or("");
    host == "classroom.google.com" || host.contains(".managebac.")
}

/// "Kinematics notes - Google Docs" -> "Kinematics notes"
pub fn clean_title(title: &str) -> String {
    let mut t = title.trim();
    for suffix in [
        " - Google Docs",
        " - Google Sheets",
        " - Google Slides",
        " - Google Forms",
        " - Google Drive",
    ] {
        if let Some(s) = t.strip_suffix(suffix) {
            t = s.trim();
        }
    }
    t.chars().take(160).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn google_files_are_keyed_by_id() {
        let id = "1AbCdEfGhIjKlMnOpQrStUvWxYz";
        let k = Some(format!("g:{id}"));
        assert_eq!(
            study_key(&format!(
                "https://docs.google.com/document/d/{id}/edit?usp=classroom_web"
            )),
            k
        );
        assert_eq!(
            study_key(&format!(
                "https://docs.google.com/document/u/1/d/{id}/edit#heading=h.1"
            )),
            k
        );
        assert_eq!(
            study_key(&format!("https://docs.google.com/presentation/d/{id}/edit")),
            k
        );
        assert_eq!(
            study_key(&format!("https://drive.google.com/file/d/{id}/view")),
            k
        );
        assert_eq!(
            study_key(&format!("https://drive.google.com/open?id={id}")),
            k
        );
    }

    #[test]
    fn pdfs_are_keyed_by_address_without_query() {
        assert_eq!(
            study_key("https://example.org/papers/Physics_paper_1_HL.PDF?x=1#p2"),
            Some("u:https://example.org/papers/Physics_paper_1_HL.PDF".into())
        );
    }

    #[test]
    fn ordinary_pages_are_not_resources() {
        assert_eq!(study_key("https://docs.google.com/document/u/0/"), None);
        assert_eq!(study_key("https://drive.google.com/drive/my-drive"), None);
        assert_eq!(study_key("https://www.youtube.com/watch?v=x"), None);
        assert_eq!(study_key("not a url"), None);
    }

    #[test]
    fn school_pages_and_titles() {
        assert!(is_school_page("https://classroom.google.com/c/NjQ1"));
        assert!(is_school_page(
            "https://ecolint.managebac.com/student/classes/1/files"
        ));
        assert!(!is_school_page("https://www.google.com/"));
        assert_eq!(
            clean_title("Kinematics notes - Google Docs"),
            "Kinematics notes"
        );
        assert_eq!(clean_title("  Paper 2.pdf "), "Paper 2.pdf");
    }
}

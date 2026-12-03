//! The Mark of the Web: on Windows, a file the app exports whose bytes came
//! from outside gets the alternate data stream `Zone.Identifier` saying it
//! came from the internet, as a browser marks what it downloads. Windows,
//! SmartScreen and Office (Protected View) then treat it with the care they
//! give a download. No URL goes in the mark: where a capture came from stays
//! in the investigation. Which files are marked is `save::from_outside`.
//!
//! Marking is best effort: a disk that has no streams (FAT, exFAT, some
//! network shares) cannot hold the mark, and the export still counts. Other
//! systems have no such stream, so nothing is written there.

use std::path::Path;

/// What the stream holds: zone 3 is the internet zone.
#[cfg(windows)]
const ZONE: &str = "[ZoneTransfer]\r\nZoneId=3\r\n";

/// Marks the file at `path` as from the internet. A failure is logged and
/// goes no further: the file is already written.
pub fn mark(path: &Path) {
    if let Err(e) = write(path) {
        eprintln!("could not mark an exported file as from the internet: {e}");
    }
}

/// Writes the stream on the file `path` names on disk. Windows drops dots
/// and spaces at the end of a name, so `a.` is the file `a`, but `a.:stream`
/// would make a new file `a.`: the real name comes from the disk, and a file
/// that is not there is not made.
#[cfg(windows)]
fn write(path: &Path) -> std::io::Result<()> {
    let mut stream = std::fs::canonicalize(path)?.into_os_string();
    stream.push(":Zone.Identifier");
    std::fs::write(stream, ZONE)
}

#[cfg(not(windows))]
fn write(_path: &Path) -> std::io::Result<()> {
    Ok(())
}

/// The mark on the file at `path`, if it has one.
#[cfg(all(test, windows))]
pub(crate) fn read(path: &Path) -> Option<String> {
    let mut stream = std::fs::canonicalize(path).ok()?.into_os_string();
    stream.push(":Zone.Identifier");
    std::fs::read_to_string(stream).ok()
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn marks_a_file_as_from_the_internet() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("pagina.txt");
        std::fs::write(&file, b"<html>").unwrap();
        assert_eq!(read(&file), None);
        mark(&file);
        assert_eq!(read(&file).as_deref(), Some("[ZoneTransfer]\r\nZoneId=3\r\n"));
        // The bytes stay as they were.
        assert_eq!(std::fs::read(&file).unwrap(), b"<html>");
        // Marking twice leaves one mark.
        mark(&file);
        assert_eq!(read(&file).as_deref(), Some(ZONE));
    }

    #[test]
    fn marks_the_file_the_name_stands_for() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("fatura"), b"x").unwrap();
        // Windows reads `fatura.` as `fatura`.
        mark(&dir.path().join("fatura."));
        assert_eq!(read(&dir.path().join("fatura")).as_deref(), Some(ZONE));
        let names: Vec<_> = std::fs::read_dir(dir.path()).unwrap().map(|e| e.unwrap().file_name()).collect();
        assert_eq!(names, ["fatura"]);
    }

    #[test]
    fn a_missing_file_is_not_made() {
        let dir = tempfile::tempdir().unwrap();
        mark(&dir.path().join("sumiu.txt"));
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
    }
}

//! File access for the page (src/web/adapters/tauri.ts).
//!
//! An error goes back as "CODE: message" with the code Node would use, because
//! the shared export engine decides on EEXIST and EPERM. Creating, linking and
//! copying never replace a file that is already there.
use std::fs::{self, File, OpenOptions};
use std::io::{self, ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use tauri::ipc::{InvokeBody, Request, Response};
use tauri::Manager;

type Res<T> = Result<T, String>;

const DAY: Duration = Duration::from_secs(24 * 60 * 60);
const REPORT_PREFIX: &str = "barcode-studio-report-";

fn text(e: io::Error) -> String {
    let code = match e.kind() {
        ErrorKind::AlreadyExists => "EEXIST",
        ErrorKind::NotFound => "ENOENT",
        ErrorKind::PermissionDenied => "EACCES",
        ErrorKind::StorageFull => "ENOSPC",
        ErrorKind::Unsupported => "ENOTSUP",
        ErrorKind::CrossesDevices => "EXDEV",
        _ => "EIO",
    };
    format!("{code}: {e}")
}

fn absolute(p: &str) -> Res<PathBuf> {
    let path = PathBuf::from(p);
    if path.is_absolute() { Ok(path) } else { Err(format!("EINVAL: not a complete path: {p}")) }
}

fn can_write(dir: &Path) -> bool {
    let probe = dir.join(format!(".rsl-write-test-{}", std::process::id()));
    match OpenOptions::new().write(true).create_new(true).open(&probe) {
        Ok(_) => fs::remove_file(&probe).is_ok(),
        Err(_) => false,
    }
}

fn older_than(p: &Path, age: Duration) -> bool {
    let modified = fs::metadata(p).and_then(|m| m.modified());
    modified.is_ok_and(|t| SystemTime::now().duration_since(t).is_ok_and(|d| d > age))
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Probe {
    path: String,
    is_dir: bool,
    is_file: bool,
    writable: bool,
}

/// The folder and its parents. Only the nearest existing folder is tested for writing.
#[tauri::command(async)]
pub fn fs_probe(path: String) -> Res<Vec<Probe>> {
    let mut tested = false;
    Ok(absolute(&path)?
        .ancestors()
        .map(|p| {
            let is_dir = p.is_dir();
            let writable = if is_dir && !tested { tested = true; can_write(p) } else { true };
            Probe { path: p.to_string_lossy().into_owned(), is_dir, is_file: p.is_file(), writable }
        })
        .collect())
}

#[tauri::command(async)]
pub fn fs_list(dirs: Vec<String>) -> Vec<Vec<String>> {
    dirs.iter()
        .map(|d| fs::read_dir(d).map(|it| it.flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect()).unwrap_or_default())
        .collect()
}

#[tauri::command(async)]
pub fn fs_mkdir(path: String) -> Res<()> {
    fs::create_dir_all(absolute(&path)?).map_err(text)
}

#[tauri::command(async)]
pub fn fs_read(path: String) -> Res<Response> {
    fs::read(absolute(&path)?).map(Response::new).map_err(text)
}

/// The bytes are the request body; the path is in the x-path header, percent-encoded.
fn body<'a>(req: &'a Request<'_>) -> Res<(PathBuf, &'a [u8])> {
    let header = req.headers().get("x-path").and_then(|v| v.to_str().ok()).ok_or("EINVAL: no path")?;
    let path = percent_encoding::percent_decode_str(header).decode_utf8().map_err(|_| "EINVAL: bad path")?;
    match req.body() {
        InvokeBody::Raw(data) => Ok((absolute(&path)?, data)),
        InvokeBody::Json(_) => Err("EINVAL: no data".into()),
    }
}

fn write_and_flush(mut f: File, data: &[u8]) -> io::Result<()> {
    f.write_all(data)?;
    f.sync_all()
}

#[tauri::command(async)]
pub fn fs_create(req: Request<'_>) -> Res<()> {
    let (path, data) = body(&req)?;
    create_new(&path, data).map_err(text)
}

fn create_new(path: &Path, data: &[u8]) -> io::Result<()> {
    let f = OpenOptions::new().write(true).create_new(true).open(path)?;
    write_and_flush(f, data)
}

/// Writes beside the target first, so a failed save leaves the old file whole.
#[tauri::command(async)]
pub fn fs_replace(req: Request<'_>) -> Res<()> {
    let (path, data) = body(&req)?;
    replace(&path, data).map_err(text)
}

fn replace(path: &Path, data: &[u8]) -> io::Result<()> {
    let mut name = path.file_name().ok_or(ErrorKind::InvalidInput)?.to_os_string();
    name.push(format!(".{}.tmp", std::process::id()));
    let tmp = path.with_file_name(name);
    let done = File::create(&tmp).and_then(|f| write_and_flush(f, data)).and_then(|()| fs::rename(&tmp, path));
    if done.is_err() { let _ = fs::remove_file(&tmp); }
    done
}

#[tauri::command(async)]
pub fn fs_link(from: String, to: String) -> Res<()> {
    let (from, to) = (absolute(&from)?, absolute(&to)?);
    fs::hard_link(&from, &to).map_err(|e| match e.kind() {
        ErrorKind::AlreadyExists | ErrorKind::NotFound => text(e),
        _ => format!("EPERM: {e}"), // USB sticks and some network drives have no links: the engine then copies
    })
}

#[tauri::command(async)]
pub fn fs_copy_new(from: String, to: String) -> Res<()> {
    let data = fs::read(absolute(&from)?).map_err(text)?;
    create_new(&absolute(&to)?, &data).map_err(text)
}

#[tauri::command(async)]
pub fn fs_rename(from: String, to: String) -> Res<()> {
    fs::rename(absolute(&from)?, absolute(&to)?).map_err(text)
}

#[tauri::command(async)]
pub fn fs_remove(path: String) -> Res<()> {
    fs::remove_file(absolute(&path)?).map_err(text)
}

#[tauri::command(async)]
pub fn fs_size(path: String) -> Res<u64> {
    fs::metadata(absolute(&path)?).map(|m| m.len()).map_err(text)
}

/// Removes temporary files an interrupted export left more than an hour ago.
#[tauri::command(async)]
pub fn fs_sweep(dirs: Vec<String>, suffix: String) {
    if suffix.len() < 5 { return; }
    for entry in dirs.iter().filter_map(|d| fs::read_dir(d).ok()).flatten().flatten() {
        let p = entry.path();
        if entry.file_name().to_string_lossy().ends_with(&suffix) && older_than(&p, Duration::from_secs(60 * 60)) {
            let _ = fs::remove_file(p);
        }
    }
}

/// Saves a report where the default browser can read it, and returns the path.
#[tauri::command(async)]
pub fn save_report(app: tauri::AppHandle, html: String) -> Res<String> {
    // Browsers installed as a snap cannot read the temporary folder on Linux.
    let dir = if cfg!(target_os = "linux") {
        app.path().document_dir().map_err(|e| e.to_string())?.join("Barcode Studio Reports")
    } else {
        std::env::temp_dir()
    };
    fs::create_dir_all(&dir).map_err(text)?;
    if !cfg!(target_os = "linux") {
        for entry in fs::read_dir(&dir).into_iter().flatten().flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with(REPORT_PREFIX) && name.ends_with(".html") && older_than(&entry.path(), DAY) {
                let _ = fs::remove_file(entry.path());
            }
        }
    }
    let stamp = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map_or(0, |d| d.as_millis());
    let file = dir.join(format!("{REPORT_PREFIX}{stamp}.html"));
    fs::write(&file, html).map_err(text)?;
    Ok(file.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("bs-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }
    fn s(p: &Path) -> String { p.to_string_lossy().into_owned() }

    #[test]
    fn existing_files_are_never_replaced() {
        let d = folder("new");
        let (a, b) = (d.join("a"), d.join("b"));
        create_new(&a, b"new").unwrap();
        fs::write(&b, "old").unwrap();
        assert!(text(create_new(&b, b"x").unwrap_err()).starts_with("EEXIST"));
        assert!(fs_link(s(&a), s(&b)).unwrap_err().starts_with("EEXIST"));
        assert!(fs_copy_new(s(&a), s(&b)).unwrap_err().starts_with("EEXIST"));
        assert_eq!(fs::read(&b).unwrap(), b"old");
    }

    #[test]
    fn a_failed_save_keeps_the_old_file() {
        let d = folder("replace");
        let f = d.join("project");
        replace(&f, b"one").unwrap();
        replace(&f, b"two").unwrap();
        assert_eq!(fs::read(&f).unwrap(), b"two");
        assert_eq!(fs::read_dir(&d).unwrap().count(), 1, "no temporary file stays");
        assert!(replace(&d.join("missing").join("x"), b"x").is_err());
    }

    #[test]
    fn the_sweep_leaves_fresh_and_other_files() {
        let d = folder("sweep");
        fs::write(d.join("x.bsxpart"), "").unwrap();
        fs::write(d.join("keep.svg"), "").unwrap();
        fs_sweep(vec![s(&d)], ".bsxpart".into());
        assert_eq!(fs::read_dir(&d).unwrap().count(), 2);
    }

    #[test]
    fn paths_must_be_complete() {
        assert!(fs_remove("notes.txt".into()).unwrap_err().starts_with("EINVAL"));
    }
}

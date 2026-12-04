use std::{
    fs::{self, File},
    io::{self, Write},
    path::{Path, PathBuf},
};
use uuid::Uuid;

pub(crate) const MAX_IMAGE_BYTES: usize = 15 * 1024 * 1024;
pub(crate) const INVALID_FORMAT: &str = "图片格式无效，仅支持 PNG、JPG、JPEG、WebP 和 GIF";
pub(crate) const TOO_LARGE: &str = "单张图片最多支持 15 MiB";
pub(crate) const INVALID_STAGE: &str = "暂存图片不可用，请重新添加";
pub(crate) const WRITE_ERROR: &str = "无法保存图片附件";

pub(crate) fn save_image_bytes(
    cache: &Path,
    bytes: &[u8],
    ext: &str,
) -> Result<String, &'static str> {
    let ext = image_extension(ext)?;
    validate_image(&ext, bytes)?;
    let directory = staged_directory(cache, true)?;
    let path = directory.join(format!("{}.{}", Uuid::new_v4(), ext));
    let result = path.to_str().ok_or(WRITE_ERROR)?.to_owned();
    write_image(&path, bytes)?;
    Ok(result)
}

pub(crate) fn image_extension(ext: &str) -> Result<String, &'static str> {
    if ext.len() > 4 {
        return Err(INVALID_FORMAT);
    }
    let ext = ext.to_ascii_lowercase();
    match ext.as_str() {
        "png" | "jpg" | "jpeg" | "webp" | "gif" => Ok(ext),
        _ => Err(INVALID_FORMAT),
    }
}

pub(crate) fn validate_image(ext: &str, bytes: &[u8]) -> Result<(), &'static str> {
    if bytes.len() > MAX_IMAGE_BYTES {
        return Err(TOO_LARGE);
    }
    let valid = match ext {
        "png" => bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
        "jpg" | "jpeg" => bytes.starts_with(&[0xff, 0xd8, 0xff]),
        "webp" => bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP"),
        "gif" => bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a"),
        _ => false,
    };
    valid.then_some(()).ok_or(INVALID_FORMAT)
}

pub(crate) fn staged_directory(cache: &Path, create: bool) -> Result<PathBuf, &'static str> {
    if create {
        fs::create_dir_all(cache).map_err(|_| WRITE_ERROR)?;
    }
    let root = fs::canonicalize(cache).map_err(|_| INVALID_STAGE)?;
    let directory = root.join("staged_images");
    if create {
        match fs::create_dir(&directory) {
            Ok(()) => {}
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
            Err(_) => return Err(WRITE_ERROR),
        }
    }
    let resolved = fs::canonicalize(&directory).map_err(|_| INVALID_STAGE)?;
    if resolved != directory || !resolved.is_dir() {
        return Err(INVALID_STAGE);
    }
    Ok(directory)
}

pub(crate) fn write_image(path: &Path, bytes: &[u8]) -> Result<(), &'static str> {
    let mut options = File::options();
    options.create_new(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(path).map_err(|_| WRITE_ERROR)?;
    if file.write_all(bytes).is_err() {
        drop(file);
        let _ = fs::remove_file(path);
        return Err(WRITE_ERROR);
    }
    Ok(())
}

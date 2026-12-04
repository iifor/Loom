use tauri::{
    ipc::{InvokeBody, Request},
    AppHandle, Manager,
};

mod staging;

#[tauri::command(async)]
pub(crate) fn stage_task_image(
    app: AppHandle,
    request: Request<'_>,
) -> Result<String, &'static str> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err(staging::INVALID_FORMAT);
    };
    let ext = request
        .headers()
        .get("x-image-extension")
        .and_then(|value| value.to_str().ok())
        .ok_or(staging::INVALID_FORMAT)?;
    let cache = app
        .path()
        .app_cache_dir()
        .map_err(|_| staging::WRITE_ERROR)?;
    staging::save_image_bytes(&cache, bytes, ext)
}

#[cfg(test)]
mod tests {
    use super::staging::*;
    use std::{fs, path::Path};

    #[test]
    fn stages_only_valid_images_under_absolute_local_paths() {
        let cache = tempfile::tempdir().unwrap();
        let bytes = b"GIF89a";
        assert_eq!(
            save_image_bytes(cache.path(), bytes, "png"),
            Err(INVALID_FORMAT)
        );
        assert_eq!(
            save_image_bytes(cache.path(), bytes, "../gif"),
            Err(INVALID_FORMAT)
        );
        assert_eq!(
            save_image_bytes(cache.path(), &vec![0; MAX_IMAGE_BYTES + 1], "gif"),
            Err(TOO_LARGE)
        );
        assert!(fs::read_dir(cache.path()).unwrap().next().is_none());
        let path = save_image_bytes(cache.path(), bytes, "gif").unwrap();
        let directory = cache.path().canonicalize().unwrap().join("staged_images");
        assert_eq!(Path::new(&path).parent(), Some(directory.as_path()));
        assert_eq!(fs::read(&path).unwrap(), bytes);
        assert_ne!(save_image_bytes(cache.path(), bytes, "gif").unwrap(), path);
    }
}

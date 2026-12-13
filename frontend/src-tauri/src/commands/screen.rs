use tauri::command;

#[cfg(not(target_os = "linux"))]
fn capture() -> Result<String, String> {
    use base64::{Engine as _, engine::general_purpose};
    use image::ImageEncoder;
    use std::io::Cursor;
    use xcap::Monitor;

    let monitors = Monitor::all().map_err(|e| e.to_string())?;
    let monitor = monitors.into_iter().next().ok_or("No monitor found")?;
    let image = monitor.capture_image().map_err(|e| e.to_string())?;

    let mut buffer = Cursor::new(Vec::new());
    image.write_to(&mut buffer, image::ImageFormat::Png).map_err(|e| e.to_string())?;
    let b64 = general_purpose::STANDARD.encode(buffer.into_inner());
    Ok(format!("data:image/png;base64,{}", b64))
}

#[command]
pub async fn screen_capture() -> Result<String, String> {
    #[cfg(target_os = "linux")]
    {
        Err("Screen capture is not available in the Linux desktop build".to_string())
    }
    #[cfg(not(target_os = "linux"))]
    {
        capture()
    }
}

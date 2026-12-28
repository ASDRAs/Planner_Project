use std::{
    io::{BufRead, BufReader, Read, Write},
    net::{Ipv4Addr, TcpListener, TcpStream},
    sync::Mutex,
    thread,
    time::{Duration, Instant},
};

use tauri::{Url, WebviewWindow};

const LINK_TIMEOUT: Duration = Duration::from_secs(300);
const SOCKET_TIMEOUT: Duration = Duration::from_secs(1);
const LOOPBACK_PATH: &str = "/gmail/complete";
static ACTIVE_LINK: Mutex<()> = Mutex::new(());

#[derive(serde::Serialize)]
pub(crate) struct GmailLinkResult {
    status: String,
    ticket: Option<String>,
}

fn parse_callback(line: &str, expected_challenge: &str) -> Option<GmailLinkResult> {
    let mut fields = line.split_ascii_whitespace();
    if fields.next()? != "GET" {
        return None;
    }
    let path = fields.next()?;
    if !path.starts_with("/gmail/complete?") {
        return None;
    }
    let url = Url::parse(&format!("http://127.0.0.1{path}")).ok()?;
    if url.path() != LOOPBACK_PATH {
        return None;
    }
    let mut query = url.query_pairs();
    let challenge = query.find(|(name, _)| name == "challenge")?.1;
    if challenge != expected_challenge {
        return None;
    }
    let status = url.query_pairs().find(|(name, _)| name == "status")?.1;
    let ticket = match status.as_ref() {
        "linked" => {
            let value = url.query_pairs().find(|(name, _)| name == "ticket")?.1;
            if value.is_empty()
                || value.len() > 4096
                || !value
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
            {
                return None;
            }
            Some(value.into_owned())
        }
        "denied" | "invalid" | "error" => None,
        _ => return None,
    };
    Some(GmailLinkResult {
        status: status.into_owned(),
        ticket,
    })
}

fn handle_callback(stream: &mut TcpStream, challenge: &str) -> Option<GmailLinkResult> {
    stream.set_nonblocking(false).ok()?;
    stream.set_read_timeout(Some(SOCKET_TIMEOUT)).ok()?;
    stream.set_write_timeout(Some(SOCKET_TIMEOUT)).ok()?;
    let result = {
        let mut request = BufReader::new(&mut *stream).take(16_384);
        let mut line = String::new();
        request.read_line(&mut line).ok()?;
        let result = parse_callback(&line, challenge);
        loop {
            line.clear();
            if request.read_line(&mut line).ok()? == 0 || line == "\r\n" {
                break;
            }
        }
        result
    };
    let (status, message) = match result.as_ref().map(|result| result.status.as_str()) {
        Some("linked") => (
            "200 OK",
            "플로팅 앱에서 Gmail 연결을 마무리합니다. 이 창을 닫아도 됩니다.",
        ),
        Some("denied") => (
            "200 OK",
            "Gmail 연결을 취소했습니다. 이 창을 닫아도 됩니다.",
        ),
        Some(_) => (
            "200 OK",
            "Gmail을 연결하지 못했습니다. 플로팅 앱에서 다시 시도해 주세요.",
        ),
        None => ("404 Not Found", "Gmail 연결 요청을 찾을 수 없습니다."),
    };
    let html = format!("<!doctype html><html lang=\"ko\"><meta charset=\"utf-8\"><title>플래너 Gmail 연결</title><p>{message}</p></html>");
    let _ = write!(stream, "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{html}", html.len());
    result
}

fn open_browser_window(url: &Url) -> std::io::Result<()> {
    #[cfg(target_os = "windows")]
    if let Some(browser) = default_browser_for_new_window() {
        if std::process::Command::new(browser)
            .arg("--new-window")
            .arg(url.as_str())
            .spawn()
            .is_ok()
        {
            return Ok(());
        }
    }
    open::that_detached(url.as_str())
}

#[cfg(target_os = "windows")]
fn default_browser_for_new_window() -> Option<std::path::PathBuf> {
    use std::{ffi::OsString, os::windows::ffi::OsStringExt, path::PathBuf};
    use windows::{
        core::{w, PCWSTR, PWSTR},
        Win32::UI::Shell::{AssocQueryStringW, ASSOCF_IS_PROTOCOL, ASSOCSTR_EXECUTABLE},
    };

    let mut buffer = vec![0u16; 32_768];
    let mut length = buffer.len() as u32;
    unsafe {
        AssocQueryStringW(
            ASSOCF_IS_PROTOCOL,
            ASSOCSTR_EXECUTABLE,
            w!("https"),
            PCWSTR::null(),
            Some(PWSTR(buffer.as_mut_ptr())),
            &mut length,
        )
        .ok()
        .ok()?;
    }
    let executable = buffer.get(..length as usize)?.strip_suffix(&[0])?;
    let path = PathBuf::from(OsString::from_wide(executable));
    let filename = path.file_name()?.to_str()?.to_ascii_lowercase();
    (path.is_absolute()
        && matches!(
            filename.as_str(),
            "msedge.exe" | "chrome.exe" | "firefox.exe" | "brave.exe"
        ))
    .then_some(path)
}

fn open_browser_and_wait(origin: Url, challenge: String) -> Result<GmailLinkResult, String> {
    let _guard = ACTIVE_LINK
        .try_lock()
        .map_err(|_| "Gmail linking is already in progress".to_string())?;
    let listener =
        TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).map_err(|error| error.to_string())?;
    listener
        .set_nonblocking(true)
        .map_err(|error| error.to_string())?;
    let port = listener
        .local_addr()
        .map_err(|error| error.to_string())?
        .port();
    let mut connect = origin
        .join("/api/gmail/connect")
        .map_err(|error| error.to_string())?;
    connect
        .query_pairs_mut()
        .append_pair("desktopPort", &port.to_string())
        .append_pair("desktopChallenge", &challenge);
    open_browser_window(&connect).map_err(|error| error.to_string())?;

    let deadline = Instant::now() + LINK_TIMEOUT;
    while Instant::now() < deadline {
        match listener.accept() {
            Ok((mut stream, _)) => {
                if let Some(result) = handle_callback(&mut stream, &challenge) {
                    return Ok(result);
                }
            }
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                thread::sleep(Duration::from_millis(100));
            }
            Err(error) => return Err(error.to_string()),
        }
    }
    Err("Gmail browser link timed out".to_string())
}

#[tauri::command]
pub(crate) async fn link_gmail_in_browser(
    window: WebviewWindow,
    challenge: String,
) -> Result<GmailLinkResult, String> {
    let origin = Url::parse(super::remote_app_url()).map_err(|error| error.to_string())?;
    let current = window.url().map_err(|error| error.to_string())?;
    if window.label() != "main"
        || current.origin() != origin.origin()
        || !matches!(origin.scheme(), "http" | "https")
    {
        return Err("Gmail must be linked from the Planner window".to_string());
    }
    if challenge.len() != 64
        || !challenge
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
    {
        return Err("Invalid Gmail link challenge".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || open_browser_and_wait(origin, challenge))
        .await
        .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::parse_callback;

    #[test]
    fn only_accepts_the_expected_loopback_callback() {
        let request =
            "GET /gmail/complete?challenge=test&status=linked&ticket=opaque-ticket HTTP/1.1";
        let result = parse_callback(request, "test").unwrap();
        assert_eq!(result.ticket.as_deref(), Some("opaque-ticket"));
        assert!(parse_callback(request, "another-flow").is_none());
        assert!(
            parse_callback("GET /other?challenge=test&status=denied HTTP/1.1", "test").is_none()
        );
    }
}

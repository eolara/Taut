use base64::Engine;
use percent_encoding::percent_decode_str;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::net::IpAddr;
use std::path::{Component, Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::State;
use time::OffsetDateTime;
use url::Url;

use crate::state::AppState;

const KEYRING_SERVICE: &str = "io.github.eolara.taut";
const MAX_UPLOAD_IMAGE_BYTES: usize = 20 * 1024 * 1024;
const ALLOWED_SECRET_KEYS: &[&str] = &["s3_secret_key", "github_token"];

/// Minimal valid 1×1 transparent PNG (67 bytes) for connectivity verification.
const TEST_PNG_1X1: &[u8] = &[
    0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1F, 0x15, 0xC4,
    0x89, 0x00, 0x00, 0x00, 0x0A, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9C, 0x63, 0x00, 0x01, 0x00, 0x00,
    0x05, 0x00, 0x01, 0x0D, 0x0A, 0x2D, 0xB4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4E, 0x44, 0xAE,
    0x42, 0x60, 0x82,
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ImageHostProvider {
    None,
    Picgo,
    S3,
    Github,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageUploadConfig {
    pub provider: ImageHostProvider,
    // PicGo / custom local HTTP server
    pub picgo_endpoint: Option<String>,
    // S3-compatible (Cloudflare R2, AWS S3, Aliyun OSS, MinIO)
    pub s3_endpoint: Option<String>,
    pub s3_region: Option<String>,
    pub s3_bucket: Option<String>,
    pub s3_access_key_id: Option<String>,
    pub s3_public_base_url: Option<String>,
    pub s3_path_template: Option<String>,
    // GitHub repository image host
    pub github_owner: Option<String>,
    pub github_repo: Option<String>,
    pub github_branch: Option<String>,
    pub github_path_template: Option<String>,
    pub github_custom_domain: Option<String>,
}

fn validate_secret_key_name(key: &str) -> Result<&'static str, String> {
    ALLOWED_SECRET_KEYS
        .iter()
        .copied()
        .find(|allowed| *allowed == key)
        .ok_or_else(|| format!("Unsupported credential slot: {key}"))
}

fn read_keyring_secret(slot: &'static str) -> Result<Option<String>, String> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, slot)
        .map_err(|e| format!("Failed to initialize OS credential store: {e}"))?;
    match entry.get_password() {
        Ok(secret) => {
            let trimmed = secret.trim().to_string();
            if trimmed.is_empty() {
                Ok(None)
            } else {
                Ok(Some(trimmed))
            }
        }
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(err) => Err(format!("Failed to read secret from OS keychain: {err}")),
    }
}

fn write_keyring_secret(slot: &'static str, value: &str) -> Result<(), String> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, slot)
        .map_err(|e| format!("Failed to initialize OS credential store: {e}"))?;
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(err) => Err(format!("Failed to delete secret from OS keychain: {err}")),
        };
    }
    entry
        .set_password(trimmed)
        .map_err(|e| format!("Failed to store secret in OS keychain: {e}"))
}

pub fn normalize_upload_ext(raw_ext: &str) -> Result<(&'static str, &'static str), String> {
    match raw_ext
        .trim()
        .trim_start_matches('.')
        .to_ascii_lowercase()
        .as_str()
    {
        "png" => Ok(("png", "image/png")),
        "jpg" | "jpeg" => Ok(("jpg", "image/jpeg")),
        "gif" => Ok(("gif", "image/gif")),
        "webp" => Ok(("webp", "image/webp")),
        "avif" => Ok(("avif", "image/avif")),
        "bmp" => Ok(("bmp", "image/bmp")),
        "svg" => Ok(("svg", "image/svg+xml")),
        other => Err(format!("Unsupported image format for upload: .{other}")),
    }
}

fn is_blocked_ipv4(v4: std::net::Ipv4Addr) -> bool {
    // Cloud metadata link-local range 169.254.0.0/16 & 0.0.0.0/8
    let octets = v4.octets();
    (octets[0] == 169 && octets[1] == 254) || octets[0] == 0
}

fn is_blocked_metadata_host(host: &str) -> bool {
    let lower = host.trim_matches(['[', ']']).to_ascii_lowercase();
    if lower == "metadata.google.internal" || lower == "metadata" {
        return true;
    }
    if let Ok(ip) = lower.parse::<IpAddr>() {
        return match ip {
            IpAddr::V4(v4) => is_blocked_ipv4(v4),
            IpAddr::V6(v6) => {
                if let Some(mapped) = v6.to_ipv4_mapped() {
                    return is_blocked_ipv4(mapped);
                }
                let segs = v6.segments();
                // Link-local fe80::/10 or unspecified ::
                (segs[0] & 0xffc0) == 0xfe80 || v6.is_unspecified()
            }
        };
    }
    false
}

fn is_loopback_host(host: &str) -> bool {
    let lower = host.trim_matches(['[', ']']).to_ascii_lowercase();
    if lower == "localhost" {
        return true;
    }
    if let Ok(ip) = lower.parse::<IpAddr>() {
        return match ip {
            IpAddr::V4(v4) => v4.is_loopback(),
            IpAddr::V6(v6) => v6
                .to_ipv4_mapped()
                .map_or_else(|| v6.is_loopback(), |mapped| mapped.is_loopback()),
        };
    }
    false
}

pub fn validate_endpoint_url(raw: &str, allow_local_http: bool) -> Result<Url, String> {
    let parsed = Url::parse(raw.trim()).map_err(|e| format!("Invalid upload endpoint URL: {e}"))?;
    let host = parsed
        .host_str()
        .ok_or_else(|| "Upload endpoint URL must contain a valid host".to_string())?;

    if is_blocked_metadata_host(host) {
        return Err("Access to cloud metadata / link-local hosts is blocked".to_string());
    }

    match parsed.scheme() {
        "https" => Ok(parsed),
        "http" if allow_local_http && is_loopback_host(host) => Ok(parsed),
        "http" if allow_local_http => Err(
            "Only HTTPS endpoints or local loopback (127.0.0.1 / localhost) HTTP endpoints are permitted"
                .to_string(),
        ),
        _ => Err("Upload endpoint must use HTTPS".to_string()),
    }
}

pub fn validate_returned_image_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    let parsed = Url::parse(trimmed)
        .map_err(|_| format!("Image host returned an invalid URL: {trimmed}"))?;
    match parsed.scheme() {
        "https" | "http" => Ok(trimmed.to_string()),
        scheme => Err(format!(
            "Image host returned disallowed URL scheme: {scheme}"
        )),
    }
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}

/// Pure RFC 2104 HMAC-SHA256 using `sha2::Sha256` (zero extra crypto crates).
pub fn hmac_sha256(key: &[u8], data: &[u8]) -> [u8; 32] {
    const BLOCK_SIZE: usize = 64;
    let mut key_block = [0u8; BLOCK_SIZE];
    if key.len() > BLOCK_SIZE {
        let mut h = Sha256::new();
        h.update(key);
        let digest = h.finalize();
        key_block[..32].copy_from_slice(&digest);
    } else {
        key_block[..key.len()].copy_from_slice(key);
    }

    let mut o_key_pad = [0x5cu8; BLOCK_SIZE];
    let mut i_key_pad = [0x36u8; BLOCK_SIZE];
    for i in 0..BLOCK_SIZE {
        o_key_pad[i] ^= key_block[i];
        i_key_pad[i] ^= key_block[i];
    }

    let mut inner = Sha256::new();
    inner.update(i_key_pad);
    inner.update(data);
    let inner_hash = inner.finalize();

    let mut outer = Sha256::new();
    outer.update(o_key_pad);
    outer.update(inner_hash);
    let out = outer.finalize();
    let mut result = [0u8; 32];
    result.copy_from_slice(&out);
    result
}

pub fn render_object_path(
    template: Option<&str>,
    bytes: &[u8],
    ext: &str,
    now: OffsetDateTime,
) -> String {
    let raw_tpl = template
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("taut/{year}/{month}/{hash}.{ext}");
    let full_hash = sha256_hex(bytes);
    let short_hash = &full_hash[..16];
    let year = format!("{:04}", now.year());
    let month = format!("{:02}", u8::from(now.month()));
    let day = format!("{:02}", now.day());

    let expanded = raw_tpl
        .replace("{year}", &year)
        .replace("{month}", &month)
        .replace("{day}", &day)
        .replace("{hash}", short_hash)
        .replace("{ext}", ext);

    let safe_segments: Vec<String> = expanded
        .replace('\\', "/")
        .split('/')
        .filter(|seg| !seg.is_empty() && *seg != "." && *seg != "..")
        .map(|seg| {
            seg.chars()
                .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
                .collect::<String>()
        })
        .filter(|seg| !seg.is_empty() && seg != "." && seg != "..")
        .collect();

    if safe_segments.is_empty() {
        format!("taut/{year}/{month}/{short_hash}.{ext}")
    } else {
        safe_segments.join("/")
    }
}

pub fn parse_picgo_response(body: &serde_json::Value) -> Result<String, String> {
    if let Some(success) = body.get("success").and_then(|v| v.as_bool()) {
        if !success {
            let msg = body
                .get("message")
                .and_then(|v| v.as_str())
                .unwrap_or("PicGo server reported upload failure");
            return Err(msg.to_string());
        }
    }

    if let Some(first_url) = body
        .get("result")
        .and_then(|v| v.as_array())
        .and_then(|arr| arr.first())
        .and_then(|v| v.as_str())
    {
        return validate_returned_image_url(first_url);
    }

    if let Some(url) = body.get("url").and_then(|v| v.as_str()) {
        return validate_returned_image_url(url);
    }

    if let Some(url) = body
        .get("data")
        .and_then(|d| d.get("url"))
        .and_then(|v| v.as_str())
    {
        return validate_returned_image_url(url);
    }

    Err("Unexpected image host response: missing uploaded image URL".to_string())
}

fn aws_uri_encode(input: &str, encode_slash: bool) -> String {
    let mut out = String::with_capacity(input.len());
    for byte in input.as_bytes() {
        let ch = *byte as char;
        let is_unreserved = ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_' | '.' | '~');
        if is_unreserved || (!encode_slash && ch == '/') {
            out.push(ch);
        } else {
            out.push_str(&format!("%{:02X}", byte));
        }
    }
    out
}

pub struct SigV4Headers {
    pub amz_date: String,
    pub payload_sha256: String,
    pub authorization: String,
}

pub struct SigV4SignParams<'a> {
    pub host: &'a str,
    pub canonical_uri: &'a str,
    pub region: &'a str,
    pub access_key_id: &'a str,
    pub secret_access_key: &'a str,
    pub payload_bytes: &'a [u8],
    pub content_type: &'a str,
    pub now_utc: OffsetDateTime,
}

/// Computes AWS Signature Version 4 headers for a single S3 PUT Object request.
pub fn compute_s3_sigv4_put_headers(params: &SigV4SignParams<'_>) -> SigV4Headers {
    let date_stamp = format!(
        "{:04}{:02}{:02}",
        params.now_utc.year(),
        u8::from(params.now_utc.month()),
        params.now_utc.day()
    );
    let amz_date = format!(
        "{date_stamp}T{:02}{:02}{:02}Z",
        params.now_utc.hour(),
        params.now_utc.minute(),
        params.now_utc.second()
    );
    let payload_sha256 = sha256_hex(params.payload_bytes);
    let encoded_uri = aws_uri_encode(params.canonical_uri, false);

    let canonical_headers = format!(
        "content-type:{}\nhost:{}\nx-amz-content-sha256:{payload_sha256}\nx-amz-date:{amz_date}\n",
        params.content_type, params.host
    );
    let signed_headers = "content-type;host;x-amz-content-sha256;x-amz-date";

    let canonical_request =
        format!("PUT\n{encoded_uri}\n\n{canonical_headers}\n{signed_headers}\n{payload_sha256}");
    let canonical_request_hash = sha256_hex(canonical_request.as_bytes());

    let credential_scope = format!("{date_stamp}/{}/s3/aws4_request", params.region);
    let string_to_sign =
        format!("AWS4-HMAC-SHA256\n{amz_date}\n{credential_scope}\n{canonical_request_hash}");

    let k_date = hmac_sha256(
        format!("AWS4{}", params.secret_access_key).as_bytes(),
        date_stamp.as_bytes(),
    );
    let k_region = hmac_sha256(&k_date, params.region.as_bytes());
    let k_service = hmac_sha256(&k_region, b"s3");
    let k_signing = hmac_sha256(&k_service, b"aws4_request");
    let signature = hex::encode(hmac_sha256(&k_signing, string_to_sign.as_bytes()));

    let authorization = format!(
        "AWS4-HMAC-SHA256 Credential={}/{credential_scope}, SignedHeaders={signed_headers}, Signature={signature}",
        params.access_key_id
    );

    SigV4Headers {
        amz_date,
        payload_sha256,
        authorization,
    }
}

fn build_http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(25))
        // Disable automatic HTTP redirects so malicious/misconfigured endpoints cannot bounce
        // requests (or Authorization/SigV4 headers) onto loopback or cloud metadata hosts.
        .redirect(reqwest::redirect::Policy::none())
        .user_agent("Taut-Desktop")
        .build()
        .map_err(|e| format!("Failed to build HTTP client: {e}"))
}

async fn upload_via_picgo(
    bytes: Vec<u8>,
    ext: &'static str,
    config: &ImageUploadConfig,
) -> Result<String, String> {
    let endpoint_raw = config
        .picgo_endpoint
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("http://127.0.0.1:36677/upload");
    let endpoint = validate_endpoint_url(endpoint_raw, true)?;

    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let tmp_path =
        std::env::temp_dir().join(format!("taut-upload-{}-{nanos}.{ext}", std::process::id()));
    let tmp_write = tmp_path.clone();
    tokio::task::spawn_blocking(move || fs::write(&tmp_write, &bytes))
        .await
        .map_err(|e| format!("Temp file task failed: {e}"))?
        .map_err(|e| format!("Failed to stage temp image for PicGo: {e}"))?;

    let client = build_http_client()?;
    let payload = serde_json::json!({
        "list": [tmp_path.to_string_lossy().to_string()]
    });

    let response = client.post(endpoint).json(&payload).send().await;
    let _ = fs::remove_file(&tmp_path);

    let res = response
        .map_err(|e| format!("Could not reach PicGo server (is PicGo / PicList running?): {e}"))?;
    let status = res.status();
    let json: serde_json::Value = res
        .json()
        .await
        .map_err(|e| format!("Invalid JSON response from PicGo server ({status}): {e}"))?;
    if !status.is_success() {
        let msg = json
            .get("message")
            .and_then(|v| v.as_str())
            .unwrap_or("Upload failed");
        return Err(format!("PicGo server error ({status}): {msg}"));
    }
    parse_picgo_response(&json)
}

async fn upload_via_s3(
    bytes: Vec<u8>,
    ext: &'static str,
    mime: &'static str,
    config: &ImageUploadConfig,
) -> Result<String, String> {
    let endpoint_raw = config
        .s3_endpoint
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "S3 endpoint URL is required".to_string())?;
    let endpoint = validate_endpoint_url(endpoint_raw, false)?;

    let bucket = config
        .s3_bucket
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "S3 bucket name is required".to_string())?;
    if !bucket
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    {
        return Err("Invalid S3 bucket name".to_string());
    }

    let region = config
        .s3_region
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("auto");
    let access_key_id = config
        .s3_access_key_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "S3 Access Key ID is required".to_string())?;

    let secret_access_key = tokio::task::spawn_blocking(|| read_keyring_secret("s3_secret_key"))
        .await
        .map_err(|e| format!("Keyring task failed: {e}"))??
        .ok_or_else(|| {
            "S3 Secret Access Key is not configured in OS keychain (Preferences → Images)"
                .to_string()
        })?;

    let now = OffsetDateTime::now_utc();
    let object_key = render_object_path(config.s3_path_template.as_deref(), &bytes, ext, now);
    let base_endpoint = endpoint.as_str().trim_end_matches('/');
    let request_url_str = format!("{base_endpoint}/{bucket}/{object_key}");
    let request_url =
        Url::parse(&request_url_str).map_err(|e| format!("Invalid S3 request URL: {e}"))?;

    let host_header = match request_url.port() {
        Some(port) => format!("{}:{port}", request_url.host_str().unwrap_or("")),
        None => request_url.host_str().unwrap_or("").to_string(),
    };

    let sig = compute_s3_sigv4_put_headers(&SigV4SignParams {
        host: &host_header,
        canonical_uri: request_url.path(),
        region,
        access_key_id,
        secret_access_key: &secret_access_key,
        payload_bytes: &bytes,
        content_type: mime,
        now_utc: now,
    });

    let client = build_http_client()?;
    let res = client
        .put(request_url)
        .header("content-type", mime)
        .header("x-amz-content-sha256", &sig.payload_sha256)
        .header("x-amz-date", &sig.amz_date)
        .header("authorization", &sig.authorization)
        .body(bytes)
        .send()
        .await
        .map_err(|e| format!("S3 upload request failed: {e}"))?;

    if !res.status().is_success() {
        let status = res.status();
        let body = res.text().await.unwrap_or_default();
        let snippet: String = body.chars().take(180).collect();
        return Err(format!("S3 upload rejected ({status}): {snippet}"));
    }

    let public_url = match config
        .s3_public_base_url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(custom_base) => {
            let validated_base = validate_endpoint_url(custom_base, false)?;
            format!(
                "{}/{}",
                validated_base.as_str().trim_end_matches('/'),
                object_key
            )
        }
        None => request_url_str,
    };

    validate_returned_image_url(&public_url)
}

fn validate_github_owner_or_repo(value: &str, label: &str) -> Result<String, String> {
    let trimmed = value.trim();
    if trimmed.is_empty()
        || trimmed == "."
        || trimmed == ".."
        || trimmed.contains("..")
        || !trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    {
        return Err(format!("Invalid GitHub {label}"));
    }
    Ok(trimmed.to_string())
}

fn validate_github_branch(value: &str) -> Result<String, String> {
    let trimmed = value.trim();
    if trimmed.is_empty()
        || trimmed.starts_with('/')
        || trimmed.ends_with('/')
        || trimmed.contains("//")
        || trimmed.contains("..")
        || !trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '/'))
    {
        return Err("Invalid GitHub branch".to_string());
    }
    Ok(trimmed.to_string())
}

fn is_github_sha_conflict_422(response_body: &str) -> bool {
    let message = serde_json::from_str::<serde_json::Value>(response_body)
        .ok()
        .and_then(|v| {
            v.get("message")
                .and_then(|m| m.as_str())
                .map(str::to_string)
        })
        .unwrap_or_else(|| response_body.to_string());
    let lower = message.to_ascii_lowercase();
    lower.contains("\"sha\"")
        || lower.contains("sha wasn't supplied")
        || lower.contains("sha wasn’t supplied")
}

fn resolve_github_public_url(
    custom_domain: Option<&str>,
    owner: &str,
    repo: &str,
    branch: &str,
    repo_path: &str,
) -> Result<String, String> {
    let raw_url = match custom_domain.map(str::trim).filter(|s| !s.is_empty()) {
        Some(template) => {
            let expanded = if template.contains("{path}") {
                template
                    .replace("{owner}", owner)
                    .replace("{repo}", repo)
                    .replace("{branch}", branch)
                    .replace("{path}", repo_path)
            } else {
                format!("{}/{}", template.trim_end_matches('/'), repo_path)
            };
            // Enforce HTTPS and block cloud metadata / link-local hosts on custom CDN domains.
            validate_endpoint_url(&expanded, false)?.to_string()
        }
        None => format!("https://raw.githubusercontent.com/{owner}/{repo}/{branch}/{repo_path}"),
    };

    validate_returned_image_url(&raw_url)
}

async fn upload_via_github(
    bytes: Vec<u8>,
    ext: &'static str,
    config: &ImageUploadConfig,
) -> Result<String, String> {
    let owner =
        validate_github_owner_or_repo(config.github_owner.as_deref().unwrap_or(""), "owner")?;
    let repo =
        validate_github_owner_or_repo(config.github_repo.as_deref().unwrap_or(""), "repository")?;
    let branch = validate_github_branch(
        config
            .github_branch
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or("main"),
    )?;

    let token = tokio::task::spawn_blocking(|| read_keyring_secret("github_token"))
        .await
        .map_err(|e| format!("Keyring task failed: {e}"))??
        .ok_or_else(|| {
            "GitHub Personal Access Token is not configured in OS keychain (Preferences → Images)"
                .to_string()
        })?;

    let now = OffsetDateTime::now_utc();
    let repo_path = render_object_path(config.github_path_template.as_deref(), &bytes, ext, now);
    let api_url = format!("https://api.github.com/repos/{owner}/{repo}/contents/{repo_path}");
    let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);

    let client = build_http_client()?;
    let res = client
        .put(&api_url)
        .header("authorization", format!("Bearer {token}"))
        .header("accept", "application/vnd.github+json")
        .header("x-github-api-version", "2022-11-28")
        .json(&serde_json::json!({
            "message": format!("docs(assets): upload {repo_path} via Taut"),
            "content": b64,
            "branch": branch,
        }))
        .send()
        .await
        .map_err(|e| format!("GitHub API request failed: {e}"))?;

    let status = res.status();
    if !status.is_success() {
        let body = res.text().await.unwrap_or_default();
        let mut verified_existing = false;
        // Only treat 422 as an idempotent duplicate if GitHub specifically reported a missing `sha`
        // AND a follow-up GET confirms the file actually exists on the target branch.
        if status.as_u16() == 422 && is_github_sha_conflict_422(&body) {
            if let Ok(mut check_url) = Url::parse(&api_url) {
                check_url.query_pairs_mut().append_pair("ref", &branch);
                let check = client
                    .get(check_url)
                    .header("authorization", format!("Bearer {token}"))
                    .header("accept", "application/vnd.github+json")
                    .header("x-github-api-version", "2022-11-28")
                    .send()
                    .await;
                if let Ok(check_res) = check {
                    verified_existing = check_res.status().is_success();
                }
            }
        }
        if !verified_existing {
            let snippet: String = body.chars().take(180).collect();
            return Err(format!("GitHub upload rejected ({status}): {snippet}"));
        }
    }

    resolve_github_public_url(
        config.github_custom_domain.as_deref(),
        &owner,
        &repo,
        &branch,
        &repo_path,
    )
}

fn resolve_authorized_local_image(
    state: &AppState,
    doc_path: &Path,
    relative_src: &str,
) -> Result<PathBuf, String> {
    if !state.is_path_authorized(doc_path) {
        return Err("Access denied: document path is outside authorized scope".to_string());
    }
    let parent = doc_path
        .parent()
        .ok_or_else(|| "Document has no parent directory".to_string())?;

    let without_suffix = relative_src
        .trim()
        .split(['?', '#'])
        .next()
        .unwrap_or("")
        .trim();
    if without_suffix.is_empty() {
        return Err("Invalid local image path".to_string());
    }
    let decoded = percent_decode_str(without_suffix)
        .decode_utf8()
        .map(|c| c.into_owned())
        .unwrap_or_else(|_| without_suffix.to_string());
    let normalized = decoded.replace('\\', "/");

    let mut clean = PathBuf::new();
    for comp in Path::new(&normalized).components() {
        match comp {
            Component::Normal(p) => clean.push(p),
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err("Access denied: parent traversal in image path is blocked".to_string());
            }
        }
    }
    if clean.as_os_str().is_empty() {
        return Err("Invalid empty local image path".to_string());
    }

    let canonical_base = parent
        .canonicalize()
        .map_err(|e| format!("Failed to resolve document directory: {e}"))?;
    let canonical_target = canonical_base
        .join(clean)
        .canonicalize()
        .map_err(|e| format!("Local image not found: {e}"))?;
    if !canonical_target.starts_with(&canonical_base) || !canonical_target.is_file() {
        return Err("Access denied: image path escapes document directory".to_string());
    }
    Ok(canonical_target)
}

async fn dispatch_upload(
    bytes: Vec<u8>,
    raw_ext: &str,
    config: &ImageUploadConfig,
) -> Result<String, String> {
    if bytes.is_empty() {
        return Err("Image payload cannot be empty".to_string());
    }
    if bytes.len() > MAX_UPLOAD_IMAGE_BYTES {
        return Err("Image exceeds the 20 MB upload safety limit".to_string());
    }
    let (ext, mime) = normalize_upload_ext(raw_ext)?;
    match config.provider {
        ImageHostProvider::None => {
            Err("No image hosting provider is configured (currently saving locally)".to_string())
        }
        ImageHostProvider::Picgo => upload_via_picgo(bytes, ext, config).await,
        ImageHostProvider::S3 => upload_via_s3(bytes, ext, mime, config).await,
        ImageHostProvider::Github => upload_via_github(bytes, ext, config).await,
    }
}

#[tauri::command]
pub async fn set_image_host_secret(key: String, value: String) -> Result<(), String> {
    let slot = validate_secret_key_name(&key)?;
    tokio::task::spawn_blocking(move || write_keyring_secret(slot, &value))
        .await
        .map_err(|e| format!("Keyring task failed: {e}"))?
}

#[tauri::command]
pub async fn has_image_host_secret(key: String) -> Result<bool, String> {
    let slot = validate_secret_key_name(&key)?;
    tokio::task::spawn_blocking(move || read_keyring_secret(slot).map(|v| v.is_some()))
        .await
        .map_err(|e| format!("Keyring task failed: {e}"))?
}

#[tauri::command]
pub async fn upload_image_bytes(
    bytes: Vec<u8>,
    ext: String,
    config: ImageUploadConfig,
) -> Result<String, String> {
    dispatch_upload(bytes, &ext, &config).await
}

#[tauri::command]
pub async fn upload_local_image_to_host(
    doc_path: String,
    relative_src: String,
    config: ImageUploadConfig,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let target_file = resolve_authorized_local_image(&state, Path::new(&doc_path), &relative_src)?;
    let ext = target_file
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_string();
    let meta = fs::metadata(&target_file)
        .map_err(|e| format!("Failed to read local image metadata: {e}"))?;
    if meta.len() as usize > MAX_UPLOAD_IMAGE_BYTES {
        return Err("Local image exceeds the 20 MB upload safety limit".to_string());
    }
    let bytes = tokio::task::spawn_blocking(move || fs::read(&target_file))
        .await
        .map_err(|e| format!("Read task failed: {e}"))?
        .map_err(|e| format!("Failed to read local image bytes: {e}"))?;
    dispatch_upload(bytes, &ext, &config).await
}

#[tauri::command]
pub async fn test_image_host_connection(config: ImageUploadConfig) -> Result<String, String> {
    dispatch_upload(TEST_PNG_1X1.to_vec(), "png", &config).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn computes_rfc2104_hmac_and_aws_sigv4_headers_deterministically() {
        // RFC 4231 Test Case 2: key = "Jefe", data = "what do ya want for nothing?"
        let mac = hmac_sha256(b"Jefe", b"what do ya want for nothing?");
        assert_eq!(
            hex::encode(mac),
            "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843"
        );

        let ts = OffsetDateTime::from_unix_timestamp(1_700_000_000).expect("timestamp");
        let headers = compute_s3_sigv4_put_headers(&SigV4SignParams {
            host: "demo.r2.cloudflarestorage.com",
            canonical_uri: "/my-bucket/taut/2023/11/hello.png",
            region: "auto",
            access_key_id: "AKIAEXAMPLE",
            secret_access_key: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
            payload_bytes: b"png-bytes",
            content_type: "image/png",
            now_utc: ts,
        });
        assert_eq!(headers.amz_date, "20231114T221320Z");
        assert!(headers
            .authorization
            .starts_with("AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE/20231114/auto/s3/aws4_request"));
        assert!(headers
            .authorization
            .contains("SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date"));
        assert!(headers.authorization.contains("Signature="));
    }

    #[test]
    fn enforces_ssrf_and_scheme_boundaries_on_upload_endpoints() {
        // PicGo allows local loopback HTTP & HTTPS
        assert!(validate_endpoint_url("http://127.0.0.1:36677/upload", true).is_ok());
        assert!(validate_endpoint_url("http://localhost:36677/upload", true).is_ok());
        assert!(validate_endpoint_url("https://uploads.example.com/api", true).is_ok());

        // Blocks remote plaintext HTTP and cloud metadata endpoints (including IPv4-mapped IPv6)
        assert!(validate_endpoint_url("http://169.254.169.254/latest/meta-data/", true).is_err());
        assert!(
            validate_endpoint_url("https://[::ffff:169.254.169.254]/latest/meta-data/", true)
                .is_err()
        );
        assert!(validate_endpoint_url("https://[::ffff:0.0.0.0]/upload", true).is_err());
        assert!(validate_endpoint_url("http://metadata.google.internal/", true).is_err());
        assert!(validate_endpoint_url("http://example.com/upload", true).is_err());
        assert!(validate_endpoint_url("http://127.0.0.1:9000", false).is_err());
        assert!(validate_endpoint_url("file:///etc/passwd", true).is_err());

        // GitHub identifier, 422 body, and custom CDN URL validation
        assert!(validate_github_owner_or_repo("eolara", "owner").is_ok());
        assert!(validate_github_owner_or_repo("foo/bar", "owner").is_err());
        assert!(validate_github_owner_or_repo("..", "repository").is_err());
        assert!(validate_github_branch("main").is_ok());
        assert!(validate_github_branch("feat/assets").is_ok());
        assert!(validate_github_branch("/main").is_err());
        assert!(validate_github_branch("main/").is_err());
        assert!(validate_github_branch("a//b").is_err());

        assert!(is_github_sha_conflict_422(
            r#"{"message":"Invalid request.\n\n\"sha\" wasn't supplied."}"#
        ));
        assert!(!is_github_sha_conflict_422(
            r#"{"message":"Branch main not found"}"#
        ));
        assert!(!is_github_sha_conflict_422(
            r#"{"message":"Repository is empty."}"#
        ));

        assert_eq!(
            resolve_github_public_url(
                Some("https://cdn.jsdelivr.net/gh/{owner}/{repo}@{branch}/{path}"),
                "eolara",
                "assets",
                "main",
                "img/a.png"
            )
            .expect("valid cdn"),
            "https://cdn.jsdelivr.net/gh/eolara/assets@main/img/a.png"
        );
        assert!(resolve_github_public_url(
            Some("http://cdn.example.com"),
            "eolara",
            "assets",
            "main",
            "img/a.png"
        )
        .is_err());
        assert!(resolve_github_public_url(
            Some("https://[::ffff:169.254.169.254]"),
            "eolara",
            "assets",
            "main",
            "img/a.png"
        )
        .is_err());
    }

    #[test]
    fn parses_picgo_responses_and_rejects_unsafe_urls() {
        let ok = serde_json::json!({
            "success": true,
            "result": ["https://cdn.example.com/img/demo.png"]
        });
        assert_eq!(
            parse_picgo_response(&ok).expect("valid"),
            "https://cdn.example.com/img/demo.png"
        );

        let flat = serde_json::json!({ "url": "https://cdn.example.com/flat.webp" });
        assert_eq!(
            parse_picgo_response(&flat).expect("flat"),
            "https://cdn.example.com/flat.webp"
        );

        let fail = serde_json::json!({ "success": false, "message": "Token expired" });
        assert!(parse_picgo_response(&fail).is_err());

        let xss = serde_json::json!({ "success": true, "result": ["javascript:alert(1)"] });
        assert!(parse_picgo_response(&xss).is_err());
    }

    #[test]
    fn renders_safe_object_paths_and_blocks_traversal_in_local_uploads() {
        let ts = OffsetDateTime::from_unix_timestamp(1_700_000_000).expect("ts");
        let path = render_object_path(Some("../../{year}/{month}/{hash}.{ext}"), b"abc", "png", ts);
        assert!(path.starts_with("2023/11/"));
        assert!(path.ends_with(".png"));
        assert!(!path.contains(".."));

        assert!(normalize_upload_ext("jpeg").is_ok());
        assert!(normalize_upload_ext("exe").is_err());
        assert!(validate_secret_key_name("s3_secret_key").is_ok());
        assert!(validate_secret_key_name("github_token").is_ok());
        assert!(validate_secret_key_name("arbitrary_key").is_err());

        let dir = tempdir().expect("tempdir");
        let doc = dir.path().join("note.md");
        let assets = dir.path().join("assets");
        fs::create_dir_all(&assets).expect("mkdir");
        let img = assets.join("shot 1.png");
        fs::write(&doc, "# hi").expect("write doc");
        fs::write(&img, TEST_PNG_1X1).expect("write img");

        let state = AppState::new();
        assert!(
            resolve_authorized_local_image(&state, &doc, "./assets/shot%201.png#w=50%").is_err()
        );

        state.authorize_file(&doc).expect("auth");
        let resolved = resolve_authorized_local_image(&state, &doc, "./assets/shot%201.png#w=50%")
            .expect("resolved");
        assert_eq!(resolved, img.canonicalize().expect("canon"));
        assert!(resolve_authorized_local_image(&state, &doc, "../secret.png").is_err());
    }
}

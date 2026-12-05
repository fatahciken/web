//! Fungsi bersama untuk seluruh handler Vercel Functions.
//! Semua keputusan penting (waktu, skor, izin) dibuat di sini, di server.

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use chrono::{TimeZone, Utc};
use hmac::{Hmac, Mac};
use http::{HeaderValue, StatusCode};
use http_body_util::BodyExt;
use rand::RngCore;
use reqwest::Client;
use serde_json::Value;
pub use serde_json::json;
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::env;
use std::sync::OnceLock;
use subtle::ConstantTimeEq;
use vercel_runtime::{Request, ResponseBody};

pub type ApiResult = http::Response<Value>;
pub type RawResult = http::Response<ResponseBody>;
type HmacSha256 = Hmac<Sha256>;

static CLIENT: OnceLock<Client> = OnceLock::new();

fn client() -> &'static Client {
    CLIENT.get_or_init(|| {
        Client::builder()
            .timeout(std::time::Duration::from_secs(10))
            .build()
            .unwrap_or_else(|_| Client::new())
    })
}

// ------------------------------------------------------------------ response

pub fn respond(status: u16, value: Value) -> ApiResult {
    let mut response = http::Response::new(value);
    *response.status_mut() = StatusCode::from_u16(status).unwrap_or(StatusCode::OK);
    response.headers_mut().insert(
        "content-type",
        HeaderValue::from_static("application/json; charset=utf-8"),
    );
    response
}

pub fn ok<T: serde::Serialize>(data: T) -> ApiResult {
    respond(200, json!({ "ok": true, "data": serde_json::to_value(data).unwrap_or(Value::Null) }))
}

pub fn created<T: serde::Serialize>(data: T) -> ApiResult {
    respond(201, json!({ "ok": true, "data": serde_json::to_value(data).unwrap_or(Value::Null) }))
}

pub fn err(status: u16, code: &str, message: &str) -> ApiResult {
    respond(status, json!({ "ok": false, "error": code, "message": message }))
}

pub fn json_body(response: ApiResult) -> RawResult {
    let (parts, value) = response.into_parts();
    http::Response::from_parts(parts, ResponseBody::from(value))
}

pub fn csv_response(filename: &str, text: String) -> RawResult {
    let disposition = format!("attachment; filename=\"{}\"", filename.replace('"', ""));
    http::Response::builder()
        .status(200)
        .header("content-type", "text/csv; charset=utf-8")
        .header("content-disposition", disposition)
        .body(ResponseBody::from(format!("\u{feff}{}", text)))
        .unwrap_or_else(|_| json_body(err(500, "response_error", "Gagal membuat CSV")))
}

// ------------------------------------------------------------------- request

#[derive(Debug)]
pub struct ReqCtx {
    pub method: String,
    pub path: String,
    pub query: HashMap<String, String>,
    pub headers: HashMap<String, String>,
    pub body: Value,
    pub ip: String,
}

impl ReqCtx {
    pub fn token(&self) -> Option<String> {
        let raw = self.headers.get("authorization").cloned()?;
        let value = raw.strip_prefix("Bearer ").unwrap_or(&raw).trim();
        if value.is_empty() {
            None
        } else {
            Some(value.to_string())
        }
    }

    pub fn q(&self, key: &str) -> String {
        self.query.get(key).cloned().unwrap_or_default()
    }

    pub fn s(&self, key: &str) -> String {
        self.body
            .get(key)
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_string()
    }

    pub fn i(&self, key: &str) -> i64 {
        self.body.get(key).and_then(Value::as_i64).unwrap_or(0)
    }

    pub fn b(&self, key: &str) -> bool {
        self.body.get(key).and_then(Value::as_bool).unwrap_or(false)
    }
}

pub async fn read_ctx(req: Request) -> ReqCtx {
    let (parts, body) = req.into_parts();
    let bytes = body
        .collect()
        .await
        .map(|collected| collected.to_bytes())
        .unwrap_or_default();
    let parsed = serde_json::from_slice::<Value>(&bytes).unwrap_or(Value::Null);

    let mut query = HashMap::new();
    if let Some(raw) = parts.uri.query() {
        for pair in raw.split('&') {
            let mut it = pair.splitn(2, '=');
            let key = it.next().unwrap_or("");
            let value = it.next().unwrap_or("");
            if key.is_empty() {
                continue;
            }
            query.insert(
                urlencoding::decode(key).unwrap_or_default().into_owned(),
                urlencoding::decode(value).unwrap_or_default().into_owned(),
            );
        }
    }

    let mut headers = HashMap::new();
    for (name, value) in parts.headers.iter() {
        if let Ok(v) = value.to_str() {
            headers.insert(name.as_str().to_lowercase(), v.to_string());
        }
    }

    let ip = headers
        .get("x-forwarded-for")
        .and_then(|v| v.split(',').next())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| headers.get("x-real-ip").cloned())
        .unwrap_or_else(|| "lokal".to_string());

    ReqCtx {
        method: parts.method.to_string(),
        path: parts.uri.path().to_string(),
        query,
        headers,
        body: parsed,
        ip,
    }
}

// ------------------------------------------------------------------ waktu/id

pub fn now_ms() -> i64 {
    Utc::now().timestamp_millis()
}

pub fn iso(ms: i64) -> String {
    Utc.timestamp_millis_opt(ms)
        .single()
        .map(|d| d.to_rfc3339())
        .unwrap_or_default()
}

pub fn new_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

pub fn random_token() -> String {
    let mut bytes = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut bytes);
    hex::encode(bytes)
}

pub fn sha256_hex(input: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(input.as_bytes());
    hex::encode(hasher.finalize())
}

pub fn hash_for_order(seed: &str, value: &str) -> String {
    sha256_hex(&format!("{}::{}", seed, value))
}

// ------------------------------------------------------------------ Upstash

fn kv_config() -> Result<(String, String), String> {
    let url = env::var("KV_REST_API_URL")
        .or_else(|_| env::var("UPSTASH_REDIS_REST_URL"))
        .map_err(|_| "KV belum dikonfigurasi".to_string())?;
    let token = env::var("KV_REST_API_TOKEN")
        .or_else(|_| env::var("UPSTASH_REDIS_REST_TOKEN"))
        .map_err(|_| "KV token belum dikonfigurasi".to_string())?;
    Ok((url, token))
}

async fn kv_send(payload: Value) -> Result<Value, String> {
    let (url, token) = kv_config()?;
    let response = client()
        .post(url)
        .bearer_auth(token)
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("Gagal menghubungi KV: {}", e))?;
    if !response.status().is_success() {
        return Err(format!("KV menolak perintah: {}", response.status()));
    }
    let wrapped: Value = response
        .json()
        .await
        .map_err(|e| format!("Respons KV tidak valid: {}", e))?;
    wrapped
        .get("result")
        .cloned()
        .ok_or_else(|| "Respons KV tidak memiliki result".to_string())
}

fn decode_stored(value: Value) -> Option<Value> {
    match value {
        Value::String(s) => serde_json::from_str::<Value>(&s).ok(),
        other => Some(other),
    }
}

pub async fn kv_get(key: &str) -> Result<Option<Value>, String> {
    let result = kv_send(json!(["GET", key])).await?;
    if result.is_null() {
        Ok(None)
    } else {
        Ok(decode_stored(result))
    }
}

pub async fn kv_set(key: &str, value: &Value) -> Result<(), String> {
    let raw = serde_json::to_string(value).map_err(|e| e.to_string())?;
    let _ = kv_send(json!(["SET", key, raw])).await?;
    Ok(())
}

pub async fn kv_del(key: &str) -> Result<(), String> {
    let _ = kv_send(json!(["DEL", key])).await?;
    Ok(())
}

pub async fn kv_members(index: &str) -> Result<Vec<String>, String> {
    let result = kv_send(json!(["SMEMBERS", index])).await?;
    Ok(result
        .as_array()
        .map(|items| {
            items
                .iter()
                .filter_map(|v| v.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default())
}

pub async fn kv_add(index: &str, member: &str) -> Result<(), String> {
    let _ = kv_send(json!(["SADD", index, member])).await?;
    Ok(())
}

pub async fn kv_remove(index: &str, member: &str) -> Result<(), String> {
    let _ = kv_send(json!(["SREM", index, member])).await?;
    Ok(())
}

/// Prefix kunci penyimpanan untuk setiap indeks. Anggota indeks disimpan
/// sebagai id mentah, sedangkan objeknya disimpan dengan prefix ini.
fn key_prefix(index: &str) -> &'static str {
    match index {
        "idx:exams" => "e:",
        "idx:questions" => "q:",
        "idx:sessions" => "s:",
        "idx:users" => "u:",
        _ => "",
    }
}

pub async fn kv_all(index: &str) -> Result<Vec<Value>, String> {
    let ids = kv_members(index).await?;
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let prefix = key_prefix(index);
    let mut command = vec![Value::String("MGET".into())];
    command.extend(ids.into_iter().map(|id| Value::String(format!("{}{}", prefix, id))));
    let result = kv_send(Value::Array(command)).await?;
    Ok(result
        .as_array()
        .map(|items| items.iter().filter_map(|v| decode_stored(v.clone())).collect())
        .unwrap_or_default())
}

pub async fn allow(key: &str, limit: i64, window: i64) -> Result<bool, String> {
    let bucket = now_ms() / 1000 / window;
    let k = format!("rl:{}:{}", key, bucket);
    let n = kv_send(json!(["INCR", k])).await?.as_i64().unwrap_or(1);
    if n == 1 {
        let _ = kv_send(json!(["EXPIRE", k, window])).await?;
    }
    Ok(n <= limit)
}

// ---------------------------------------------------------------------- auth

fn secret() -> Result<String, String> {
    env::var("JWT_SECRET").map_err(|_| "JWT_SECRET belum dikonfigurasi".to_string())
}

pub fn sign(claims: Value) -> Result<String, String> {
    let secret = secret()?;
    let payload = URL_SAFE_NO_PAD.encode(serde_json::to_vec(&claims).map_err(|e| e.to_string())?);
    let mut mac = HmacSha256::new_from_slice(secret.as_bytes())
        .map_err(|_| "Kunci HMAC tidak valid".to_string())?;
    mac.update(payload.as_bytes());
    let signature = URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes());
    Ok(format!("{}.{}", payload, signature))
}

pub fn verify(token: &str) -> Option<Value> {
    let secret = secret().ok()?;
    let (payload, signature) = token.split_once('.')?;
    let expected = {
        let mut mac = HmacSha256::new_from_slice(secret.as_bytes()).ok()?;
        mac.update(payload.as_bytes());
        URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes())
    };
    if signature != expected {
        return None;
    }
    let bytes = URL_SAFE_NO_PAD.decode(payload).ok()?;
    let claims: Value = serde_json::from_slice(&bytes).ok()?;
    if claims.get("ver").and_then(Value::as_i64) != Some(1) {
        return None;
    }
    if claims.get("exp").and_then(Value::as_i64)? < now_ms() {
        return None;
    }
    Some(claims)
}

pub fn password_matches(input: &str) -> Result<bool, String> {
    let expected = env::var("ADMIN_PASSWORD")
        .map_err(|_| "ADMIN_PASSWORD belum dikonfigurasi".to_string())?;
    Ok(bool::from(input.as_bytes().ct_eq(expected.as_bytes())))
}

pub fn require_admin(ctx: &ReqCtx) -> Result<Value, ApiResult> {
    let token = ctx
        .token()
        .ok_or_else(|| err(401, "unauthorized", "Token admin dibutuhkan"))?;
    let claims = verify(&token).ok_or_else(|| err(401, "invalid_token", "Token tidak valid atau kedaluwarsa"))?;
    if claims.get("role").and_then(Value::as_str) != Some("admin") {
        return Err(err(403, "forbidden", "Akses admin ditolak"));
    }
    Ok(claims)
}

// ------------------------------------------------------------------ sesi ujian

pub fn find_by_field(items: &[Value], field: &str, target: &str) -> Option<Value> {
    items
        .iter()
        .find(|v| v.get(field).and_then(Value::as_str) == Some(target))
        .cloned()
}

pub fn session_by_token(sessions: &[Value], token: &str) -> Option<Value> {
    let hash = sha256_hex(token);
    find_by_field(sessions, "token_hash", &hash)
}

pub fn public_question(question: &Value, seed: &str, position: usize) -> Value {
    let mut options: Vec<Value> = question
        .get("options")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    options.sort_by_key(|option| {
        let text = option.get("text").and_then(Value::as_str).unwrap_or("");
        hash_for_order(seed, &format!("{}:{}", position, text))
    });
    for (index, option) in options.iter_mut().enumerate() {
        if let Some(map) = option.as_object_mut() {
            let key = ((b'A' + index as u8) as char).to_string();
            map.insert("key".to_string(), Value::String(key));
        }
    }
    json!({
        "id": question.get("id").cloned().unwrap_or(Value::Null),
        "position": position,
        "text": question.get("text").cloned().unwrap_or(Value::Null),
        "type": question.get("type").cloned().unwrap_or(json!("single")),
        "category": question.get("category").cloned().unwrap_or(json!("")),
        "points": question.get("points").cloned().unwrap_or(json!(1)),
        "options": options
    })
}

/// Mengembalikan Some(skor) untuk soal yang dinilai otomatis, None untuk esai.
pub fn grade_question(question: &Value, answer: &Value) -> Option<f64> {
    let kind = question.get("type").and_then(Value::as_str).unwrap_or("single");
    if kind == "esai" {
        return None;
    }
    let points = question.get("points").and_then(Value::as_f64).unwrap_or(1.0);
    if kind == "multiple" {
        let expected: HashSet<String> = question
            .get("answer")
            .and_then(Value::as_array)
            .map(|a| a.iter().filter_map(Value::as_str).map(str::to_string).collect())
            .unwrap_or_default();
        let given: HashSet<String> = answer
            .as_array()
            .map(|a| a.iter().filter_map(Value::as_str).map(str::to_string).collect())
            .unwrap_or_default();
        return Some(if expected == given && !expected.is_empty() { points } else { 0.0 });
    }
    let expected = question.get("answer").and_then(Value::as_str).unwrap_or("");
    let given = answer.as_str().unwrap_or("");
    Some(if !expected.is_empty() && expected == given { points } else { 0.0 })
}

pub fn csv_cell(value: &str) -> String {
    let cleaned = value.replace(['\r', '\n'], " ").replace('"', "\"\"");
    format!("\"{}\"", cleaned)
}

pub fn score_of(answers: &Value, questions: &[Value], manual: &Value) -> (f64, f64) {
    let mut obtained = 0.0;
    let mut maximum = 0.0;
    for question in questions {
        let id = question.get("id").and_then(Value::as_str).unwrap_or("");
        let points = question.get("points").and_then(Value::as_f64).unwrap_or(1.0);
        maximum += points;
        let answer = answers.get(id).cloned().unwrap_or(Value::Null);
        if let Some(score) = grade_question(question, &answer) {
            obtained += score;
        } else if let Some(manual_score) = manual.get(id).and_then(Value::as_f64) {
            obtained += manual_score;
        }
    }
    (obtained, maximum)
}

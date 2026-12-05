use ruang_ujian::{
    allow, created, err, find_by_field, hash_for_order, kv_add, kv_all, kv_set, new_id,
    now_ms, ok, password_matches, random_token, read_ctx, sha256_hex, sign, ApiResult,
};
use serde_json::{json, Value};
use std::env;
use vercel_runtime::{run, service_fn, Error, Request};

#[tokio::main]
async fn main() -> Result<(), Error> {
    run(service_fn(handler)).await
}

async fn handler(req: Request) -> ApiResult {
    let ctx = read_ctx(req).await;
    if ctx.method != "POST" {
        return err(405, "method_not_allowed", "Gunakan POST");
    }

    match ctx.s("action").as_str() {
        "admin_login" => admin_login(&ctx).await,
        "join" => join(&ctx).await,
        "logout" => logout(&ctx).await,
        _ => err(400, "unknown_action", "Aksi tidak dikenal"),
    }
}

async fn admin_login(ctx: &ruang_ujian::ReqCtx) -> ApiResult {
    if !allow(&format!("admin:{}", ctx.ip), 8, 60)
        .await
        .unwrap_or(false)
    {
        return err(429, "rate_limited", "Terlalu banyak percobaan. Coba lagi nanti.");
    }
    let password = ctx.s("password");
    if password.is_empty() {
        return err(400, "missing_password", "Kata sandi wajib diisi");
    }
    let matches = match password_matches(&password) {
        Ok(v) => v,
        Err(message) => return err(500, "config_error", &message),
    };
    if !matches {
        return err(401, "wrong_password", "Kata sandi tidak sesuai");
    }
    let issued = now_ms();
    let expires = issued + 8 * 60 * 60 * 1000;
    let token = match sign(json!({
        "sub": "admin",
        "role": "admin",
        "ver": 1,
        "iat": issued,
        "exp": expires
    })) {
        Ok(token) => token,
        Err(message) => return err(500, "config_error", &message),
    };
    ok(json!({ "token": token, "expires_at": expires }))
}

async fn join(ctx: &ruang_ujian::ReqCtx) -> ApiResult {
    if !allow(&format!("join:{}", ctx.ip), 10, 60)
        .await
        .unwrap_or(false)
    {
        return err(429, "rate_limited", "Terlalu banyak percobaan masuk. Tunggu sebentar.");
    }

    let code = ctx.s("code").to_uppercase();
    let name = ctx.s("name");
    let identifier = ctx.s("identifier").to_uppercase();

    if code.is_empty() || name.is_empty() || identifier.is_empty() {
        return err(400, "incomplete", "Kode ujian, nama, dan nomor induk wajib diisi");
    }
    if name.len() < 2 || name.len() > 80 {
        return err(400, "invalid_name", "Nama harus antara 2 sampai 80 karakter");
    }
    if identifier.len() < 3 || identifier.len() > 40 {
        return err(400, "invalid_identifier", "Nomor induk harus antara 3 sampai 40 karakter");
    }

    let exams = match kv_all("idx:exams").await {
        Ok(v) => v,
        Err(message) => return err(500, "storage_error", &message),
    };
    let exam = match find_by_field(&exams, "code", &code) {
        Some(v) => v,
        None => return err(404, "exam_not_found", "Kode ujian tidak ditemukan"),
    };
    if exam.get("status").and_then(Value::as_str) != Some("published") {
        return err(403, "exam_not_open", "Ujian belum dibuka");
    }
    let now = now_ms();
    let starts = exam.get("start_at").and_then(Value::as_i64).unwrap_or(0);
    let ends = exam.get("end_at").and_then(Value::as_i64).unwrap_or(0);
    if now < starts {
        return err(403, "exam_not_started", "Ujian belum dimulai");
    }
    if now > ends {
        return err(403, "exam_ended", "Jendela ujian sudah ditutup");
    }

    let sessions = match kv_all("idx:sessions").await {
        Ok(v) => v,
        Err(message) => return err(500, "storage_error", &message),
    };
    for session in &sessions {
        if session.get("exam_id").and_then(Value::as_str)
            != exam.get("id").and_then(Value::as_str)
        {
            continue;
        }
        if session.get("identifier").and_then(Value::as_str) != Some(identifier.as_str()) {
            continue;
        }
        if session.get("submit_at").is_some() {
            return err(409, "already_submitted", "Sesi ini sudah menyelesaikan ujian");
        }
        if session.get("status").and_then(Value::as_str) == Some("active") {
            return err(409, "session_active", "Sesi masih aktif. Gunakan tautan ujian sebelumnya.");
        }
    }

    let users = match kv_all("idx:users").await {
        Ok(v) => v,
        Err(message) => return err(500, "storage_error", &message),
    };
    let user = match find_by_field(&users, "identifier", &identifier) {
        Some(v) => v,
        None => {
            let fresh = json!({
                "id": new_id(),
                "name": name,
                "identifier": identifier,
                "email": "",
                "created_at": now
            });
            if let Err(message) = kv_set(&format!("u:{}", fresh["id"].as_str().unwrap()), &fresh).await {
                return err(500, "storage_error", &message);
            }
            let _ = kv_add("idx:users", fresh["id"].as_str().unwrap()).await;
            fresh
        }
    };

    let questions = match kv_all("idx:questions").await {
        Ok(v) => v,
        Err(message) => return err(500, "storage_error", &message),
    };
    let mut selected: Vec<Value> = questions
        .into_iter()
        .filter(|q| q.get("exam_id").and_then(Value::as_str) == exam.get("id").and_then(Value::as_str))
        .collect();
    if selected.is_empty() {
        return err(409, "no_questions", "Ujian ini belum memiliki soal");
    }

    let token = random_token();
    let seed = random_token();
    if exam.get("random_questions").and_then(Value::as_bool).unwrap_or(true) {
        selected.sort_by_key(|q| {
            hash_for_order(
                &seed,
                q.get("id").and_then(Value::as_str).unwrap_or(""),
            )
        });
    } else {
        selected.sort_by_key(|q| q.get("order").and_then(Value::as_i64).unwrap_or(0));
    }
    let wanted = exam.get("question_count").and_then(Value::as_i64).unwrap_or(0);
    if wanted > 0 && (wanted as usize) < selected.len() {
        selected.truncate(wanted as usize);
    }
    let order: Vec<String> = selected
        .iter()
        .filter_map(|q| q.get("id").and_then(Value::as_str).map(str::to_string))
        .collect();

    let duration_ms = exam
        .get("duration_min")
        .and_then(Value::as_i64)
        .unwrap_or(60)
        * 60
        * 1000;
    let deadline = now + duration_ms;
    let ua = ctx
        .headers
        .get("user-agent")
        .cloned()
        .unwrap_or_default();
    let bind_ip = env::var("EXAM_BIND_IP").as_deref() == Ok("1");

    let session = json!({
        "id": new_id(),
        "exam_id": exam["id"],
        "exam_name": exam["name"],
        "user_id": user["id"],
        "name": name,
        "identifier": identifier,
        "token_hash": sha256_hex(&token),
        "ua_hash": sha256_hex(&ua),
        "ip_hash": if bind_ip { sha256_hex(&ctx.ip) } else { String::new() },
        "start_at": now,
        "deadline": deadline,
        "order": order,
        "opt_seed": seed,
        "answers": {},
        "manual_scores": {},
        "events": [],
        "last_seen": now,
        "submit_at": Value::Null,
        "score": Value::Null,
        "max_score": Value::Null,
        "status": "active"
    });

    if let Err(message) = kv_set(&format!("s:{}", session["id"].as_str().unwrap()), &session).await {
        return err(500, "storage_error", &message);
    }
    let _ = kv_add("idx:sessions", session["id"].as_str().unwrap()).await;

    created(json!({
        "token": token,
        "server_time": now,
        "deadline": deadline,
        "total_soal": session["order"].as_array().map(|a| a.len()).unwrap_or(0),
        "ujian": {
            "id": exam["id"],
            "nama": exam["name"],
            "durasi_menit": exam["duration_min"],
            "acak_opsi": exam["random_options"]
        }
    }))
}

async fn logout(ctx: &ruang_ujian::ReqCtx) -> ApiResult {
    let token = match ctx.token() {
        Some(v) => v,
        None => return err(401, "unauthorized", "Token sesi dibutuhkan"),
    };
    let sessions = match kv_all("idx:sessions").await {
        Ok(v) => v,
        Err(message) => return err(500, "storage_error", &message),
    };
    let session = match ruang_ujian::session_by_token(&sessions, &token) {
        Some(v) => v,
        None => return err(404, "session_not_found", "Sesi tidak ditemukan"),
    };
    let mut updated = session;
    if updated.get("submit_at").is_some() {
        return ok(json!({ "status": "sudah_selesai" }));
    }
    updated["status"] = json!("abandoned");
    updated["last_seen"] = json!(now_ms());
    let id = updated["id"].as_str().unwrap().to_string();
    if let Err(message) = kv_set(&format!("s:{}", id), &updated).await {
        return err(500, "storage_error", &message);
    }
    ok(json!({ "status": "ditinggalkan" }))
}

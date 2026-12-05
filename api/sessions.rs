use ruang_ujian::{
    allow, err, kv_all, kv_get, kv_set, now_ms, ok, public_question, read_ctx, require_admin,
    score_of, session_by_token, sha256_hex, ApiResult,
};
use serde_json::{json, Value};
use vercel_runtime::{run, service_fn, Error, Request};

#[tokio::main]
async fn main() -> Result<(), Error> {
    run(service_fn(handler)).await
}

async fn handler(req: Request) -> ApiResult {
    let ctx = read_ctx(req).await;
    match ctx.method.as_str() {
        "GET" => get(&ctx).await,
        "POST" => post(&ctx).await,
        _ => err(405, "method_not_allowed", "Metode tidak didukung"),
    }
}

fn bound(ctx: &ruang_ujian::ReqCtx, session: &Value) -> bool {
    let ua = ctx.headers.get("user-agent").cloned().unwrap_or_default();
    if session.get("ua_hash").and_then(Value::as_str) != Some(sha256_hex(&ua).as_str()) {
        return false;
    }
    let ip_hash = session.get("ip_hash").and_then(Value::as_str).unwrap_or("");
    if !ip_hash.is_empty() && ip_hash != sha256_hex(&ctx.ip) {
        return false;
    }
    true
}

async fn all_questions() -> Result<Vec<Value>, ApiResult> {
    kv_all("idx:questions").await.map_err(|message| err(500, "storage_error", &message))
}

async fn all_sessions() -> Result<Vec<Value>, ApiResult> {
    kv_all("idx:sessions").await.map_err(|message| err(500, "storage_error", &message))
}

async fn finish(mut session: Value, status: &str) -> Result<Value, ApiResult> {
    let questions = all_questions().await?;
    let order: Vec<String> = session
        .get("order")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(Value::as_str).map(str::to_string).collect())
        .unwrap_or_default();
    let selected: Vec<Value> = order
        .iter()
        .filter_map(|id| questions.iter().find(|q| q.get("id").and_then(Value::as_str) == Some(id.as_str())).cloned())
        .collect();
    let answers = session.get("answers").cloned().unwrap_or(json!({}));
    let manual = session.get("manual_scores").cloned().unwrap_or(json!({}));
    let (score, maximum) = score_of(&answers, &selected, &manual);
    session["score"] = json!(score);
    session["max_score"] = json!(maximum);
    session["submit_at"] = json!(now_ms());
    session["status"] = json!(status);
    session["last_seen"] = json!(now_ms());
    let id = session["id"].as_str().unwrap_or("").to_string();
    kv_set(&format!("s:{}", id), &session)
        .await
        .map_err(|message| err(500, "storage_error", &message))?;
    Ok(json!({ "score": score, "max_score": maximum, "status": status }))
}

async fn get(ctx: &ruang_ujian::ReqCtx) -> ApiResult {
    let token = ctx.q("token");
    if !token.is_empty() {
        let sessions = match all_sessions().await {
            Ok(v) => v,
            Err(response) => return response,
        };
        let session = match session_by_token(&sessions, &token) {
            Some(v) => v,
            None => return err(404, "session_not_found", "Sesi tidak ditemukan"),
        };
        if !bound(ctx, &session) {
            return err(403, "binding_mismatch", "Sesi tidak cocok dengan perangkat ini");
        }
        let deadline = session.get("deadline").and_then(Value::as_i64).unwrap_or(0);
        if session.get("submit_at").is_none() && now_ms() > deadline {
            match finish(session, "timeout").await {
                Ok(_) => return ok(json!({ "status": "timeout", "message": "Waktu ujian habis" })),
                Err(response) => return response,
            }
        }
        let questions = match all_questions().await {
            Ok(v) => v,
            Err(response) => return response,
        };
        let seed = session.get("opt_seed").and_then(Value::as_str).unwrap_or("");
        let order: Vec<String> = session
            .get("order")
            .and_then(Value::as_array)
            .map(|a| a.iter().filter_map(Value::as_str).map(str::to_string).collect())
            .unwrap_or_default();
        let visible: Vec<Value> = order
            .iter()
            .enumerate()
            .filter_map(|(position, id)| {
                questions
                    .iter()
                    .find(|q| q.get("id").and_then(Value::as_str) == Some(id.as_str()))
                    .map(|q| public_question(q, seed, position))
            })
            .collect();
        return ok(json!({
            "status": session.get("status").cloned().unwrap_or(json!("active")),
            "token": token,
            "deadline": deadline,
            "server_time": now_ms(),
            "answers": session.get("answers").cloned().unwrap_or(json!({})),
            "events_count": session.get("events").and_then(Value::as_array).map(|a| a.len()).unwrap_or(0),
            "name": session.get("name").cloned().unwrap_or(json!("")),
            "exam_name": session.get("exam_name").cloned().unwrap_or(json!("")),
            "questions": visible
        }));
    }

    if let Err(response) = require_admin(ctx) {
        return response;
    }
    let mut sessions = match all_sessions().await {
        Ok(v) => v,
        Err(response) => return response,
    };
    let exam = ctx.q("exam_id");
    if !exam.is_empty() {
        sessions.retain(|s| s.get("exam_id").and_then(Value::as_str) == Some(exam.as_str()));
    }
    for session in &mut sessions {
        session.as_object_mut().map(|m| m.remove("token_hash"));
        session.as_object_mut().map(|m| m.remove("ua_hash"));
        session.as_object_mut().map(|m| m.remove("ip_hash"));
    }
    sessions.sort_by_key(|s| s.get("start_at").and_then(Value::as_i64).unwrap_or(0));
    ok(sessions)
}

async fn post(ctx: &ruang_ujian::ReqCtx) -> ApiResult {
    let token = match ctx.token() {
        Some(value) => value,
        None => return err(401, "unauthorized", "Token sesi dibutuhkan"),
    };
    let sessions = match all_sessions().await {
        Ok(v) => v,
        Err(response) => return response,
    };
    let mut session = match session_by_token(&sessions, &token) {
        Some(v) => v,
        None => return err(404, "session_not_found", "Sesi tidak ditemukan"),
    };
    if !bound(ctx, &session) {
        return err(403, "binding_mismatch", "Sesi tidak cocok dengan perangkat ini");
    }
    if session.get("submit_at").is_some() {
        return err(409, "already_finished", "Sesi sudah selesai");
    }
    let deadline = session.get("deadline").and_then(Value::as_i64).unwrap_or(0);
    if now_ms() > deadline {
        match finish(session, "timeout").await {
            Ok(result) => return ok(result),
            Err(response) => return response,
        }
    }

    match ctx.s("action").as_str() {
        "answer" => {
            if !allow(&format!("answer:{}", token), 90, 60).await.unwrap_or(false) {
                return err(429, "rate_limited", "Terlalu banyak pengiriman jawaban");
            }
            let index = ctx.i("index");
            let order: Vec<String> = session
                .get("order")
                .and_then(Value::as_array)
                .map(|a| a.iter().filter_map(Value::as_str).map(str::to_string).collect())
                .unwrap_or_default();
            let qid = match order.get(index as usize) {
                Some(v) => v.clone(),
                None => return err(400, "invalid_index", "Nomor soal tidak valid"),
            };
            let value = ctx.body.get("value").cloned().unwrap_or(Value::Null);
            if value == Value::Null || value.as_str().map(str::is_empty).unwrap_or(false) {
                return err(400, "empty_answer", "Jawaban tidak boleh kosong");
            }
            session
                .as_object_mut()
                .and_then(|m| m.get_mut("answers"))
                .and_then(Value::as_object_mut)
                .map(|m| m.insert(qid, value));
            session["last_seen"] = json!(now_ms());
            let id = session["id"].as_str().unwrap_or("").to_string();
            if let Err(message) = kv_set(&format!("s:{}", id), &session).await {
                return err(500, "storage_error", &message);
            }
            let count = session.get("answers").and_then(Value::as_object).map(|m| m.len()).unwrap_or(0);
            ok(json!({ "saved": true, "answered": count, "server_time": now_ms() }))
        }
        "event" => {
            let kind = ctx.s("type");
            let allowed = ["blur", "hidden", "fullscreen_exit", "copy", "paste", "cut", "contextmenu", "devtools"];
            if !allowed.contains(&kind.as_str()) {
                return err(400, "invalid_event", "Jenis peristiwa tidak dikenal");
            }
            let events = session.as_object_mut()
                .and_then(|m| m.get_mut("events"))
                .and_then(Value::as_array_mut);
            if let Some(list) = events {
                list.push(json!({ "type": kind, "at": now_ms() }));
            }
            let limit = match kv_get("cfg:main").await {
                Ok(Some(cfg)) => cfg.get("violation_limit").and_then(Value::as_i64).unwrap_or(8) as usize,
                _ => 8,
            };
            let count = session.get("events").and_then(Value::as_array).map(|a| a.len()).unwrap_or(0);
            session["last_seen"] = json!(now_ms());
            let id = session["id"].as_str().unwrap_or("").to_string();
            if count >= limit {
                return match finish(session, "flagged").await {
                    Ok(result) => ok(json!({
                        "recorded": true,
                        "count": count,
                        "terminated": true,
                        "score": result["score"],
                        "max_score": result["max_score"]
                    })),
                    Err(response) => response,
                };
            }
            if let Err(message) = kv_set(&format!("s:{}", id), &session).await {
                return err(500, "storage_error", &message);
            }
            ok(json!({ "recorded": true, "count": count, "terminated": false }))
        }
        "heartbeat" => {
            session["last_seen"] = json!(now_ms());
            let id = session["id"].as_str().unwrap_or("").to_string();
            if let Err(message) = kv_set(&format!("s:{}", id), &session).await {
                return err(500, "storage_error", &message);
            }
            ok(json!({ "alive": true, "server_time": now_ms() }))
        }
        "finish" => match finish(session, "done").await {
            Ok(result) => ok(result),
            Err(response) => response,
        },
        _ => err(400, "unknown_action", "Aksi tidak dikenal"),
    }
}

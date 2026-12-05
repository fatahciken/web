use ruang_ujian::{
    created, err, kv_add, kv_all, kv_del, kv_get, kv_remove, kv_set, new_id, ok,
    read_ctx, require_admin, ApiResult,
};
use serde_json::{json, Value};
use vercel_runtime::{run, service_fn, Error, Request};

#[tokio::main]
async fn main() -> Result<(), Error> {
    run(service_fn(handler)).await
}

async fn handler(req: Request) -> ApiResult {
    let ctx = read_ctx(req).await;
    if let Err(response) = require_admin(&ctx) {
        return response;
    }
    match ctx.method.as_str() {
        "GET" => list(&ctx).await,
        "POST" => {
            if ctx.s("action") == "bulk" {
                bulk(&ctx).await
            } else {
                create(&ctx).await
            }
        }
        "PUT" => update(&ctx).await,
        "DELETE" => delete(&ctx).await,
        _ => err(405, "method_not_allowed", "Metode tidak didukung"),
    }
}

enum Answer {
    Single(String),
    Multiple(Vec<String>),
}

fn normalize_answer(value: &Value) -> Answer {
    if let Some(items) = value.as_array() {
        Answer::Multiple(
            items
                .iter()
                .filter_map(Value::as_str)
                .map(str::to_string)
                .collect(),
        )
    } else {
        Answer::Single(value.as_str().unwrap_or("").to_string())
    }
}

fn answer_value(answer: Answer, multiple: bool) -> Value {
    match answer {
        Answer::Single(text) => {
            if multiple {
                json!([text])
            } else {
                json!(text)
            }
        }
        Answer::Multiple(items) => {
            if multiple {
                json!(items)
            } else {
                items.first().cloned().map(Value::String).unwrap_or(json!(""))
            }
        }
    }
}

fn from_body(ctx: &ruang_ujian::ReqCtx, id: String, order: i64) -> Result<Value, ApiResult> {
    let kind = ctx.s("type");
    if !["single", "multiple", "true_false", "esai"].contains(&kind.as_str()) {
        return Err(err(400, "invalid_type", "Jenis soal tidak dikenal"));
    }
    let text = ctx.s("text");
    if text.len() < 3 || text.len() > 4000 {
        return Err(err(400, "invalid_text", "Teks soal harus 3 sampai 4000 karakter"));
    }
    let mut options = Vec::new();
    if let Some(items) = ctx.body.get("options").and_then(Value::as_array) {
        for item in items {
            let value = if let Some(s) = item.as_str() {
                s.trim().to_string()
            } else {
                item.get("text").and_then(Value::as_str).unwrap_or("").trim().to_string()
            };
            if !value.is_empty() {
                options.push(json!({ "text": value }));
            }
        }
    }
    if kind != "esai" && options.len() < 2 {
        return Err(err(400, "invalid_options", "Minimal dua pilihan jawaban diperlukan"));
    }
    if kind == "true_false" && options.len() != 2 {
        return Err(err(400, "invalid_options", "Soal benar salah harus punya dua pilihan"));
    }

    let answer = if kind == "esai" {
        json!("")
    } else {
        let answer = answer_value(normalize_answer(&ctx.body.get("answer").cloned().unwrap_or(Value::Null)), kind == "multiple");
        let texts: Vec<String> = match &answer {
            Value::String(s) => vec![s.clone()],
            Value::Array(a) => a.iter().filter_map(Value::as_str).map(str::to_string).collect(),
            _ => Vec::new(),
        };
        let allowed: Vec<String> = options
            .iter()
            .filter_map(|o| o.get("text").and_then(Value::as_str).map(str::to_string))
            .collect();
        if texts.is_empty() || texts.iter().any(|t| !allowed.contains(t)) {
            return Err(err(400, "invalid_answer", "Kunci jawaban harus sama dengan salah satu pilihan"));
        }
        answer
    };

    Ok(json!({
        "id": id,
        "exam_id": ctx.s("exam_id"),
        "text": text,
        "type": kind,
        "options": options,
        "answer": answer,
        "explanation": ctx.s("explanation"),
        "category": ctx.s("category"),
        "points": ctx.i("points").clamp(1, 100),
        "order": order
    }))
}

async fn list(ctx: &ruang_ujian::ReqCtx) -> ApiResult {
    let exam = ctx.q("exam_id");
    if exam.is_empty() {
        return err(400, "missing_exam", "exam_id wajib diisi");
    }
    let mut questions: Vec<Value> = match kv_all("idx:questions").await {
        Ok(v) => v,
        Err(message) => return err(500, "storage_error", &message),
    };
    questions.retain(|q| q.get("exam_id").and_then(Value::as_str) == Some(exam.as_str()));
    questions.sort_by_key(|q| q.get("order").and_then(Value::as_i64).unwrap_or(0));
    ok(questions)
}

async fn create(ctx: &ruang_ujian::ReqCtx) -> ApiResult {
    let id = new_id();
    let questions = match kv_all("idx:questions").await {
        Ok(v) => v,
        Err(message) => return err(500, "storage_error", &message),
    };
    let same_exam = questions
        .iter()
        .filter(|q| q.get("exam_id").and_then(Value::as_str) == Some(ctx.s("exam_id").as_str()))
        .count();
    let question = match from_body(ctx, id.clone(), same_exam as i64) {
        Ok(v) => v,
        Err(response) => return response,
    };
    if kv_get(&format!("e:{}", ctx.s("exam_id"))).await.ok().flatten().is_none() {
        return err(404, "exam_not_found", "Ujian tidak ditemukan");
    }
    if let Err(message) = kv_set(&format!("q:{}", id), &question).await {
        return err(500, "storage_error", &message);
    }
    let _ = kv_add("idx:questions", &id).await;
    created(question)
}

async fn update(ctx: &ruang_ujian::ReqCtx) -> ApiResult {
    let id = ctx.s("id");
    if id.is_empty() {
        return err(400, "missing_id", "ID soal wajib diisi");
    }
    let old = match kv_get(&format!("q:{}", id)).await {
        Ok(Some(v)) => v,
        Ok(None) => return err(404, "not_found", "Soal tidak ditemukan"),
        Err(message) => return err(500, "storage_error", &message),
    };
    let order = old.get("order").and_then(Value::as_i64).unwrap_or(0);
    let question = match from_body(ctx, id.clone(), order) {
        Ok(v) => v,
        Err(response) => return response,
    };
    if let Err(message) = kv_set(&format!("q:{}", id), &question).await {
        return err(500, "storage_error", &message);
    }
    ok(question)
}

async fn delete(ctx: &ruang_ujian::ReqCtx) -> ApiResult {
    let id = ctx.q("id");
    if id.is_empty() {
        return err(400, "missing_id", "ID soal wajib diisi");
    }
    let _ = kv_del(&format!("q:{}", id)).await;
    let _ = kv_remove("idx:questions", &id).await;
    ok(json!({ "id": id, "deleted": true }))
}

async fn bulk(ctx: &ruang_ujian::ReqCtx) -> ApiResult {
    let exam = ctx.s("exam_id");
    if kv_get(&format!("e:{}", exam)).await.ok().flatten().is_none() {
        return err(404, "exam_not_found", "Ujian tidak ditemukan");
    }
    let items = match ctx.body.get("items").and_then(Value::as_array) {
        Some(v) => v.clone(),
        None => return err(400, "missing_items", "Daftar soal wajib diisi"),
    };
    if items.len() > 200 {
        return err(400, "too_many", "Maksimal 200 soal per import");
    }
    let mut inserted = 0;
    let mut skipped = 0;
    for (index, item) in items.iter().enumerate() {
        let mut payload = item.clone();
        if payload.get("exam_id").is_none() {
            payload["exam_id"] = json!(exam);
        }
        let id = new_id();
        let fake = ruang_ujian::ReqCtx {
            method: "POST".to_string(),
            path: String::new(),
            query: std::collections::HashMap::new(),
            headers: std::collections::HashMap::new(),
            body: payload,
            ip: String::new(),
        };
        let question = match from_body(&fake, id.clone(), index as i64) {
            Ok(v) => v,
            Err(_) => {
                skipped += 1;
                continue;
            }
        };
        if let Err(_) = kv_set(&format!("q:{}", id), &question).await {
            skipped += 1;
            continue;
        }
        let _ = kv_add("idx:questions", &id).await;
        inserted += 1;
    }
    ok(json!({ "inserted": inserted, "skipped": skipped }))
}

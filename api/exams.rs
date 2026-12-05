use ruang_ujian::{
    created, err, find_by_field, kv_add, kv_all, kv_del, kv_get, kv_remove, kv_set, new_id, now_ms,
    ok, read_ctx, require_admin, ApiResult,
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
            if ctx.s("action") == "publish" {
                publish(&ctx).await
            } else {
                create(&ctx).await
            }
        }
        "PUT" => update(&ctx).await,
        "DELETE" => delete(&ctx).await,
        _ => err(405, "method_not_allowed", "Metode tidak didukung"),
    }
}

async fn list(ctx: &ruang_ujian::ReqCtx) -> ApiResult {
    let exams = match kv_all("idx:exams").await {
        Ok(v) => v,
        Err(message) => return err(500, "storage_error", &message),
    };
    let id = ctx.q("id");
    if !id.is_empty() {
        return match find_by_field(&exams, "id", &id) {
            Some(v) => ok(v),
            None => err(404, "not_found", "Ujian tidak ditemukan"),
        };
    }
    let mut sorted = exams;
    sorted.sort_by_key(|v| v.get("created_at").and_then(Value::as_i64).unwrap_or(0));
    ok(sorted)
}

fn from_body(ctx: &ruang_ujian::ReqCtx, id: String, created_at: i64, status: &str) -> Value {
    let starts = ctx.i("start_at");
    let ends = ctx.i("end_at");
    let duration = ctx.i("duration_min").clamp(1, 600);
    let count = ctx.i("question_count").clamp(0, 500);
    let pass = ctx.i("pass_score").clamp(0, 100);
    json!({
        "id": id,
        "name": ctx.s("name"),
        "code": ctx.s("code").to_uppercase(),
        "description": ctx.s("description"),
        "start_at": starts,
        "end_at": ends,
        "duration_min": duration,
        "question_count": count,
        "random_questions": ctx.b("random_questions"),
        "random_options": ctx.b("random_options"),
        "pass_score": pass,
        "result_mode": if ctx.s("result_mode").is_empty() { "skor".to_string() } else { ctx.s("result_mode") },
        "results_published": ctx.b("results_published"),
        "status": status,
        "created_at": created_at
    })
}

fn valid(exam: &Value) -> Option<ApiResult> {
    let name = exam.get("name").and_then(Value::as_str).unwrap_or("");
    if name.len() < 3 || name.len() > 120 {
        return Some(err(400, "invalid_name", "Nama ujian harus 3 sampai 120 karakter"));
    }
    let code = exam.get("code").and_then(Value::as_str).unwrap_or("");
    if code.len() < 4 || code.len() > 24 {
        return Some(err(400, "invalid_code", "Kode ujian harus 4 sampai 24 karakter"));
    }
    let ends = exam.get("end_at").and_then(Value::as_i64).unwrap_or(0);
    let starts = exam.get("start_at").and_then(Value::as_i64).unwrap_or(0);
    if starts <= 0 || ends <= starts {
        return Some(err(400, "invalid_window", "Waktu selesai harus setelah waktu mulai"));
    }
    None
}

async fn create(ctx: &ruang_ujian::ReqCtx) -> ApiResult {
    let exam = from_body(ctx, new_id(), now_ms(), "draft");
    if let Some(response) = valid(&exam) {
        return response;
    }
    let exams = match kv_all("idx:exams").await {
        Ok(v) => v,
        Err(message) => return err(500, "storage_error", &message),
    };
    if find_by_field(&exams, "code", exam["code"].as_str().unwrap()).is_some() {
        return err(409, "duplicate_code", "Kode ujian sudah dipakai");
    }
    let id = exam["id"].as_str().unwrap();
    if let Err(message) = kv_set(&format!("e:{}", id), &exam).await {
        return err(500, "storage_error", &message);
    }
    let _ = kv_add("idx:exams", id).await;
    created(exam)
}

async fn update(ctx: &ruang_ujian::ReqCtx) -> ApiResult {
    let id = ctx.s("id");
    if id.is_empty() {
        return err(400, "missing_id", "ID ujian wajib diisi");
    }
    let existing = match kv_get(&format!("e:{}", id)).await {
        Ok(Some(v)) => v,
        Ok(None) => return err(404, "not_found", "Ujian tidak ditemukan"),
        Err(message) => return err(500, "storage_error", &message),
    };
    let mut exam = from_body(
        ctx,
        id.clone(),
        existing.get("created_at").and_then(Value::as_i64).unwrap_or(now_ms()),
        existing.get("status").and_then(Value::as_str).unwrap_or("draft"),
    );
    exam["results_published"] = json!(ctx.b("results_published"));
    if let Some(response) = valid(&exam) {
        return response;
    }
    if let Err(message) = kv_set(&format!("e:{}", id), &exam).await {
        return err(500, "storage_error", &message);
    }
    ok(exam)
}

async fn publish(ctx: &ruang_ujian::ReqCtx) -> ApiResult {
    let id = ctx.s("id");
    let mut exam = match kv_get(&format!("e:{}", id)).await {
        Ok(Some(v)) => v,
        Ok(None) => return err(404, "not_found", "Ujian tidak ditemukan"),
        Err(message) => return err(500, "storage_error", &message),
    };
    exam["status"] = json!(if ctx.b("publish") { "published" } else { "draft" });
    if let Err(message) = kv_set(&format!("e:{}", id), &exam).await {
        return err(500, "storage_error", &message);
    }
    ok(exam)
}

async fn delete(ctx: &ruang_ujian::ReqCtx) -> ApiResult {
    let id = ctx.q("id");
    if id.is_empty() {
        return err(400, "missing_id", "ID ujian wajib diisi");
    }
    if kv_get(&format!("e:{}", id)).await.ok().flatten().is_none() {
        return err(404, "not_found", "Ujian tidak ditemukan");
    }
    let questions = match kv_all("idx:questions").await {
        Ok(v) => v,
        Err(message) => return err(500, "storage_error", &message),
    };
    for question in questions {
        if question.get("exam_id").and_then(Value::as_str) == Some(id.as_str()) {
            let qid = question["id"].as_str().unwrap_or("");
            let _ = kv_del(&format!("q:{}", qid)).await;
            let _ = kv_remove("idx:questions", qid).await;
        }
    }
    let _ = kv_del(&format!("e:{}", id)).await;
    let _ = kv_remove("idx:exams", &id).await;
    ok(json!({ "id": id, "deleted": true }))
}

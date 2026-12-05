use ruang_ujian::{
    csv_cell, csv_response, err, find_by_field, grade_question, json_body, kv_all, kv_get, kv_set,
    ok, read_ctx, require_admin, score_of, session_by_token, ApiResult, RawResult,
};
use serde_json::{json, Value};
use vercel_runtime::{run, service_fn, Error, Request};

#[tokio::main]
async fn main() -> Result<(), Error> {
    run(service_fn(handler)).await
}

async fn handler(req: Request) -> RawResult {
    let ctx = read_ctx(req).await;
    match ctx.method.as_str() {
        "GET" => {
            let token = ctx.q("token");
            if !token.is_empty() {
                json_body(student_result(&ctx, &token).await)
            } else if ctx.q("csv") == "1" {
                export_csv(&ctx).await
            } else {
                json_body(admin_list(&ctx).await)
            }
        }
        "POST" => json_body(grade(&ctx).await),
        _ => json_body(err(405, "method_not_allowed", "Metode tidak didukung")),
    }
}

async fn sessions_all() -> Result<Vec<Value>, ApiResult> {
    kv_all("idx:sessions")
        .await
        .map_err(|message| err(500, "storage_error", &message))
}

async fn questions_all() -> Result<Vec<Value>, ApiResult> {
    kv_all("idx:questions")
        .await
        .map_err(|message| err(500, "storage_error", &message))
}

fn percent(score: f64, maximum: f64) -> i64 {
    if maximum <= 0.0 {
        0
    } else {
        ((score / maximum) * 100.0).round() as i64
    }
}

async fn student_result(_ctx: &ruang_ujian::ReqCtx, token: &str) -> ApiResult {
    let sessions = match sessions_all().await {
        Ok(v) => v,
        Err(response) => return response,
    };
    let session = match session_by_token(&sessions, token) {
        Some(v) => v,
        None => return err(404, "session_not_found", "Sesi tidak ditemukan"),
    };
    let exam_id = session.get("exam_id").and_then(Value::as_str).unwrap_or("");
    let exam = match kv_get(&format!("e:{}", exam_id)).await {
        Ok(Some(v)) => v,
        _ => json!({}),
    };
    if session.get("submit_at").is_none() {
        return ok(json!({
            "status": "pending",
            "message": "Ujian belum selesai. Kumpulkan jawaban terlebih dahulu."
        }));
    }
    let mode = exam.get("result_mode").and_then(Value::as_str).unwrap_or("skor");
    if mode == "tertutup" && !exam.get("results_published").and_then(Value::as_bool).unwrap_or(false) {
        return ok(json!({
            "status": "menunggu",
            "message": "Hasil belum dipublikasikan oleh penguji."
        }));
    }
    let questions = match questions_all().await {
        Ok(v) => v,
        Err(response) => return response,
    };
    let order: Vec<String> = session
        .get("order")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(Value::as_str).map(str::to_string).collect())
        .unwrap_or_default();
    let answers = session.get("answers").cloned().unwrap_or(json!({}));
    let manual = session.get("manual_scores").cloned().unwrap_or(json!({}));
    let (score, maximum) = score_of(&answers, &questions, &manual);

    let mut rows = Vec::new();
    if mode == "langsung" {
        for (position, id) in order.iter().enumerate() {
            let question = match questions.iter().find(|q| q.get("id").and_then(Value::as_str) == Some(id.as_str())) {
                Some(v) => v,
                None => continue,
            };
            let answer = answers.get(id).cloned().unwrap_or(Value::Null);
            let expected = question.get("answer").cloned().unwrap_or(Value::Null);
            let automatic = grade_question(question, &answer);
            let earned = automatic.unwrap_or_else(|| manual.get(id).and_then(Value::as_f64).unwrap_or(0.0));
            let point = question.get("points").and_then(Value::as_f64).unwrap_or(1.0);
            rows.push(json!({
                "position": position + 1,
                "text": question.get("text").cloned().unwrap_or(json!("")),
                "type": question.get("type").cloned().unwrap_or(json!("single")),
                "options": question.get("options").cloned().unwrap_or(json!([])),
                "answer": answer,
                "correct_answer": expected,
                "correct": automatic,
                "earned": earned,
                "points": point,
                "explanation": question.get("explanation").cloned().unwrap_or(json!("")),
                "manual": automatic.is_none()
            }));
        }
    }

    let pass = exam.get("pass_score").and_then(Value::as_i64).unwrap_or(0);
    let pct = percent(score, maximum);
    ok(json!({
        "status": "selesai",
        "score": score,
        "max_score": maximum,
        "percent": pct,
        "passed": pct >= pass,
        "pass_score": pass,
        "detail": mode == "langsung",
        "name": session.get("name").cloned().unwrap_or(json!("")),
        "exam_name": session.get("exam_name").cloned().unwrap_or(json!("")),
        "submit_at": session.get("submit_at").cloned().unwrap_or(Value::Null),
        "rows": rows,
        "violations": session.get("events").and_then(Value::as_array).map(|a| a.len()).unwrap_or(0)
    }))
}

async fn admin_list(ctx: &ruang_ujian::ReqCtx) -> ApiResult {
    if let Err(response) = require_admin(ctx) {
        return response;
    }
    let exam = ctx.q("exam_id");
    let sessions = match sessions_all().await {
        Ok(v) => v,
        Err(response) => return response,
    };
    let users = match kv_all("idx:users").await {
        Ok(v) => v,
        Err(message) => return err(500, "storage_error", &message),
    };
    let exams = match kv_all("idx:exams").await {
        Ok(v) => v,
        Err(message) => return err(500, "storage_error", &message),
    };
    let mut rows = Vec::new();
    for session in sessions {
        if session.get("submit_at").is_none() {
            continue;
        }
        let exam_id = session.get("exam_id").and_then(Value::as_str).unwrap_or("");
        if !exam.is_empty() && exam_id != exam {
            continue;
        }
        let identifier = session.get("identifier").and_then(Value::as_str).unwrap_or("");
        let user = find_by_field(&users, "identifier", identifier)
            .or_else(|| find_by_field(&users, "id", session.get("user_id").and_then(Value::as_str).unwrap_or("")))
            .unwrap_or(json!({}));
        let exam_row = find_by_field(&exams, "id", exam_id).unwrap_or(json!({}));
        let score = session.get("score").and_then(Value::as_f64).unwrap_or(0.0);
        let maximum = session.get("max_score").and_then(Value::as_f64).unwrap_or(0.0);
        let pct = percent(score, maximum);
        let pass = exam_row.get("pass_score").and_then(Value::as_i64).unwrap_or(0);
        rows.push(json!({
            "id": session.get("id").cloned().unwrap_or(Value::Null),
            "session_id": session.get("id").cloned().unwrap_or(Value::Null),
            "name": session.get("name").cloned().unwrap_or(json!("")),
            "identifier": identifier,
            "email": user.get("email").cloned().unwrap_or(json!("")),
            "exam_id": exam_id,
            "exam_name": session.get("exam_name").cloned().unwrap_or(json!("")),
            "score": score,
            "max_score": maximum,
            "percent": pct,
            "passed": pct >= pass,
            "status": session.get("status").cloned().unwrap_or(json!("done")),
            "submit_at": session.get("submit_at").cloned().unwrap_or(Value::Null),
            "duration_sec": session.get("submit_at").and_then(Value::as_i64)
                .map(|t| (t - session.get("start_at").and_then(Value::as_i64).unwrap_or(t)) / 1000)
                .unwrap_or(0),
            "violations": session.get("events").and_then(Value::as_array).map(|a| a.len()).unwrap_or(0),
            "answers": session.get("answers").cloned().unwrap_or(json!({}))
        }));
    }
    rows.sort_by_key(|r| r.get("submit_at").and_then(Value::as_i64).unwrap_or(0));
    ok(rows)
}

async fn export_csv(ctx: &ruang_ujian::ReqCtx) -> RawResult {
    let list = admin_list(ctx).await;
    let status = list.status();
    if !status.is_success() {
        return json_body(list);
    }
    let value = list.into_body();
    let rows = value.get("data").and_then(Value::as_array).cloned().unwrap_or_default();
    let mut lines = vec![
        "Nama,Nomor Induk,Email,Ujian,Nilai,Maksimal,Persentase,Status,Waktu Selesai,Pelanggaran".to_string(),
    ];
    for row in rows {
        lines.push(
            [
                csv_cell(row.get("name").and_then(Value::as_str).unwrap_or("")),
                csv_cell(row.get("identifier").and_then(Value::as_str).unwrap_or("")),
                csv_cell(row.get("email").and_then(Value::as_str).unwrap_or("")),
                csv_cell(row.get("exam_name").and_then(Value::as_str).unwrap_or("")),
                csv_cell(&row.get("score").and_then(Value::as_f64).unwrap_or(0.0).to_string()),
                csv_cell(&row.get("max_score").and_then(Value::as_f64).unwrap_or(0.0).to_string()),
                csv_cell(&row.get("percent").and_then(Value::as_i64).unwrap_or(0).to_string()),
                csv_cell(row.get("status").and_then(Value::as_str).unwrap_or("")),
                csv_cell(row.get("submit_at").and_then(Value::as_i64).map(|t| ruang_ujian::iso(t)).unwrap_or_default().as_str()),
                csv_cell(&row.get("violations").and_then(Value::as_i64).unwrap_or(0).to_string()),
            ]
            .join(","),
        );
    }
    csv_response("hasil-ujian.csv", lines.join("\n"))
}

async fn grade(ctx: &ruang_ujian::ReqCtx) -> ApiResult {
    if let Err(response) = require_admin(ctx) {
        return response;
    }
    let session_id = ctx.s("session_id");
    let question_id = ctx.s("question_id");
    let score = ctx.i("score");
    if session_id.is_empty() || question_id.is_empty() || score < 0 {
        return err(400, "incomplete", "Sesi, soal, dan nilai wajib diisi");
    }
    let mut session = match kv_get(&format!("s:{}", session_id)).await {
        Ok(Some(v)) => v,
        Ok(None) => return err(404, "not_found", "Sesi tidak ditemukan"),
        Err(message) => return err(500, "storage_error", &message),
    };
    let note = ctx.s("note");
    session
        .as_object_mut()
        .and_then(|m| m.get_mut("manual_scores"))
        .and_then(Value::as_object_mut)
        .map(|m| m.insert(question_id.clone(), json!(score)));
    if !note.is_empty() {
        session["manual_note"] = json!(note);
    }
    let questions = match questions_all().await {
        Ok(v) => v,
        Err(response) => return response,
    };
    let answers = session.get("answers").cloned().unwrap_or(json!({}));
    let manual = session.get("manual_scores").cloned().unwrap_or(json!({}));
    let (total, maximum) = score_of(&answers, &questions, &manual);
    session["score"] = json!(total);
    session["max_score"] = json!(maximum);
    if let Err(message) = kv_set(&format!("s:{}", session_id), &session).await {
        return err(500, "storage_error", &message);
    }
    ok(json!({ "score": total, "max_score": maximum }))
}

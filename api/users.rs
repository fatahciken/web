use ruang_ujian::{
    created, err, find_by_field, kv_add, kv_all, kv_del, kv_remove, kv_set, new_id, now_ms,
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
            if ctx.s("action") == "bulk" {
                bulk(&ctx).await
            } else {
                create(&ctx).await
            }
        }
        "DELETE" => delete(&ctx).await,
        _ => err(405, "method_not_allowed", "Metode tidak didukung"),
    }
}

fn build(ctx: &ruang_ujian::ReqCtx) -> Result<Value, ApiResult> {
    let name = ctx.s("name");
    let identifier = ctx.s("identifier").to_uppercase();
    if name.len() < 2 || name.len() > 80 {
        return Err(err(400, "invalid_name", "Nama harus 2 sampai 80 karakter"));
    }
    if identifier.len() < 3 || identifier.len() > 40 {
        return Err(err(400, "invalid_identifier", "Nomor induk harus 3 sampai 40 karakter"));
    }
    Ok(json!({
        "id": new_id(),
        "name": name,
        "identifier": identifier,
        "email": ctx.s("email"),
        "created_at": now_ms()
    }))
}

async fn list(_ctx: &ruang_ujian::ReqCtx) -> ApiResult {
    let users = match kv_all("idx:users").await {
        Ok(v) => v,
        Err(message) => return err(500, "storage_error", &message),
    };
    ok(users)
}

async fn create(ctx: &ruang_ujian::ReqCtx) -> ApiResult {
    let user = match build(ctx) {
        Ok(v) => v,
        Err(response) => return response,
    };
    let users = match kv_all("idx:users").await {
        Ok(v) => v,
        Err(message) => return err(500, "storage_error", &message),
    };
    if find_by_field(&users, "identifier", user["identifier"].as_str().unwrap()).is_some() {
        return err(409, "duplicate", "Nomor induk sudah terdaftar");
    }
    let id = user["id"].as_str().unwrap();
    if let Err(message) = kv_set(&format!("u:{}", id), &user).await {
        return err(500, "storage_error", &message);
    }
    let _ = kv_add("idx:users", id).await;
    created(user)
}

async fn delete(ctx: &ruang_ujian::ReqCtx) -> ApiResult {
    let id = ctx.q("id");
    let _ = kv_del(&format!("u:{}", id)).await;
    let _ = kv_remove("idx:users", &id).await;
    ok(json!({ "id": id, "deleted": true }))
}

async fn bulk(ctx: &ruang_ujian::ReqCtx) -> ApiResult {
    let items = match ctx.body.get("items").and_then(Value::as_array) {
        Some(v) => v.clone(),
        None => return err(400, "missing_items", "Daftar peserta wajib diisi"),
    };
    let mut inserted = 0;
    let mut skipped = 0;
    for item in items {
        let fake = ruang_ujian::ReqCtx {
            method: "POST".to_string(),
            path: String::new(),
            query: std::collections::HashMap::new(),
            headers: std::collections::HashMap::new(),
            body: item,
            ip: String::new(),
        };
        let user = match build(&fake) {
            Ok(v) => v,
            Err(_) => {
                skipped += 1;
                continue;
            }
        };
        let id = user["id"].as_str().unwrap();
        if let Err(_) = kv_set(&format!("u:{}", id), &user).await {
            skipped += 1;
            continue;
        }
        let _ = kv_add("idx:users", id).await;
        inserted += 1;
    }
    ok(json!({ "inserted": inserted, "skipped": skipped }))
}

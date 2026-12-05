use ruang_ujian::{
    err, kv_get, kv_set, ok, read_ctx, require_admin, verify, ApiResult,
};
use serde_json::{json, Value};
use vercel_runtime::{run, service_fn, Error, Request};

#[tokio::main]
async fn main() -> Result<(), Error> {
    run(service_fn(handler)).await
}

fn defaults() -> Value {
    json!({
        "app_name": "Ruang Ujian",
        "welcome_message": "Masukkan kode ujian dan identitas Anda untuk mulai.",
        "support_contact": "",
        "violation_limit": 8,
        "show_countdown": true
    })
}

async fn load() -> Result<Value, ApiResult> {
    let mut cfg = defaults();
    match kv_get("cfg:main").await {
        Ok(Some(saved)) => {
            if let Some(map) = saved.as_object() {
                for (key, value) in map {
                    cfg.as_object_mut().map(|m| m.insert(key.clone(), value.clone()));
                }
            }
            Ok(cfg)
        }
        Ok(None) => Ok(cfg),
        Err(message) => Err(err(500, "storage_error", &message)),
    }
}

async fn handler(req: Request) -> ApiResult {
    let ctx = read_ctx(req).await;
    match ctx.method.as_str() {
        "GET" => {
            let cfg = match load().await {
                Ok(v) => v,
                Err(response) => return response,
            };
            let is_admin = ctx
                .token()
                .and_then(|t| verify(&t))
                .and_then(|claims| claims.get("role").and_then(Value::as_str).map(str::to_string))
                .as_deref()
                == Some("admin");
            if is_admin {
                return ok(cfg);
            }
            ok(json!({
                "app_name": cfg.get("app_name").cloned().unwrap_or(json!("Ruang Ujian")),
                "welcome_message": cfg.get("welcome_message").cloned().unwrap_or(json!("")),
                "support_contact": cfg.get("support_contact").cloned().unwrap_or(json!(""))
            }))
        }
        "PUT" => {
            if let Err(response) = require_admin(&ctx) {
                return response;
            }
            let mut cfg = match load().await {
                Ok(v) => v,
                Err(response) => return response,
            };
            let app_name = ctx.s("app_name");
            if app_name.len() < 2 || app_name.len() > 60 {
                return err(400, "invalid_name", "Nama aplikasi harus 2 sampai 60 karakter");
            }
            let limit = ctx.i("violation_limit").clamp(1, 100);
            cfg["app_name"] = json!(app_name);
            cfg["welcome_message"] = json!(ctx.s("welcome_message"));
            cfg["support_contact"] = json!(ctx.s("support_contact"));
            cfg["violation_limit"] = json!(limit);
            cfg["show_countdown"] = json!(ctx.b("show_countdown"));
            if let Err(message) = kv_set("cfg:main", &cfg).await {
                return err(500, "storage_error", &message);
            }
            ok(cfg)
        }
        _ => err(405, "method_not_allowed", "Metode tidak didukung"),
    }
}

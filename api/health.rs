use ruang_ujian::{json, now_ms, ok, ApiResult};
use vercel_runtime::{run, service_fn, Error, Request};

#[tokio::main]
async fn main() -> Result<(), Error> {
    run(service_fn(handler)).await
}

async fn handler(_req: Request) -> ApiResult {
    ok(json!({
        "status": "hidup",
        "versi": "1.0.0",
        "waktu_server": now_ms()
    }))
}

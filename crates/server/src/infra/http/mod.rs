//! HTTP 适配层：按职责拆分 GET/POST 路由组，`lib.rs` 只保留服务启动与分发控制器。
pub(crate) mod get;
pub(crate) mod routes_ai;
pub(crate) mod routes_core;
pub(crate) mod routes_logs;
pub(crate) mod routes_perf;
pub(crate) mod routes_workshop;

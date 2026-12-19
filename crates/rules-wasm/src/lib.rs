//! Small owned-buffer ABI. No generated JS bindings and no network calls during sampling.
use serde_json::{json, Value};
#[no_mangle]
pub extern "C" fn rules_alloc(len: usize) -> *mut u8 {
    let b = vec![0u8; len].into_boxed_slice();
    Box::into_raw(b) as *mut u8
}
/// Caller releases precisely the allocation returned by rules_alloc or rules_call.
#[no_mangle]
/// # Safety
/// The pointer and length must identify a live allocation returned by this module.
pub unsafe extern "C" fn rules_free(ptr: *mut u8, len: usize) {
    if !ptr.is_null() {
        drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len)));
    }
}
#[no_mangle]
/// # Safety
/// The input buffer must be readable for len bytes and remain live until return.
pub unsafe extern "C" fn rules_call(ptr: *const u8, len: usize) -> u64 {
    let response = if len > 8_000_000 {
        json!({"ok":false,"error":"规则请求过大"})
    } else {
        match serde_json::from_slice::<Value>(std::slice::from_raw_parts(ptr, len)) {
            Ok(v) => match moworkshop_kernel::rules::dispatch(&v) {
                Ok(value) => json!({"ok":true,"value":value}),
                Err(error) => json!({"ok":false,"error":error}),
            },
            Err(e) => json!({"ok":false,"error":e.to_string()}),
        }
    };
    let bytes = serde_json::to_vec(&response).unwrap().into_boxed_slice();
    let length = bytes.len();
    let out = Box::into_raw(bytes) as *mut u8;
    ((length as u64) << 32) | (out as u64)
}

#[no_mangle]
pub extern "C" fn rules_ease(index: usize, p: f64) -> f64 {
    moworkshop_kernel::rules::ease_index(index, p)
}

// 逐帧热路径仅传数值，不分配 JSON 或时长相关的数组。
use moworkshop_kernel::formulas;
#[no_mangle]
pub extern "C" fn rules_echo_ease(index: usize, progress: f64) -> f64 {
    formulas::ease(formulas::by_index(index), progress)
}
#[no_mangle]
pub extern "C" fn rules_echo_sample(index: usize, begin: f64, end: f64, dur: usize, frame: usize) -> f64 {
    formulas::sample(formulas::by_index(index), begin, end, dur, frame)
}
#[no_mangle]
pub extern "C" fn rules_echo_alpha(mode: usize, cut: usize, index: usize, total: usize, dur: usize, frame: usize) -> f64 {
    moworkshop_kernel::rules::echo_alpha(mode, cut, index, total, dur, frame)
}

//! Unit tests for Spine format detection, legacy JSON, binary .skel, atlas, and Base64.

use super::*;
use serde_json::json;

fn put_varint(out: &mut Vec<u8>, val: i32, opt_pos: bool) {
    let mut v = if opt_pos {
        val as u32
    } else {
        ((val << 1) ^ (val >> 31)) as u32
    };
    loop {
        let mut b = (v & 0x7f) as u8;
        v >>= 7;
        if v != 0 {
            b |= 0x80;
        }
        out.push(b);
        if v == 0 {
            break;
        }
    }
}

fn put_str(out: &mut Vec<u8>, s: Option<&str>) {
    match s {
        None => put_varint(out, 0, true),
        Some("") => put_varint(out, 1, true),
        Some(text) => {
            put_varint(out, (text.len() + 1) as i32, true);
            out.extend_from_slice(text.as_bytes());
        }
    }
}

fn build_skel(ver: &str) -> Vec<u8> {
    let min: u32 = ver.split('.').nth(1).unwrap().parse().unwrap();
    let is_35 = min >= 5;
    let is_36 = min >= 6;
    let mut out = Vec::new();
    put_str(&mut out, Some("hash1234"));
    put_str(&mut out, Some(ver));
    out.extend_from_slice(&64.0f32.to_be_bytes());
    out.extend_from_slice(&96.0f32.to_be_bytes());
    out.push(1); // nonessential
    if is_35 {
        out.extend_from_slice(&30.0f32.to_be_bytes());
    }
    put_str(&mut out, Some("./images/"));
    // 1 bone
    put_varint(&mut out, 1, true);
    put_str(&mut out, Some("root"));
    for v in [0.0f32, 0.0, 0.0, 1.0, 1.0, 0.0, 0.0, 0.0] {
        out.extend_from_slice(&v.to_be_bytes());
    }
    if is_35 {
        put_varint(&mut out, 0, true);
    } else {
        out.push(1);
        out.push(1);
    }
    out.extend_from_slice(&0x9b9b_9bffu32.to_be_bytes());
    // 1 slot
    put_varint(&mut out, 1, true);
    put_str(&mut out, Some("躯干"));
    put_varint(&mut out, 0, true);
    out.extend_from_slice(&0xffff_ffffu32.to_be_bytes());
    if is_36 {
        out.extend_from_slice(&(-1i32).to_be_bytes());
    }
    put_str(&mut out, Some("figure"));
    put_varint(&mut out, 0, true);
    // 0 ik / transform / path
    put_varint(&mut out, 0, true);
    put_varint(&mut out, 0, true);
    put_varint(&mut out, 0, true);
    // default skin
    put_varint(&mut out, 1, true);
    put_varint(&mut out, 0, true);
    put_varint(&mut out, if is_36 { 2 } else { 1 }, true);
    put_str(&mut out, Some("figure"));
    put_str(&mut out, None);
    out.push(0); // region
    put_str(&mut out, None);
    for v in [0.0f32, 0.0, 0.0, 1.0, 1.0, 64.0, 96.0] {
        out.extend_from_slice(&v.to_be_bytes());
    }
    out.extend_from_slice(&0xffff_ffffu32.to_be_bytes());
    if is_36 {
        put_str(&mut out, Some("pt"));
        put_str(&mut out, None);
        out.push(5); // point
        for v in [0.0f32, 10.0, 20.0] {
            out.extend_from_slice(&v.to_be_bytes());
        }
        out.extend_from_slice(&0x00ff_00ffu32.to_be_bytes());
    }
    put_varint(&mut out, 0, true); // extra skins
    // 1 event
    put_varint(&mut out, 1, true);
    put_str(&mut out, Some("step"));
    put_varint(&mut out, -3, false);
    out.extend_from_slice(&0.5f32.to_be_bytes());
    put_str(&mut out, Some("ok"));
    // 1 animation
    put_varint(&mut out, 1, true);
    put_str(&mut out, Some("idle"));
    put_varint(&mut out, 1, true);
    put_varint(&mut out, 0, true);
    put_varint(&mut out, if is_36 { 2 } else { 1 }, true);
    out.push(1);
    put_varint(&mut out, 2, true);
    out.extend_from_slice(&0.0f32.to_be_bytes());
    out.extend_from_slice(&0xffff_ffffu32.to_be_bytes());
    out.push(2);
    for v in [0.25f32, 0.0, 0.75, 1.0, 1.0] {
        out.extend_from_slice(&v.to_be_bytes());
    }
    out.extend_from_slice(&0xffcc_88ffu32.to_be_bytes());
    if is_36 {
        out.push(2);
        put_varint(&mut out, 1, true);
        out.extend_from_slice(&0.0f32.to_be_bytes());
        out.extend_from_slice(&0xffff_ffffu32.to_be_bytes());
        out.extend_from_slice(&0x0011_2233u32.to_be_bytes());
    }
    // bone timeline
    put_varint(&mut out, 1, true);
    put_varint(&mut out, 0, true);
    put_varint(&mut out, 1, true);
    out.push(0);
    put_varint(&mut out, 2, true);
    out.extend_from_slice(&0.0f32.to_be_bytes());
    out.extend_from_slice(&0.0f32.to_be_bytes());
    out.push(1);
    out.extend_from_slice(&1.0f32.to_be_bytes());
    out.extend_from_slice(&25.0f32.to_be_bytes());
    // 0 ik/tc/pc/deform
    for _ in 0..4 {
        put_varint(&mut out, 0, true);
    }
    // draw order + event
    put_varint(&mut out, 1, true);
    out.extend_from_slice(&0.0f32.to_be_bytes());
    put_varint(&mut out, 0, true);
    put_varint(&mut out, 1, true);
    out.extend_from_slice(&0.5f32.to_be_bytes());
    put_varint(&mut out, 0, true);
    put_varint(&mut out, 7, false);
    out.extend_from_slice(&1.25f32.to_be_bytes());
    out.push(1);
    put_str(&mut out, Some("go"));
    out
}

#[test]
fn detect_version_4x_3x_and_reject_payload() {
    let mut h4 = vec![0u8; 16];
    h4[0] = b'{';
    h4[8] = 7;
    h4[9..15].copy_from_slice(b"4.2.22");
    assert_eq!(detect_version_bytes(&h4).unwrap(), "4.2.22");

    let s36 = build_skel("3.6.53");
    assert_eq!(detect_version_bytes(&s36).unwrap(), "3.6.53");

    let mut wrong = vec![0u8; 96];
    wrong[20..30].copy_from_slice(b"fake4.2.22");
    assert!(detect_version_bytes(&wrong).is_err());
}

#[test]
fn normalize_legacy_json_21_and_36_and_3875() {
    let j21 = json!({
        "bones": [{ "name": "root", "flipX": true }, { "name": "arm", "parent": "root", "inheritRotation": false, "inheritScale": false }],
        "slots": [{ "name": "body", "bone": "arm", "attachment": "fig" }],
        "skins": { "default": { "body": { "fig": { "type": "skinnedmesh" } } } },
        "animations": { "idle": { "bones": { "root": { "rotate": [{ "time": 0, "angle": 0, "curve": [0.25, 0, 0.75, 1] }] }, "arm": { "flipX": [{ "time": 0.5, "x": true }] } }, "ffd": {} } }
    });
    let r21 = normalize_json(&j21, None).unwrap();
    assert_eq!(r21["converted"], true);
    assert_eq!(r21["version"], "2.1.27");
    assert_eq!(r21["json"]["skeleton"]["spine"], "3.8.99");
    assert_eq!(r21["json"]["bones"][0]["scaleX"], -1.0);
    assert_eq!(r21["json"]["bones"][1]["transform"], "onlyTranslation");
    assert_eq!(r21["json"]["skins"][0]["attachments"]["body"]["fig"]["type"], "mesh");
    assert_eq!(r21["json"]["animations"]["idle"]["bones"]["root"]["rotate"][0]["c4"], 1.0);
    assert_eq!(r21["json"]["animations"]["idle"]["bones"]["arm"]["scale"][0]["x"], -1.0);
    assert!(r21["json"]["animations"]["idle"].get("deform").is_some());

    let j3875 = json!({ "skeleton": { "spine": "3.8.75" }, "bones": [{ "name": "root" }], "slots": [{ "name": "b", "bone": "root" }], "animations": { "a": { "slots": { "b": { "twoColor": [{ "time": 0, "light": "ffffffff", "dark": "112233ff" }] } } } } });
    let r3875 = normalize_json(&j3875, None).unwrap();
    assert_eq!(r3875["converted"], true);
    assert_eq!(r3875["json"]["slots"][0]["dark"], "000000");
    assert_eq!(
        r3875["json"]["animations"]["a"]["slots"]["b"]["twoColor"][0]["dark"],
        "112233"
    );
}

#[test]
fn decode_skel_34_35_36_and_reject_truncated() {
    for ver in ["3.4.02", "3.5.51", "3.6.53"] {
        let bytes = build_skel(ver);
        let res = decode_legacy_skel(&bytes, ver).unwrap();
        assert_eq!(res["version"], ver);
        assert_eq!(res["converted"], true);
        assert_eq!(res["json"]["events"]["step"]["int"], -3);
        assert_eq!(res["json"]["animations"]["idle"]["events"][0]["int"], 7);
        assert_eq!(
            res["json"]["animations"]["idle"]["bones"]["root"]["rotate"][0]["curve"],
            "stepped"
        );
        if ver == "3.6.53" {
            assert_eq!(res["json"]["slots"][0]["dark"], "000000");
            assert_eq!(
                res["json"]["skins"][0]["attachments"]["躯干"]["pt"]["type"],
                "point"
            );
        }
    }
    let trunc = &build_skel("3.6.53")[..12];
    assert!(decode_legacy_skel(trunc, "3.6.53").is_err());
    assert!(decode_legacy_skel(&build_skel("3.6.53"), "4.1.0").is_err());
}

#[test]
fn atlas_detection_pages_and_4x_normalization() {
    let a4 = "\u{feff}tex\\body.png\nsize: 64,96\npma: true\nscale: 1\nfilter: Linear,Linear\nfigure\n  bounds: 1,2,64,96\n  offsets: 3,4,70,100\n  rotate: 90\n";
    assert!(looks_like_atlas(a4));
    assert!(!looks_like_atlas("hello world\nnot an atlas\nline three"));
    let pages = parse_atlas_pages(a4).unwrap();
    assert_eq!(pages[0]["name"], "tex/body.png");
    assert_eq!(pages[0]["pma"], true);
    assert_eq!(pages[0]["hasPmaFlag"], true);
    let norm = normalize_atlas_for_3x(a4);
    assert!(norm.contains("xy: 1, 2"));
    assert!(norm.contains("size: 64, 96"));
    assert!(norm.contains("offset: 3, 4"));
    assert!(norm.contains("orig: 70, 100"));
    assert!(norm.contains("rotate: 90"));
    assert!(!norm.contains("pma:"));
    assert!(parse_atlas_pages("a.png\nsize: 1,1\n\na.png\nsize: 1,1\n").is_err());
}

#[test]
fn base64_roundtrip_and_errors() {
    assert_eq!(decode_base64("SEVMTE8=").unwrap(), b"HELLO");
    assert_eq!(decode_base64("Zm9v\n YmFy").unwrap(), b"foobar");
    assert!(decode_base64("ABC").is_err());
    assert!(decode_base64("@@@=").is_err());
}

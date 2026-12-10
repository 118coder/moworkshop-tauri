use std::path::PathBuf;
fn main() {
    let args: Vec<String> = std::env::args().collect();
    let get = |name: &str| args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).cloned();
    let port: u16 = get("--port").and_then(|s| s.parse().ok()).unwrap_or(8787);
    let root = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
    let frontend = get("--frontend").map(PathBuf::from).unwrap_or_else(|| root.join("frontend"));
    let projects = get("--projects").map(PathBuf::from).unwrap_or_else(|| root.join("projects"));
    let open = get("--open").map(PathBuf::from).or_else(|| {
        let p = PathBuf::from("D:/跑团/无限开拓地带/工程/无限开拓地带 .rgpj");
        if p.exists() { Some(p) } else { None }
    });
    moworkshop_server::run_with_open(port, frontend, projects, open);
}

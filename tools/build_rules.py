"""Build the shared browser rules with installed tools and cached dependencies only."""
import argparse
import os
from pathlib import Path
import shutil
import subprocess
ROOT=Path(__file__).resolve().parents[1]
def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--target-dir',type=Path,default=Path(ROOT.anchor)/'mw-build'/'rules-target')
    parser.add_argument('--online',action='store_true',help='For cloud CI with dependency installation explicitly allowed')
    options=parser.parse_args()
    cargo=shutil.which('cargo') or str(Path.home()/'.cargo/bin/cargo.exe')
    target=options.target_dir.resolve()
    env={**os.environ,'CARGO_TARGET_DIR':str(target)}
    subprocess.run([cargo,'build',*([] if options.online else ['--offline']),'--locked','--release','--target','wasm32-unknown-unknown','-p','moworkshop-rules-wasm'],cwd=ROOT,env=env,check=True)
    source=target/'wasm32-unknown-unknown/release/moworkshop_rules_wasm.wasm'
    shutil.copy2(source,ROOT/'frontend/assets/moworkshop-rules.wasm')
    print('Built browser rules',ROOT/'frontend/assets/moworkshop-rules.wasm')
if __name__=='__main__':main()

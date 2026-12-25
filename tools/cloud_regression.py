"""Run the portable regression suites on isolated Windows runners, not private projects.

Each group uses the exact executables + browser core produced by the same commit.
An individual failure must not prevent the other checks from producing evidence.
"""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
import time
from contextlib import contextmanager
from urllib.request import urlopen

from check import free_port, list_skins

ROOT = Path(__file__).resolve().parents[1]
CLI = ROOT/'target/release/moworkshop.exe'
SERVER = ROOT/'target/release/moworkshop-server.exe'
PY = [sys.executable, '-B', '-u']
REPORT = ROOT/'qa-report'


@contextmanager
def launch(server=SERVER, frontend=ROOT/'frontend', name='qa-projects'):
    base = f'http://127.0.0.1:{free_port()}'
    cmd = [server, '--port', base.rsplit(':', 1)[1], '--frontend', frontend, '--projects', ROOT/'.build-tmp'/name]
    with subprocess.Popen(cmd, creationflags=subprocess.CREATE_NO_WINDOW) as child:
        try:
            for _ in range(100):
                try:
                    with urlopen(base+'/api/health', timeout=2) as r:
                        if json.load(r)['ok']:
                            break
                except OSError:
                    time.sleep(.15)
            else:
                raise RuntimeError('server not ready')
            yield base
        finally:
            child.terminate()
            child.wait(timeout=10)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('group', choices=['editor', 'stage', 'cli', 'parity', 'ui', 'bench', 'audit-echo', 'audit-macos', 'audit-studio'])
    group = ap.parse_args().group
    assert CLI.is_file() and SERVER.is_file()
    REPORT.mkdir(exist_ok=True)
    (ROOT/'.build-tmp').mkdir(exist_ok=True)
    os.environ.update(MW_TEST_FRONTEND=str(ROOT/'frontend'), MW_TEST_SERVER=str(SERVER),
                      MW_CLI=str(CLI), PYTHONUTF8='1', PYTHONDONTWRITEBYTECODE='1')
    rows = []

    def check(*cmd, timeout=480):
        name = ' '.join(str(s) for s in cmd[1:] if s not in ['-B', '-u'])
        print('::group::'+name, flush=True)
        t0 = time.monotonic()
        try:
            result = subprocess.run(cmd, cwd=ROOT, timeout=timeout)
            code = result.returncode
        except subprocess.TimeoutExpired:
            code = -1
        print('::endgroup::', flush=True)
        rows.append(dict(test=name, code=code, sec=round(time.monotonic()-t0, 2)))
        print('PASS' if code == 0 else '::error::FAIL', name, rows[-1]['sec'], flush=True)
        (REPORT/f'{group}.json').write_text(json.dumps(rows, ensure_ascii=False, indent=2), 'utf-8')

    def tests(names, *args):
        for item in names.split():
            check(*PY, f'tools/test_{item}.py', *args)

    if group == 'editor':
        tests('editor_enhancements editor_ux editor_fixes editor_scroll_gap editor_round8 editor_round9 echo_layer_order workspace_views editor_polish editor_round10 round30 round31 round34 fixed_preview echo_scale_and_ipw long_text_ui media_kind_badges gif_continuous spine spine_compat editor_round11 editor_round12 editor_round13 editor_round14 editor_round15 editor_round16 editor_round17 round45_ui_ae round46_ui_interactive round47_stage_ae round56_stage_ae_cleanup round57_stage_ae round58_stage_home round60_stage_ae_complete demo020_smoke round62_stage_station_ae_entry')
    elif group == 'stage':
        tests('richtext_rules_ui stage_coordinates bubble_echo_parity stage_editing free_workspace drag_gpu scene_ui')
        with launch() as url:
            os.environ['MW_RULES_URL'] = url
            check('node', 'tools/test_kernel_rules.mjs')
    elif group == 'cli':
        tests('headless smart relink dubbing', CLI)
        tests('rgpj_copy', SERVER.parent)
        check(*PY, 'tools/test_movie.py', CLI, ROOT/'frontend', timeout=900)
    elif group == 'parity':
        tests('parity_text_prefs')
        for script in ('verify_lock', 'run_cases', 'run_keyframes'):
            check(*PY, f'tools/parity/{script}.py')
        with launch() as url:
            check(*PY, 'tools/parity/ui_blink.py', '--base', url)
    elif group == 'ui':
        with launch() as url:
            check(*PY, 'tools/ui_test.py', '--base', url)
            check(*PY, 'tools/ui_skin/ui_a11y.py', '--base', url)
            assert set(dict(list_skins())) == {'echo', 'macos', 'studio'}, 'Add a matrix job for any new skin'
    elif group.startswith('audit-'):
        skin = group.removeprefix('audit-')
        with launch() as url:
            for theme in dict(list_skins())[skin]:
                check(*PY, 'tools/ui_skin/ui_audit.py', '--live', '--base', url, '--skin', skin,
                      '--theme', theme, '--json', str(REPORT/f'audit-{skin}-{theme}.json'))
    elif group == 'bench':
        baseline = ROOT / 'baseline'
        old_server = baseline / SERVER.name
        if not old_server.is_file():
            old_server = baseline / SERVER.relative_to(ROOT)
        assert old_server.is_file() and (baseline/'frontend/assets/moworkshop-rules.wasm').is_file()
        with launch() as url, launch(old_server, baseline/'frontend', 'baseline-projects') as old:
            check(*PY, 'tools/test_preview_realtime.py', '--old', old, '--new', url, '--out', REPORT, timeout=800)
    if not rows or any(r['code'] for r in rows):
        raise SystemExit('Failed: ' + ', '.join(r['test'] for r in rows if r['code']))


if __name__ == '__main__':
    main()

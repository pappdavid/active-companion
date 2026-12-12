"""Build hosted SSE and offline scripted replay pages."""
import json
import shutil
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from companion import config
from companion.replay import render_demo, replay_events, scenario_paths, stream_data


def demo_data(build: str) -> dict:
    scenarios = []
    for path in scenario_paths().values():
        scenario = json.loads(path.read_text())
        scenarios.append({'name': scenario['name'], 'events': list(replay_events(scenario)),
                          'gold': scenario['gold']})
    return {'build': build, 'scenarios': scenarios}


def build_demo(out: Path, build: str) -> None:
    out.mkdir(parents=True, exist_ok=True)
    shutil.copytree(config.ROOT / 'demo' / 'assets', out / 'assets', dirs_exist_ok=True)
    (out / 'index.html').write_text(render_demo(stream_data(build)))
    (out / 'offline.html').write_text(render_demo(demo_data(build)))
    (out / 'release.json').write_text(json.dumps({'commit': build, 'mode': 'scripted-sse-replay', 'inference': False}))


if __name__ == '__main__':
    build = subprocess.check_output(
        ['git', 'log', '-1', '--format=%H', '--', '.', ':(exclude)demo-dist/**'],
        cwd=config.ROOT, text=True,
    ).strip()
    out = config.ROOT / 'demo-dist'
    build_demo(out, build)
    print(f'Built SSE and offline replay pages in {out} from {build}.')

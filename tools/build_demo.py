"""Build a static, inference-free replay from the actual retrieval pipeline."""
import json
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from companion import config
from companion.replay import render_demo, replay_events, scenario_paths


def demo_data(build: str) -> dict:
    scenarios = []
    for path in scenario_paths().values():
        scenario = json.loads(path.read_text())
        scenarios.append({'name': scenario['name'], 'events': list(replay_events(scenario)),
                          'gold': scenario['gold']})
    return {'build': build, 'scenarios': scenarios}


if __name__ == '__main__':
    build = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=config.ROOT, text=True).strip()
    out = config.ROOT / 'demo-dist'
    out.mkdir(exist_ok=True)
    (out / 'index.html').write_text(render_demo(demo_data(build)))
    (out / 'release.json').write_text(json.dumps({'commit': build, 'mode': 'scripted-retrieval-replay', 'inference': False}))
    print(f'Built {out} from {build}; no inference calls.')

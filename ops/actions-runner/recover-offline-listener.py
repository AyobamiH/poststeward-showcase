#!/usr/bin/env python3
"""Recover a stuck JIT listener only when GitHub reports it offline and no worker runs.

Never restart on API failure, during active work, or in the first 10 minutes.
"""
import json
from pathlib import Path
import runpy
import subprocess
import time

# The adjacent file resolves to the canonical code both in Git and on the host.
registry = runpy.run_path(str(Path(__file__).resolve().with_name('cleanup-stale-runners.py')))['registry']
PREFIX = 'poststeward-showcase-web-'
MIN_AGE = 600

def run(*cmd, timeout=25):
    # Retry read-only GitHub API calls, never restart commands or effects.
    read_only = len(cmd) >= 2 and cmd[0:2] == ('gh', 'api')
    for attempt in range(3 if read_only else 1):
        try:
            return subprocess.run(cmd, text=True, capture_output=True, timeout=timeout, check=True).stdout
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
            if not read_only or attempt == 2:
                raise
            time.sleep(attempt + 1)


def container_state():
    """Missing JIT containers are transient; never restart on an uncertain state."""
    try:
        return json.loads(run('docker', 'inspect', 'poststeward-showcase-job',
                              '--format', '{{json .State}}'))
    except subprocess.CalledProcessError:
        # Docker inspect can fail while a JIT container is being removed.
        # An absent container is not proof that its listener may be restarted.
        print('JIT container absent or inaccessible; no restart')
        return None


def has_worker():
    # ps comm never exposes runner JIT configuration or environment.
    processes = run('docker', 'exec', 'poststeward-showcase-job', 'ps', '-eo', 'comm')
    return any('Runner.Worker' in line or 'RunnerWorker' in line for line in processes.splitlines())

def active_registration():
    data = registry(lambda path: json.loads(run('gh', 'api', path)))
    return any(r['name'].startswith(PREFIX) and (r['status'] == 'online' or r['busy'])
               for r in data['runners'])


def main():
    if active_registration():
        print('online or busy runner exists; no restart')
        return
    state = container_state()
    if state is None or not state.get('Running'):
        print('no running JIT container; no restart')
        return
    started = state['StartedAt']
    from datetime import datetime, timezone
    age = (datetime.now(timezone.utc) - datetime.fromisoformat(started.replace('Z', '+00:00'))).total_seconds()
    if age < MIN_AGE:
        print('listener younger than 10 minutes; no restart')
        return
    if has_worker():
        print('worker executing; no restart')
        return
    time.sleep(2)
    # Pagination can take seconds. Recheck the container and worker afterwards.
    if active_registration():
        print('online or busy runner appeared; no restart')
        return
    current = container_state()
    if not current or not current.get('Running') or current.get('StartedAt') != started:
        print('JIT container disappeared or changed during check; no restart')
        return
    if has_worker():
        print('worker started during check; no restart')
        return
    print('offline idle JIT listener >10m; restarting dedicated service', flush=True)
    run('systemctl', '--user', 'restart', 'poststeward-showcase-runner.service', timeout=35)

if __name__ == '__main__':
    main()

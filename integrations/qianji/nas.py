"""Import a QianJi XLSX into the existing Docker service over SSH. Preview by default."""
import argparse
import json
from pathlib import Path
import re
import shlex
import subprocess
from xlsx import convert


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('xlsx', type=Path)
    parser.add_argument('--host', default='zspace-nas', help='SSH host alias')
    parser.add_argument('--container', default='calends-calends-1')
    parser.add_argument('--apply', action='store_true', help='Insert only new IDs after a backup, skipping all changed IDs')
    parser.add_argument('--accept-change', action='append', default=[], metavar='ID',
                        help='Also apply a specific changed source ID. Repeat for multiple changes. Requires --apply and --rev.')
    parser.add_argument('--rev', type=int, help='Require this ledger revision from the preview')
    parser.add_argument('--no-sudo', action='store_true', help='The SSH account has access to Docker')
    args = parser.parse_args()
    if not re.fullmatch(r'[a-zA-Z0-9][\w.@-]*', args.host) or not re.fullmatch(r'[a-zA-Z0-9][\w.-]*', args.container):
        parser.error('Invalid host or container name')
    if args.accept_change and (not args.apply or args.rev is None):
        parser.error('Corrections require --apply and --rev from the preview')
    payload = convert(args.xlsx)
    if args.rev is not None:
        payload['expectedRev'] = args.rev
    if args.accept_change:
        payload['accepted'] = [s if s.startswith('qianji-') else 'qianji-' + s for s in args.accept_change]
    data = json.dumps(payload, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    # SSH pipes the normalized data to a private file. Keep sudo prompts on a separate TTY.
    with subprocess.Popen(['ssh', '-T', args.host, 'umask 077; f=$(mktemp /tmp/qianji.XXXXXXXXXX) || exit 1; '
                           'if cat > "$f"; then echo "$f"; else rm -f -- "$f"; exit 1; fi'],
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE) as upload:
        path = upload.communicate(data)[0].decode().strip()
        if upload.returncode or not re.fullmatch(r'/tmp/qianji\.[a-zA-Z0-9]{10}', path):
            raise SystemExit('SSH upload failed')
    try:
        mode = 'apply' if args.apply else 'preview'
        docker = ('' if args.no_sudo else 'sudo ') + 'docker exec -i ' + args.container
        subprocess.run(['ssh', '-tt', args.host, docker + ' node /app/docker/qianji.mjs ' + mode + ' < ' + shlex.quote(path)], check=True)
    finally:
        subprocess.run(['ssh', '-T', args.host, 'rm -f -- ' + shlex.quote(path)], check=True)


if __name__ == '__main__':
    main()

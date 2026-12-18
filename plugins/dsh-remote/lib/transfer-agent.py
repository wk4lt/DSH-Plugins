"""One SSH exec channel per workspace. Use only the Python standard library."""
import gzip
import json
import os
import re
import shutil
import stat
import sys
import tarfile
import uuid

source = sys.stdin.buffer
sink = sys.stdout.buffer
flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
os.chdir(sys.argv[1])
config = json.loads(source.readline())
limit = config['limit']


def components(name):
    parts = name.split('/')
    if not name or '\\' in name or any(p in ('', '.', '..') for p in parts):
        raise ValueError('invalid entry ' + repr(name))
    return parts


def directory(parts, create=False):
    fd = os.open('.', flags)
    try:
        for part in parts:
            if create:
                try:
                    os.mkdir(part, dir_fd=fd)
                except FileExistsError:
                    pass
            child = os.open(part, flags, dir_fd=fd)
            os.close(fd)
            fd = child
        return fd
    except BaseException:
        os.close(fd)
        raise


def send():
    filters = [re.compile(rule) for rule in config['exclude']]
    entries = []
    dirs = ['']
    n = size = skipped = special = 0
    for parent in dirs:
        fd = directory(components(parent) if parent else [])
        try:
            for name in os.listdir(fd):
                rel = parent + '/' + name if parent else name
                if any(rule.search(rel) for rule in filters):
                    continue
                components(rel)
                st = os.stat(name, dir_fd=fd, follow_symlinks=False)
                if stat.S_ISDIR(st.st_mode):
                    dirs.append(rel)
                elif stat.S_ISREG(st.st_mode):
                    if limit and st.st_size > limit:
                        skipped += 1
                        continue
                    n += 1
                    size += st.st_size
                else:
                    # Never open links, FIFOs, sockets or devices in a directory pull.
                    special += 1
                    continue
                entries.append((rel, st))
        finally:
            os.close(fd)
    sink.write((json.dumps(dict(total=n, totalBytes=size, skippedLarge=skipped, skippedSpecial=special))+'\n').encode())
    sink.flush()
    with gzip.GzipFile(fileobj=sink, mode='wb', compresslevel=1) as zipped:
        with tarfile.open(fileobj=zipped, mode='w|', bufsize=65536) as tar:
            for rel, st in entries:
                info = tarfile.TarInfo(rel)
                info.mtime = int(st.st_mtime)
                info.mode = st.st_mode & 0o777
                if stat.S_ISDIR(st.st_mode):
                    info.type = tarfile.DIRTYPE
                    tar.addfile(info)
                    continue
                parts = components(rel)
                parent = directory(parts[:-1])
                try:
                    fd = os.open(parts[-1], os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=parent)
                    with os.fdopen(fd, 'rb') as f:
                        current = os.fstat(fd)
                        if not stat.S_ISREG(current.st_mode) or current.st_size != st.st_size:
                            raise ValueError('source changed: ' + rel)
                        info.size = current.st_size
                        tar.addfile(info, f)
                finally:
                    os.close(parent)


def receive_file(tar, entry, parent, name):
    try:
        st = os.stat(name, dir_fd=parent, follow_symlinks=False)
        if not stat.S_ISREG(st.st_mode):
            raise ValueError('target is not a regular file: ' + entry.name)
        mode = st.st_mode & 0o777
    except FileNotFoundError:
        mode = None
    temp = '.dsh-remote-upload-' + uuid.uuid4().hex + '.tmp'
    fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600, dir_fd=parent)
    try:
        with os.fdopen(fd, 'wb') as f:
            shutil.copyfileobj(tar.extractfile(entry), f, 131072)
            if f.tell() != entry.size:
                raise IOError('short entry: ' + entry.name)
            f.flush()
            os.fchmod(f.fileno(), mode if mode is not None else entry.mode & 0o755)
        os.replace(temp, name, src_dir_fd=parent, dst_dir_fd=parent)
    finally:
        try:
            os.unlink(temp, dir_fd=parent)
        except FileNotFoundError:
            pass


def receive():
    n = size = 0
    with gzip.GzipFile(fileobj=source, mode='rb') as zipped:
        with tarfile.open(fileobj=zipped, mode='r|', bufsize=65536) as tar:
            for entry in tar:
                parts = components(entry.name)
                if entry.isdir():
                    os.close(directory(parts, True))
                    continue
                if not entry.isreg() or entry.size < 0 or (limit and entry.size > limit):
                    raise ValueError('invalid entry: ' + entry.name)
                parent = directory(parts[:-1], True)
                try:
                    receive_file(tar, entry, parent, parts[-1])
                finally:
                    os.close(parent)
                n += 1
                size += entry.size
        while zipped.read(65536):
            pass
    sink.write(json.dumps(dict(total=n, totalBytes=size)).encode())


try:
    if config['upload']:
        receive()
    else:
        send()
except Exception as error:
    print('transfer: ' + str(error), file=sys.stderr)
    sys.exit(1)

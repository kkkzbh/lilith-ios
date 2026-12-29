import re, sys

def seconds(t):
    total = 0.0
    for part in t.split(":"):
        total = total * 60 + float(part)
    return total

samples = {}
for line in open(sys.argv[2]):
    at, pid, cpu, name = line.split(None, 3)
    samples.setdefault((pid, name.strip().rsplit("/", 1)[-1]), []).append((int(at), seconds(cpu)))
marks = re.findall(r"@@ (\d) (\w+) (start|end) (\d+)", open(sys.argv[1]).read())
for (n, mode, _, a), (_, _, _, b) in zip(marks[::2], marks[1::2]):
    a, b = int(a), int(b)
    used = {}
    for key, points in samples.items():
        before = [c for t, c in points if t <= a]
        after = [c for t, c in points if t >= b]
        if before and after:
            used[key] = after[0] - before[-1]
    print(f"{sys.argv[3]:7} round {n} {mode:6} {b - a:6} ms ", {f"{k[1]}": round(v, 2) for k, v in used.items()})

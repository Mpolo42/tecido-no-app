"""Local, supervised pixel segmentation benchmark. No network, database or app writes."""
import argparse
from collections import Counter, defaultdict
from datetime import date
from hashlib import sha256
from io import BytesIO
import json
import math
from pathlib import Path
import re

import numpy as np
from PIL import Image, ImageOps

FEATURES = ["r", "g", "b", "rn", "gn", "red", "radius", "bias"]
SPLITS = ("treino", "validacao", "teste")
FIELDS = {"imagem", "sha256", "paciente", "lesao", "visita", "data", "conjunto",
          "largura", "altura", "contorno", "aprovacoes"}
ROOT = Path(__file__).resolve().parents[2]
L2 = 0.001
SAMPLES = 192
# Search order resolves ties in favour of a threshold near 0.5.
THRESHOLDS = (0.50, 0.55, 0.45, 0.60, 0.40, 0.65, 0.35, 0.70, 0.30)


def check(ok, message="Registro inválido ou ambíguo."):
    if not ok:
        raise ValueError(message)


def outside_git(path):
    path = Path(path).resolve()
    check(not path.is_relative_to(ROOT) and
          not any((p / ".git").exists() for p in (path, *path.parents)),
          "Use caminhos fora de qualquer repositório Git.")
    return path


def unique_keys(pairs):
    result = dict(pairs)
    check(len(result) == len(pairs), "Chave JSON repetida.")
    return result


def code(value, prefix):
    size = "{2,5}" if prefix == "R" else "{4,8}"
    check(isinstance(value, str) and re.fullmatch(prefix + "[0-9]" + size, value),
          "Código de pesquisa inválido.")
    return int(value[1:])  # P0001 and P00001 refer to the same person.


def turn(a, b, c):
    d = (b[0]-a[0])*(c[1]-a[1]) - (b[1]-a[1])*(c[0]-a[0])
    return 0 if abs(d) <= 1e-8 else (1 if d > 0 else -1)


def intersects(a, b, c, d):
    # Closed segments. Contacts between non-adjacent edges are ambiguous.
    for i in (0, 1):
        if max(min(a[i], b[i]), min(c[i], d[i])) > min(max(a[i], b[i]), max(c[i], d[i])):
            return False
    return turn(a, b, c) * turn(a, b, d) <= 0 and turn(c, d, a) * turn(c, d, b) <= 0


def polygon(row):
    width, height = row["largura"], row["altura"]
    check(all(type(d) is int and 1 <= d <= 40000000 for d in (width, height)))
    check(width * height <= 40_000_000)
    raw = row["contorno"]
    check(type(raw) is list and 3 <= len(raw) <= 256)
    points = []
    for point in raw:
        check(type(point) is dict and point.keys() == {"x", "y"})
        x, y = point["x"], point["y"]
        check(all(type(n) in (float, int) for n in (x, y)))
        check(0 <= x <= width and 0 <= y <= height)
        points.append((x, y))
    if points[-1] == points[0]:
        points.pop()
    n = len(points)
    check(len(set(points)) == n and n >= 3)
    area2 = 0
    for i, a in enumerate(points):
        prev, b = points[i-1], points[(i+1) % n]
        if turn(prev, a, b) == 0:
            check(sum((prev[k]-a[k])*(b[k]-a[k]) for k in (0, 1)) <= 0)
        for j in range(i+2, n):
            if i == 0 and j == n-1:
                continue
            check(not intersects(a, b, points[j], points[(j+1) % n]), "Contorno cruzado.")
        area2 += a[0]*b[1] - a[1]*b[0]
    check(abs(area2) >= 8, "Contorno sem área suficiente.")
    return points


def raster(row, width, height):
    """Even-odd fill at pixel centres, half-open on the right and bottom."""
    mask = np.zeros((height, width), dtype=bool)
    crossings = [[] for _ in range(height)]
    pts = [(x*width/row["largura"], y*height/row["altura"]) for x, y in row["points"]]
    for (x, y), (u, v) in zip(pts, pts[1:]+pts[:1]):
        if v == y:
            continue
        for j in range(math.ceil(min(y, v)-0.5), math.ceil(max(y, v)-0.5)):
            crossings[j].append(math.ceil(x + (j+0.5-y)*(u-x)/(v-y) - 0.5))
    for j, xs in enumerate(crossings):
        xs.sort()
        check(len(xs) % 2 == 0)
        for left, right in zip(xs[::2], xs[1::2]):
            mask[j, left:right] = True
    check(4 <= mask.sum() <= mask.size-4, "Máscara sem região ou fundo suficiente.")
    return mask


def load_rows(manifest):
    manifest = outside_git(manifest)
    groups = {split: [] for split in SPLITS}
    patients, lesions, visits, seen = {}, {}, {}, set()
    with manifest.open(encoding="utf-8-sig") as handle:
        for line in handle:
            check(0 < len(line) < 65536)
            row = json.loads(line, object_pairs_hook=unique_keys)
            check(type(row) is dict and row.keys() == FIELDS)
            split = row["conjunto"]
            check(split in SPLITS)
            iid = code(row["imagem"], "I")
            pid = code(row["paciente"], "P")
            lid = code(row["lesao"], "L")
            vid = code(row["visita"], "V")
            check(iid not in seen, "Código de foto repetido.")
            seen.add(iid)
            check(patients.setdefault(pid, split) == split, "Paciente em conjuntos diferentes.")
            check(lesions.setdefault(lid, pid) == pid, "Vínculo da lesão inconsistente.")
            day = date.fromisoformat(row["data"])
            check(day.isoformat() == row["data"] and date(1900, 1, 1) <= day <= date.today())
            key = (pid, lid, day)
            check(visits.setdefault(vid, key) == key, "Vínculo ou data de visita inconsistente.")
            reviewers = row["aprovacoes"]
            check(type(reviewers) is list and len(reviewers) == 2)
            ids = set()
            for approval in reviewers:
                check(type(approval) is dict and approval.keys() == {"revisor", "aprovado", "independente"})
                check(approval["aprovado"] is True and approval["independente"] is True)
                ids.add(code(approval["revisor"], "R"))
            check(len(ids) == 2, "Aprovações sem dois revisores distintos.")
            check(re.fullmatch("[0-9a-f]{64}", row["sha256"]))
            paths = [manifest.parent / (row["imagem"] + ext) for ext in (".jpg", ".jpeg", ".png")]
            files = [path for path in paths if path.is_file()]
            check(len(files) == 1 and files[0].resolve().parent == manifest.parent,
                  "Origem da imagem ausente ou ambígua.")
            row.update(points=polygon(row), path=files[0], pid=pid, iid=iid)
            groups[split].append(row)
    check(all(groups.values()), "Inclua pacientes distintos em treino, validação e teste.")
    for rows in groups.values():
        rows.sort(key=lambda row: row["iid"])
    return groups


def decode(row):
    check(row["path"].stat().st_size <= 60*1024*1024)
    data = row["path"].read_bytes()
    check(sha256(data).hexdigest() == row["sha256"], "Arquivo alterado após anotação.")
    with Image.open(BytesIO(data), formats=("JPEG", "PNG")) as im:
        check(im.width*im.height <= 40_000_000 and getattr(im, "n_frames", 1) == 1)
        check(im.mode == "RGB" and "transparency" not in im.info)
        im = ImageOps.exif_transpose(im)
        check(im.size == (row["largura"], row["altura"]), "Dimensões incompatíveis com o contorno.")
        # Ignore metadata for duplicate detection, keeping dimensions in the fingerprint.
        digest = sha256(str(im.size).encode("ascii") + im.tobytes()).digest()
        factor = min(1, 800 / max(im.size))
        w, h = [math.floor(dim*factor+0.5) for dim in im.size]
        check(min(w, h) >= 160, "Resolução incompatível com o aplicativo.")
        small = im.resize((w, h), Image.Resampling.BILINEAR)
    return np.asarray(small), raster(row, w, h), digest


def features(image, idx):
    """Features on zero-based flattened pixel indices. Same order as FEATURES."""
    h, w = image.shape[:2]
    y, x = np.divmod(idx, w)
    r, g, b = image.reshape(-1, 3)[idx].astype(np.float64).T
    den = np.maximum(1, r+g+b)
    radius = np.hypot(x+0.5-w/2, y+0.5-h/2) / min(w, h)
    return np.column_stack((r/255, g/255, b/255, r/den, g/den, r/255-g/255, radius, np.ones_like(r)))


def training_data(rows):
    xs, ys, mass = [], [], []
    counts = Counter(row["pid"] for row in rows)
    for row in rows:
        rgb, mask, _ = decode(row)
        rng = np.random.default_rng(row["iid"])
        for label in (False, True):
            indices = np.flatnonzero(mask.ravel() == label)
            indices = rng.choice(indices, min(SAMPLES, indices.size), replace=False)
            xs.append(features(rgb, indices))
            ys.append(np.full(len(indices), float(label)))
            # Equal mass per patient, per image within patient, then per class.
            mass.append(np.full(len(indices), 0.5 / (len(counts)*counts[row["pid"]]*len(indices))))
    return np.vstack(xs), np.concatenate(ys), np.concatenate(mass)


def fit(x, y, weight):
    """Newton iterations, L2 except for the explicit bias, with backtracking."""
    penalty = L2 * np.diag([1.]*(len(FEATURES)-1) + [0.])
    coef = np.zeros(len(FEATURES))

    def loss(b):
        z = x @ b
        return weight @ (np.logaddexp(0, z) - z*y) + 0.5 * b @ penalty @ b

    for _ in range(60):
        p = 1 / (1 + np.exp(-np.clip(x @ coef, -60, 60)))
        grad = x.T @ (weight * (p-y)) + penalty @ coef
        if np.linalg.norm(grad) < 1e-9:
            check(np.isfinite(coef).all())
            return coef
        hessian = (x.T * (weight*p*(1-p))) @ x + penalty
        direction = np.linalg.solve(hessian, grad)
        step, current = 1., loss(coef)
        while loss(coef-step*direction) > current and step > 1e-8:
            step *= 0.5
        coef -= step*direction
    raise ValueError("O ajuste não convergiu.")


def overlap(pred, truth):
    hit = np.count_nonzero(pred & truth)
    total = np.count_nonzero(pred) + np.count_nonzero(truth)
    return 2*hit/total, hit/(total-hit)


def evaluate(rows, weights, thresholds):
    # No individual codes or scores leave this function.
    by_threshold = {t: defaultdict(list) for t in thresholds}
    for row in rows:
        rgb, mask, _ = decode(row)
        truth = mask.ravel()
        scores = np.empty(mask.size)
        for start in range(0, mask.size, 32768):
            idx = np.arange(start, min(mask.size, start+32768))
            scores[idx] = features(rgb, idx) @ weights
        for threshold, by_patient in by_threshold.items():
            pred = scores >= threshold
            by_patient[row["pid"]].append((*overlap(pred, truth), not pred.any()))

    def mean_scores(values):
        dice, iou = np.mean(np.asarray(values)[:, :2], axis=0)
        return {"dice": float(dice), "iou": float(iou)}

    def summary(by_patient):
        photographs = [v for batch in by_patient.values() for v in batch]
        return {"fotos": len(photographs), "pacientes": len(by_patient),
                "sem_mascara": sum(int(v[2]) for v in photographs),
                "media_fotos": mean_scores(photographs),
                "media_pacientes": mean_scores([np.mean(batch, axis=0) for batch in by_patient.values()])}
    return {t: summary(group) for t, group in by_threshold.items()}


def train(manifest, final=False):
    groups = load_rows(manifest)
    # Check identity and label integrity before fitting. Held-out labels and scores
    # are never used for estimating parameters or selecting the threshold.
    unique, normalized = set(), set()
    for batch in groups.values():
        for row in batch:
            rgb, _, digest = decode(row)
            reduced = sha256(str(rgb.shape).encode("ascii") + rgb.tobytes()).digest()
            check(digest not in unique and reduced not in normalized,
                  "Mesmos pixels em mais de uma imagem.")
            unique.add(digest)
            normalized.add(reduced)
    coef = fit(*training_data(groups["treino"]))
    logits = [math.log(p/(1-p)) for p in THRESHOLDS]
    validation = evaluate(groups["validacao"], coef, logits)
    best = max(logits, key=lambda t: validation[t]["media_pacientes"]["dice"])
    coef[-1] -= best  # Final rule on raw features is dot(weights, features) >= 0.
    report = {
        "uso": "pesquisa local de segmentação de pixels",
        "treino": {"fotos": len(groups["treino"]), "pacientes": len({r["pid"] for r in groups["treino"]})},
        "l2": L2, "amostras_por_classe_por_foto": SAMPLES,
        "limiar_antes_do_ajuste": THRESHOLDS[logits.index(best)],
        "validacao": validation[best], "teste": None,
    }
    if final:
        report["teste"] = evaluate(groups["teste"], coef, [0.])[0.]
    return {"version": 1, "features": FEATURES.copy(), "weights": coef.tolist()}, report


def export(manifest, output, final=False):
    output = outside_git(output)
    check(not output.exists(), "Escolha um diretório de saída novo.")
    model, report = train(manifest, final)
    output.mkdir(parents=True, mode=0o700)
    for name, obj in (("relatorio", report), ("modelo", model)):
        with (output / (name + ".json")).open("x", encoding="utf-8") as handle:
            json.dump(obj, handle, allow_nan=False, ensure_ascii=False, indent=2)
            handle.write("\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifesto", type=Path)
    parser.add_argument("saida", type=Path)
    parser.add_argument("--avaliar-teste", action="store_true")
    args = parser.parse_args()
    try:
        export(args.manifesto, args.saida, args.avaliar_teste)
    except Exception:
        # Exception text can contain raw values, filenames and row contents.
        parser.exit(1, "Treino interrompido. Confira arquivos, revisão, geometrias e separação dos grupos.\n")
    print("Concluído. Consulte modelo.json e relatorio.json no diretório de saída.")

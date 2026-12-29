"""Only synthetic geometric scenes in a temporary directory."""
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
import json
import unittest
from unittest.mock import patch

import numpy as np
from PIL import Image

import train


def synthetic(folder, index, split):
    # Shift the object and vary background so images have distinct pixels.
    width = height = 180
    x, y = 32 + index, 53
    image = np.full((height, width, 3), [29+index, 140, 190], dtype=np.uint8)
    image[y:y+64, x:x+64] = [190, 32+index, 27]
    iid = f"I{index:04d}"
    path = folder / (iid+".png")
    Image.fromarray(image).save(path)
    return {
        "imagem": iid, "sha256": sha256(path.read_bytes()).hexdigest(),
        "largura": width, "altura": height, "paciente": f"P{index:04d}",
        "lesao": f"L{index:04d}", "visita": f"V{index:04d}",
        "data": "2026-01-01", "conjunto": split,
        "aprovacoes": [{"revisor": reviewer, "aprovado": True, "independente": True}
                       for reviewer in ("R01", "R02")],
        "contorno": [{"x": x+dx, "y": y+dy} for dx, dy in [(0, 0), (64, 0), (64, 64), (0, 64)]],
    }


class Benchmark(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.folder = Path(temporary.name)
        self.rows = [synthetic(self.folder, i, split) for i, split in enumerate(train.SPLITS, 1)]

    def manifest(self):
        path = self.folder / "manifest.jsonl"
        path.write_text("".join(json.dumps(v)+"\n" for v in self.rows), encoding="utf8")
        return path

    def test_features_raw_pixels(self):
        rgb = np.array([[[255, 51, 0], [0, 0, 0]]], dtype=np.uint8)
        result = train.features(rgb, np.array([0, 1]))
        np.testing.assert_allclose(result, [[1, .2, 0, 5/6, 1/6, .8, .5, 1],
                                            [0, 0, 0, 0, 0, 0, .5, 1]])
        self.assertEqual(train.overlap(np.array([False, True]), np.array([True, True])), (2/3, 1/2))

    def test_export_deterministic_with_aggregates_only(self):
        output = self.folder / "out"
        train.export(self.manifest(), output, final=True)
        model = json.loads((output/"modelo.json").read_text(encoding="utf8"))
        metrics = json.loads((output/"relatorio.json").read_text(encoding="utf8"))
        self.assertEqual(list(model), ["version", "features", "weights"])
        self.assertEqual(model["features"], ["r", "g", "b", "rn", "gn", "red", "radius", "bias"])
        self.assertEqual(len(model["weights"]), 8)
        self.assertEqual(metrics["teste"]["media_pacientes"], {"dice": 1., "iou": 1.})
        self.assertEqual(metrics["teste"]["sem_mascara"], 0)
        self.rows.reverse()
        self.assertEqual(train.train(self.manifest(), final=True), (model, metrics))
        body = json.dumps([model, metrics])
        for row in self.rows:
            for key in ("imagem", "paciente", "visita", "lesao", "data", "sha256"):
                self.assertNotIn(row[key], body)
        with self.assertRaises(ValueError):
            train.export(self.manifest(), output, final=True)

    def test_test_held_out_by_default_and_excluded_from_fitting(self):
        with patch.object(train, "evaluate", wraps=train.evaluate) as spy:
            original, report = train.train(self.manifest())
            self.assertEqual(spy.call_count, 1)
            self.assertEqual(spy.call_args.args[0][0]["conjunto"], "validacao")
            self.assertIsNone(report["teste"])
        for point in self.rows[-1]["contorno"]:
            point["x"] += 66
        model, updated = train.train(self.manifest(), final=True)
        self.assertEqual(model, original)
        self.assertEqual(report["validacao"], updated["validacao"])
        self.assertEqual(updated["teste"]["media_fotos"]["dice"], 0)

    def test_equal_mass_per_patient(self):
        self.rows.append(synthetic(self.folder, 4, "treino"))
        self.rows[-1]["paciente"] = "P0001"
        self.rows.append(synthetic(self.folder, 5, "treino"))
        groups = train.load_rows(self.manifest())
        _, _, weights = train.training_data(groups["treino"])
        sums = weights.reshape(3, -1).sum(axis=1)
        np.testing.assert_allclose(sums, [.25, .25, .50])

    def test_aggregation_per_patient_and_per_photo(self):
        self.rows.append(synthetic(self.folder, 4, "teste"))
        self.rows[-1]["paciente"] = "P0003"
        self.rows.append(synthetic(self.folder, 5, "teste"))
        for point in self.rows[-1]["contorno"]:
            point["x"] += 66
        _, report = train.train(self.manifest(), final=True)
        self.assertEqual(report["teste"]["media_fotos"]["dice"], 2/3)
        self.assertEqual(report["teste"]["media_pacientes"]["dice"], .5)

    def test_leaks_and_ambiguous_metadata(self):
        original = self.rows[2]
        for changes in [{"paciente": "P00001"}, {"lesao": "L00001"}, {"visita": "V00001"},
                        {"data": "2026-02-30"}, {"imagem": "../I0001"}, {"imagem": "I00001"},
                        {"nome": "nao permitido"}, {"conjunto": "treino"}, {"largura": True}]:
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                self.rows[2] = {**original, **changes}
                train.load_rows(self.manifest())

    def test_reviewers_and_unapproved_labels(self):
        second = self.rows[0]["aprovacoes"][1]
        for changes in [{"revisor": "R001"}, {"aprovado": 1}, {"independente": False}, {"aprovado": False}]:
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                self.rows[0]["aprovacoes"][1] = {**second, **changes}
                train.load_rows(self.manifest())

    def test_intersections_ambiguity_and_borders(self):
        row = self.rows[0]
        for xy in [[(0, 0), (70, 70), (0, 60), (50, 0)], [(1, 2), (5, 6), (1, 2), (8, 9)],
                   [(0, 0), (23, 0), (12, 0), (12, 40)], [(0, 0), (20, 0), (30, 181)],
                   [(0, 0), (1, 0), (1, 1)], [(0, 0), (30, 0), (float("nan"), 80)]]:
            with self.subTest(xy=xy), self.assertRaises(ValueError):
                train.polygon({**row, "contorno": [{"x": x, "y": y} for x, y in xy]})
        row["points"] = train.polygon(row)
        self.assertEqual(train.raster(row, 90, 90).sum(), 32*32)

    def test_reencoded_duplicate_blocked_before_fit(self):
        target = self.folder / "I0003.png"
        with Image.open(self.folder / "I0001.png") as im:
            im.save(target, compress_level=0)
        self.rows[-1]["sha256"] = sha256(target.read_bytes()).hexdigest()
        self.assertNotEqual(self.rows[0]["sha256"], self.rows[-1]["sha256"])
        with patch.object(train, "fit") as fit, self.assertRaisesRegex(ValueError, "Mesmos pixels"):
            train.train(self.manifest())
        fit.assert_not_called()

    def test_bad_digest_and_dimensions(self):
        self.rows[-1]["altura"] += 1
        with self.assertRaisesRegex(ValueError, "Dimensões"):
            train.train(self.manifest())
        self.rows[-1]["sha256"] = "0"*64
        with self.assertRaisesRegex(ValueError, "alterado"):
            train.train(self.manifest())

    def test_resized_identical_pixels_and_empty_results(self):
        row = self.rows[-1]
        with Image.open(self.folder / "I0001.png") as img:
            # Both final model inputs are 800 x 800 despite different sources.
            target = self.folder / "I0003.png"
            row.update(largura=800, altura=800)
            larger = img.resize((1600, 1600), Image.Resampling.NEAREST)
            larger.save(self.folder / "I0001.png")
            larger.resize((800, 800), Image.Resampling.BILINEAR).save(target)
            row["sha256"] = sha256(target.read_bytes()).hexdigest()
            self.rows[0].update(largura=1600, altura=1600,
                                sha256=sha256((self.folder / "I0001.png").read_bytes()).hexdigest())
        with self.assertRaisesRegex(ValueError, "Mesmos pixels"):
            train.train(self.manifest())
        batch = train.load_rows(self.manifest())["validacao"]
        metrics = train.evaluate(batch, np.zeros(8), [1.])[1.]
        self.assertEqual(metrics["sem_mascara"], 1)
        self.assertEqual(metrics["media_fotos"], {"dice": 0., "iou": 0.})

    def test_git_and_duplicate_keys(self):
        with self.assertRaisesRegex(ValueError, "Git"):
            train.export(self.manifest(), train.ROOT / "research" / "results")
        (self.folder / ".git").mkdir()
        with self.assertRaisesRegex(ValueError, "Git"):
            train.load_rows(self.manifest())
        with self.assertRaisesRegex(ValueError, "repetida"):
            train.unique_keys([("x", 1), ("x", 2)])


if __name__ == "__main__":
    unittest.main()

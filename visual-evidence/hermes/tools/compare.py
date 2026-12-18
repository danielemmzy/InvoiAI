"""Whole-frame comparison. Never resizes, crops, masks or stretches a frame."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
from PIL import Image, ImageChops, ImageStat

ROOT = Path(__file__).resolve().parents[1]


def compare(record_path: Path) -> dict:
    record = json.loads(record_path.read_text())
    reference_path = ROOT / record["reference"]
    assert hashlib.sha256(reference_path.read_bytes()).hexdigest() == record["reference_sha256"], "Reference bytes changed"
    reference = Image.open(reference_path).convert("RGB")
    application = Image.open(ROOT / record["application"]).convert("RGB")
    assert application.size == reference.size, (record["screen_id"], application.size, reference.size)
    width, height = reference.size
    output = ROOT / "comparisons" / record["screen_id"]
    output.mkdir(parents=True, exist_ok=True)
    pair = Image.new("RGB", (width * 2, height))
    pair.paste(reference, (0, 0))
    pair.paste(application, (width, 0))
    pair.save(output / "side-by-side.png")
    Image.blend(reference, application, 0.5).save(output / "overlay.png")
    difference = ImageChops.difference(reference, application)
    difference.save(output / "pixel-difference.png")
    channel_max = ImageChops.lighter(ImageChops.lighter(*difference.split()[:2]), difference.split()[2])
    histogram = channel_max.histogram()
    count = width * height
    record["comparison"] = {
        "method": "whole-frame RGB absolute difference; no normalization, registration, cropping, resizing or masks",
        "image_dimensions": [width, height],
        "side_by_side_dimensions": [width * 2, height],
        "mean_absolute_channel_difference": round(sum(ImageStat.Stat(difference).mean) / 3, 4),
        "percent_pixels_any_channel_difference_over_24": round(sum(histogram[25:]) * 100 / count, 4),
        "side_by_side": f"comparisons/{record['screen_id']}/side-by-side.png",
        "overlay": f"comparisons/{record['screen_id']}/overlay.png",
        "pixel_difference": f"comparisons/{record['screen_id']}/pixel-difference.png",
    }
    record["application_sha256"] = hashlib.sha256((ROOT / record["application"]).read_bytes()).hexdigest()
    record_path.write_text(json.dumps(record, indent=2) + "\n")
    return record


def main() -> None:
    records = [compare(path) for path in sorted((ROOT / "records").glob("*.json"))]
    register_path = ROOT / "register.json"
    register = json.loads(register_path.read_text())
    by_id = {record["screen_id"]: record for record in records}
    for screen in register["screens"]:
        record = by_id.get(screen["screen_id"])
        if record:
            screen.update({
                "implementation_status": "partial-functional-batch-01",
                "visual_status": "open-visual-differences",
                "functional_status": "fixture-backed-browser-evidence-only",
                "source_commit": record["source_commit"],
                "evidence": [f"records/{screen['screen_id']}.json", record["application"], record["comparison"]["side_by_side"]],
                "open_discrepancies": record["open_discrepancies"],
            })
    assert len(register["screens"]) == register["object_count"] == 75
    assert len({screen["title"] for screen in register["screens"]}) == register["distinct_title_count"] == 74
    register["evidence_count"] = len(records)
    register["visually_accepted_count"] = 0
    register_path.write_text(json.dumps(register, indent=2) + "\n")
    print(json.dumps({"captured_and_compared": len(records), "visually_accepted": 0, "screens": [
        {"id": record["screen_id"], **record["comparison"]} for record in records
    ]}, indent=2))


if __name__ == "__main__":
    main()

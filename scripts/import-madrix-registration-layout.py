import argparse
import json
from pathlib import Path
import re
import xml.etree.ElementTree as ET


ROOT = Path(__file__).resolve().parents[1]
SEAT_NAME = re.compile(r"([A-H]\d+)-([A-Z]+)-(\d+)")


def read_layout(source):
    patch = ET.parse(source).getroot().find("patch")
    if patch is None:
        raise ValueError("No MADRIX patch found")
    matrix = patch.find(".//matrix_size")
    if matrix is None or matrix.attrib["z"] != "1":
        raise ValueError("Expected a single-layer MADRIX matrix")
    width, height = (int(matrix.attrib[axis]) for axis in ("x", "y"))
    zones = {}
    tickets = set()
    positions = set()

    for settings in patch.findall("fixture_list/fixture/fixture_settings"):
        name = settings.find("display_name_user").attrib["value"]
        ticket = SEAT_NAME.fullmatch(name)
        if ticket is None or name in tickets:
            raise ValueError(f"Invalid or duplicate seat: {name}")
        area, row, number = ticket.groups()
        position = settings.find("position").attrib
        # MADRIX shows one-based coordinates while the file stores zero-based ones.
        x, y = (int(position[axis]) + 1 for axis in ("x", "y"))
        if (x, y) in positions or not (
            1 <= x <= width and 1 <= y <= height and position["z"] == "0"
        ):
            raise ValueError(f"Invalid or overlapping position for {name}: {position}")
        tickets.add(name)
        positions.add((x, y))
        zones.setdefault(area, []).append([row, int(number), x, y])

    if (len(zones), len(tickets)) != (59, 10178):
        raise ValueError(f"Expected 59 zones and 10,178 seats, got {len(zones)} and {len(tickets)}")
    # The aisle through the center is the largest vertical gap in the patch.
    rows = sorted({y for _, y in positions})
    before, after = max(zip(rows, rows[1:]), key=lambda pair: pair[1] - pair[0])
    return {"width": width, "height": height, "runwayY": (before + after) / 2, "zones": zones}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Export seat coordinates from the saved BETWEEN MY LIPS MADRIX patch")
    parser.add_argument("source", type=Path, nargs="?", default=ROOT / "deliverables/madrix/PP-KRIT-BETWEEN-MY-LIPS.mpx")
    parser.add_argument("output", type=Path, nargs="?", default=ROOT / "frontend/src/data/madrix-registration-layout.json")
    args = parser.parse_args()
    layout = read_layout(args.source)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(layout, separators=(",", ":")) + "\n", encoding="utf-8")

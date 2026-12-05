"""Build a reviewable source ZIP; deliberately excludes .env and generated caches."""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
import hashlib

root = Path(__file__).resolve().parent.parent
output = root / "deliverables" / "seat-collab-react-rust-2026-11-25.zip"
directories = ["frontend", "backend", "dist", "legacy-node", "scripts", "tests", "nginx", ".github"]
files = ["package.json", "package-lock.json", "tsconfig.json", "vite.config.mts", "README.md", "HANDOFF.md",
         "Dockerfile", "compose.yaml", ".dockerignore", ".env.example", ".gitignore",
         "start.ps1", "ecosystem.config.cjs"]
files.extend(p.name for p in root.glob("seat_7_zones_*.json"))
files.append("test.json")
excluded = {"target", "node_modules", ".git", "__pycache__", ".claude", "deliverables"}
output.parent.mkdir(exist_ok=True)
with ZipFile(output, "w", ZIP_DEFLATED, compresslevel=6) as archive:
    for relative in files:
        source = root / relative
        if source.is_file():
            archive.write(source, "seat-collab/" + relative)
    for directory in directories:
        for source in sorted((root / directory).rglob("*")):
            relative = source.relative_to(root)
            if not source.is_file() or source.is_symlink() or any(p in excluded for p in relative.parts):
                continue
            if source.name.startswith(".env") or source.suffix in {".log", ".pyc"}:
                continue
            archive.write(source, "seat-collab/" + relative.as_posix())
with ZipFile(output) as archive:
    names = archive.namelist()
    assert not any(Path(n).name == ".env" for n in names)
    assert not any("/target/" in n or "/node_modules/" in n for n in names)
    assert "seat-collab/backend/src/main.rs" in names
    assert "seat-collab/dist/index.html" in names
    assert archive.testzip() is None
print(f"Created {output.name}: {output.stat().st_size:,} bytes; {len(names)} files; ZIP integrity passed")
manifest = []
for source in sorted(output.parent.iterdir()):
    if source.is_file() and source.suffix in {".zip", ".json", ".sql", ".png", ".pdf"}:
        digest = hashlib.sha256(source.read_bytes()).hexdigest()
        manifest.append(f"{digest}  {source.name}")
(output.parent / "SHA256SUMS.txt").write_text("\n".join(manifest) + "\n", encoding="utf-8")

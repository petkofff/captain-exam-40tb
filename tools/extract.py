#!/usr/bin/env python3
"""Extract the captain's exam questions from the official PDF.

Usage:
    .venv/bin/python tools/extract.py Vyprosi_40BT_14012016.pdf site

Writes:
    <out>/data/questions.js   window.QUESTIONS = [...]
    <out>/img/q<N>.png        picture for question N
    <out>/img/q<N>_<k>.png    picture inside answer k (0..3) of question N

The PDF is an Excel export: a fixed grid  № | question | А | Б | В | Г.
The correct answer is the one printed in blue.
"""
import io
import json
import re
import sys
from pathlib import Path

import pymupdf
from PIL import Image

# Column boundaries (PDF points) – identical on every page of the PDF.
COLS = [18, 42, 299, 497.5, 691, 880, 1068]
ZOOM = 3  # render pictures at 216 dpi (≈ native resolution of the embedded images)


def col_of(x):
    for i in range(len(COLS) - 1):
        if COLS[i] - 1 <= x < COLS[i + 1] - 1:
            return i
    return None


def is_blue(color):
    r, g, b = (color >> 16) & 255, (color >> 8) & 255, color & 255
    return b > 150 and r < 100  # #0000FF and the light blue #00B0F0 (Q538)


def row_lines(page):
    """Y positions of the horizontal grid lines on a page."""
    ys = set()
    for d in page.get_drawings():
        for it in d["items"]:
            if it[0] == "l":
                p1, p2 = it[1], it[2]
                if abs(p1.y - p2.y) < 0.5 and abs(p1.x - p2.x) > 5:
                    ys.add(p1.y)
            elif it[0] == "re":
                r = it[1]
                if r.height < 2 and r.width > 5:
                    ys.add(r.y0)
    merged = []
    for y in sorted(ys):
        if not merged or y - merged[-1] > 2:
            merged.append(y)
    return merged


def join_lines(lines):
    """Join the wrapped lines of one Excel cell into a single string."""
    out = ""
    for ln in lines:
        ln = re.sub(r"\s+", " ", ln).strip()
        if not ln:
            continue
        if not out:
            out = ln
        elif re.search(r"[^\W\d_]-$", out):  # word wrapped after a hyphen: "най-" + "близо"
            out += ln
        else:
            out += " " + ln
    return out.strip()


def save_picture(page, rect, path):
    pix = page.get_pixmap(matrix=pymupdf.Matrix(ZOOM, ZOOM), clip=rect, alpha=False)
    img = Image.open(io.BytesIO(pix.tobytes("png")))
    img = img.convert("P", palette=Image.ADAPTIVE, colors=128) if len(img.getcolors(1 << 16) or []) <= 128 else img
    img.save(path, optimize=True)


def main(pdf_path, out_dir):
    out = Path(out_dir)
    (out / "data").mkdir(parents=True, exist_ok=True)
    (out / "img").mkdir(parents=True, exist_ok=True)
    for old in (out / "img").glob("q*.png"):
        old.unlink()

    doc = pymupdf.open(pdf_path)
    questions, problems = [], []

    for page in doc:
        ys = row_lines(page)
        images = [pymupdf.Rect(i["bbox"]) for i in page.get_image_info()]
        lines = []  # (col, y_center, x0, text, correct)
        for b in page.get_text("dict")["blocks"]:
            for l in b.get("lines", []):
                for s in l["spans"]:
                    if not s["text"].strip():
                        continue
                    x0, y0, x1, y1 = s["bbox"]
                    c = col_of(x0)
                    if c is not None:
                        lines.append((c, (y0 + y1) / 2, x0, s["text"], is_blue(s["color"])))

        for top, bottom in zip(ys, ys[1:]):
            cells = [[] for _ in range(6)]
            blue = [False] * 6
            for c, yc, x0, text, correct in lines:
                if top <= yc < bottom:
                    cells[c].append((yc, x0, text))
                    blue[c] |= correct
            num = "".join(t for _, _, t in cells[0]).strip()
            if not num.isdigit():
                continue
            n = int(num)

            def cell_text(c):
                # group spans into visual lines (same y), then join the lines
                spans = sorted(cells[c])
                vis, last_y = [], None
                for yc, x0, t in spans:
                    if last_y is None or abs(yc - last_y) > 3:
                        vis.append(t)
                        last_y = yc
                    else:
                        vis[-1] += t
                return join_lines(vis)

            q = {"n": n, "q": cell_text(1), "a": [cell_text(c) for c in range(2, 6)]}
            correct = [i for i in range(4) if blue[i + 2]]
            if len(correct) != 1:
                problems.append(f"Q{n}: {len(correct)} blue answers")
            q["c"] = correct[0] if correct else 0

            # pictures: assign each embedded image to the cell containing its centre
            for c in range(1, 6):
                rects = [r for r in images
                         if top - 2 <= (r.y0 + r.y1) / 2 < bottom
                         and COLS[c] - 2 <= (r.x0 + r.x1) / 2 < COLS[c + 1]]
                if not rects:
                    continue
                clip = rects[0]
                for r in rects[1:]:
                    clip |= r
                clip = (clip + (-1, -1, 1, 1)) & page.rect
                if c == 1:
                    name = f"q{n}.png"
                    q["img"] = name
                else:
                    name = f"q{n}_{c - 2}.png"
                    q.setdefault("aimg", [None] * 4)[c - 2] = name
                save_picture(page, clip, out / "img" / name)

            # answers that are only a number label next to a picture ("1.", "2", ...)
            for i, name in enumerate(q.get("aimg", [])):
                if name and re.fullmatch(r"\d\.?", q["a"][i]):
                    q["a"][i] = ""
            for i, a in enumerate(q["a"]):
                if not a and not (q.get("aimg") or [None] * 4)[i]:
                    problems.append(f"Q{n}: answer {i} is empty")
            if not q["q"]:
                problems.append(f"Q{n}: question text is empty")
            questions.append(q)

    questions.sort(key=lambda q: q["n"])
    nums = [q["n"] for q in questions]
    missing = sorted(set(range(1, max(nums) + 1)) - set(nums))
    if missing:
        problems.append(f"missing question numbers: {missing}")
    if len(nums) != len(set(nums)):
        problems.append("duplicate question numbers")

    js = "// Generated by tools/extract.py – do not edit by hand.\nwindow.QUESTIONS = "
    js += json.dumps(questions, ensure_ascii=False, separators=(",", ":")) + ";\n"
    (out / "data" / "questions.js").write_text(js, encoding="utf-8")

    n_img = sum(1 for q in questions if "img" in q)
    print(f"{len(questions)} questions, {n_img} with a picture, "
          f"{sum(1 for q in questions if 'aimg' in q)} with picture answers")
    print("problems:" if problems else "no problems found")
    for p in problems:
        print("  ", p)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])

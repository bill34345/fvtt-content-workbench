"""Render an editable 2D effect project into a blockout or transparent passes."""

import argparse
import bisect
import json
import math
import subprocess
import sys
from contextlib import ExitStack, contextmanager
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageOps


RGBA = "RGBA"
RESAMPLE = Image.Resampling.BICUBIC


def keyframes(rows, columns, duration):
    if not rows or any(len(row) != columns + 1 for row in rows):
        raise ValueError(f"关键帧每行需要时间和 {columns} 个值。")
    keys = [tuple(float(value) for value in row) for row in rows]
    times = [row[0] for row in keys]
    if not all(math.isfinite(value) for row in keys for value in row):
        raise ValueError("关键帧只接受有限数字。")
    if not 0 <= times[0] <= times[-1] <= duration or any(a >= b for a, b in zip(times, times[1:])):
        raise ValueError("关键帧时间须严格递增，且落在项目时长内。")
    return times, keys


def sample(curve, time):
    times, keys = curve
    index = bisect.bisect_right(times, time)
    if index == 0:
        return keys[0][1:]
    if index == len(keys):
        return keys[-1][1:]
    left, right = keys[index - 1], keys[index]
    blend = (time - left[0]) / (right[0] - left[0])
    return tuple(a + (b - a) * blend for a, b in zip(left[1:], right[1:]))


class Timeline:
    def __init__(self, project):
        self.size = tuple(project["size"])
        self.fps = project["fps"]
        self.duration = float(project["duration"])
        if len(self.size) != 2 or any(type(n) != int or n <= 0 or n % 2 for n in self.size):
            raise ValueError("画布宽和高都应为正偶数。")
        if type(self.fps) != int or self.fps <= 0 or not math.isfinite(self.duration) or self.duration <= 0:
            raise ValueError("请提供正帧率和时长。")
        target = project["target"]
        self.caster = tuple(project["caster"])
        self.origin = tuple(target["origin"])
        self.destination = tuple(target.get("destination", self.origin))
        self.token_size = target["size"]
        self.move = float(target["move"]) if "move" in target else None
        self.slope = float(target.get("slope", 0))
        if (any(len(point) != 2 for point in (self.caster, self.origin, self.destination))
                or not math.isfinite(self.slope) or (self.move is not None and not 0 <= self.move <= self.duration)
                or type(self.token_size) != int or self.token_size <= 0):
            raise ValueError("请核对棋子位置、尺寸、扫边斜率与换位时间。")
        if self.move is not None:
            self.sweep = keyframes(target["sweep"], 1, self.duration)
            self.reveal = keyframes(target["reveal"], 1, self.duration)
            if any(not 0 <= row[-1] <= 1 for curve in (self.sweep, self.reveal) for row in curve[1]):
                raise ValueError("扫边进度和显形透明度须在 0 到 1 之间。")
            if sample(self.sweep, self.move) != (1,) or sample(self.reveal, self.move) != (0,):
                raise ValueError("换位时起点须扫完，落点须保持透明。请对齐三段关键帧。")
        self.layers = []
        for layer in project["layers"]:
            if layer["pass"] not in ("rear", "front") or layer["anchor"] not in ("scene", "target", "edge", "arrival"):
                raise ValueError("图层须声明 rear/front 与 scene/target/edge/arrival。")
            if layer["anchor"] == "edge" and self.move is None:
                raise ValueError("edge 锚点需要目标的扫边与换位。")
            keys = keyframes(layer["keys"], 5, self.duration)
            if any(row[3] <= 0 or not 0 <= row[-1] <= 1 for row in keys[1]):
                raise ValueError("姿态宽度须为正，透明度须在 0 到 1 之间。")
            self.layers.append((layer["pass"], layer["anchor"], keys))
        self.parts = tuple(dict.fromkeys(f"{anchor}-{plane}" for plane, anchor, _ in self.layers))

    def edge_height(self, time, x):
        (progress,) = sample(self.sweep, time)
        center_x, center_y = self.origin
        half = self.token_size / 2
        extent = half * (1 + abs(self.slope))
        return center_y + (progress * 2 - 1) * extent + (x - center_x) * self.slope

    def frame(self, time, sprite, token, caster, board, *, export_parts=False):
        planes = {name: Image.new(RGBA, self.size) for name in ("rear", "front")}
        if export_parts:
            planes.update({name: Image.new(RGBA, self.size) for name in self.parts})
        for plane, anchor, keys in self.layers:
            if not keys[0][0] <= time <= keys[0][-1]:
                continue
            x, y, width, angle, alpha = sample(keys, time)
            if alpha <= 0:
                continue
            if anchor == "edge":
                x += self.origin[0]
                y += self.edge_height(time, x)
            elif anchor == "target":
                x += self.origin[0]
                y += self.origin[1]
            elif anchor == "arrival":
                x += self.destination[0]
                y += self.destination[1]
            prop = sprite.resize((max(1, round(width)), max(1, round(width * sprite.height / sprite.width))),
                                 RESAMPLE).rotate(angle, resample=RESAMPLE, expand=True)
            prop.putalpha(prop.getchannel("A").point(lambda value: round(value * alpha)))
            centered(planes[plane], prop, (x, y))
            if export_parts:
                centered(planes[f"{anchor}-{plane}"], prop, (x, y))
        preview = board.copy()
        preview.alpha_composite(planes["rear"])
        centered(preview, caster, self.caster)
        target = token.copy()
        opacity = target.getchannel("A")
        if self.move is None:
            position = self.origin
        elif time < self.move:
            mask = Image.new("L", target.size, 0)
            left = self.edge_height(time, self.origin[0] - self.token_size / 2) - self.origin[1] + self.token_size / 2
            right = self.edge_height(time, self.origin[0] + self.token_size / 2) - self.origin[1] + self.token_size / 2
            n = self.token_size
            ImageDraw.Draw(mask).polygon([(0, left), (n, right), (n, max(n, right)), (0, max(n, left))], fill=255)
            target.putalpha(ImageChops.multiply(opacity, mask))
            position = self.origin
        else:
            (reveal,) = sample(self.reveal, time)
            target.putalpha(opacity.point(lambda value: round(value * reveal)))
            position = self.destination
        centered(preview, target, position)
        preview.alpha_composite(planes["front"])
        return preview, planes


def centered(canvas, image, point):
    canvas.alpha_composite(image, (round(point[0] - image.width / 2), round(point[1] - image.height / 2)))


def placeholder_token(size, light, dark):
    image = Image.new(RGBA, (size, size))
    draw = ImageDraw.Draw(image)
    draw.ellipse((1, 1, size - 2, size - 2), fill=dark, outline=light, width=max(1, size // 24))
    inset = size // 4
    draw.polygon([(size // 2, inset), (size - inset, size // 2), (size // 2, size - inset), (inset, size // 2)],
                 fill=light)
    return image


def scene_assets(timeline, background, portrait):
    if background:
        board = ImageOps.fit(Image.open(background).convert(RGBA), timeline.size, method=RESAMPLE)
    else:
        board = Image.new(RGBA, timeline.size, (33, 41, 45))
        draw = ImageDraw.Draw(board)
        width, height = timeline.size
        cell = timeline.token_size
        for x in range(0, width, cell):
            draw.line((x, 0, x, height), fill=(47, 58, 61))
        for y in range(0, height, cell):
            draw.line((0, y, width, y), fill=(47, 58, 61))
    caster = placeholder_token(timeline.token_size, "#c82f57", "#513655")
    if portrait:
        target = ImageOps.fit(Image.open(portrait).convert(RGBA), (timeline.token_size,) * 2, method=RESAMPLE)
    else:
        target = placeholder_token(timeline.token_size, "#98d5ee", "#265568")
    return board, caster, target


@contextmanager
def writer(path, size, fps, alpha=False):
    codec = (["-c:v", "libvpx-vp9", "-auto-alt-ref", "0", "-pix_fmt", "yuva420p", "-b:v", "0", "-crf", "23"]
             if alpha else ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "18", "-movflags", "+faststart"])
    process = subprocess.Popen(
        ["ffmpeg", "-v", "error", "-n", "-f", "rawvideo", "-pixel_format", "rgba",
         "-video_size", f"{size[0]}x{size[1]}", "-framerate", str(fps), "-i", "pipe:0",
         "-filter_threads", "1", "-threads", "2", "-an", *codec, str(path)],
        stdin=subprocess.PIPE,
    )
    try:
        yield process.stdin
    finally:
        process.stdin.close()
        result = process.wait()
        if result:
            raise subprocess.CalledProcessError(result, process.args)


def make(manifest, out, stage, background, portrait):
    project = json.loads(manifest.read_text(encoding="utf-8-sig"))
    timeline = Timeline(project)
    board, caster, target = scene_assets(timeline, background, portrait)
    if stage == "blockout":
        material = Image.new(RGBA, (36, 18))
        ImageDraw.Draw(material).ellipse((0, 1, 35, 16), fill=(231, 235, 233))
    else:
        material = Image.open(manifest.parent / project["sprite"]).convert(RGBA)
    out.mkdir(parents=True, exist_ok=False)
    count = math.ceil(timeline.duration * timeline.fps)
    preview = out / ("blockout-1x.mp4" if stage == "blockout" else "preview-1x.mp4")
    with ExitStack() as stack:
        review = stack.enter_context(writer(preview, timeline.size, timeline.fps))
        passes = {}
        exporting = stage == "export"
        if exporting:
            passes = {
                name: stack.enter_context(writer(out / f"{name}.webm", timeline.size, timeline.fps, alpha=True))
                for name in ("rear", "front", *timeline.parts)
            }
        for index in range(count):
            combined, layers = timeline.frame(index / timeline.fps, material, target, caster, board,
                                               export_parts=exporting)
            review.write(combined.tobytes())
            for name, sink in passes.items():
                sink.write(layers[name].tobytes())
    if stage == "export":
        receipt = {"title": project["title"], "fps": timeline.fps, "size": timeline.size, "frames": count,
                   "anchors": {"caster": timeline.caster, "target": timeline.origin, "arrival": timeline.destination},
                   "move_at": timeline.move, "passes": {"rear": "rear.webm", "front": "front.webm"},
                   "files": {f"{name}.webm": {"size": timeline.size, "frames": count} for name in timeline.parts}}
        (out / "layers.json").write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")
    print(preview)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project", type=Path)
    parser.add_argument("--stage", choices=("blockout", "export"), required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--background", type=Path)
    parser.add_argument("--token", type=Path)
    args = parser.parse_args()
    try:
        make(args.project, args.out, args.stage, args.background, args.token)
    except (OSError, ValueError, TypeError, KeyError, subprocess.CalledProcessError) as error:
        print(f"制作失败：{error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

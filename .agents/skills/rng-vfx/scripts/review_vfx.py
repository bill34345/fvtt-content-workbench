"""Build local Foundry VFX review artifacts from existing clips."""

import argparse
import json
import math
import subprocess
import sys
from dataclasses import dataclass
from fractions import Fraction
from pathlib import Path


def read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def run(*args: str) -> str:
    return subprocess.run(args, capture_output=True, text=True, encoding="utf-8",
                          errors="replace", check=True).stdout


def video_path(root: Path, value: str) -> Path:
    path = (root / value).resolve(strict=True)
    if not path.is_file():
        raise ValueError(f"不是视频文件：{path}")
    return path


def seconds(value, label: str) -> float:
    try:
        result = float(value)
    except (TypeError, ValueError) as error:
        raise ValueError(f"{label} 必须为秒数。") from error
    if not math.isfinite(result) or result < 0:
        raise ValueError(f"{label} 必须为有限的非负秒数。")
    return result


@dataclass
class Clip:
    path: Path
    start: float
    end: float
    crop: tuple[int, int, int, int]
    fps: Fraction

    @property
    def length(self) -> float:
        return self.end - self.start


def inspect_clip(root: Path, spec: dict) -> Clip:
    path = video_path(root, spec["path"])
    info = json.loads(run(
        "ffprobe", "-v", "error", "-select_streams", "v:0",
        "-show_entries", "stream=width,height,sample_aspect_ratio,avg_frame_rate,r_frame_rate,duration:format=duration",
        "-of", "json", str(path),
    ))
    if not info.get("streams"):
        raise ValueError(f"找不到视频流：{path}")
    stream = info["streams"][0]
    if stream.get("sample_aspect_ratio") not in (None, "N/A", "1:1"):
        raise ValueError(f"先导出方形像素的素材：{path}")
    original_width = stream["width"]
    original_height = stream["height"]
    crop = spec.get("crop", [0, 0, original_width, original_height])
    if len(crop) != 4 or not all(type(value) is int for value in crop):
        raise ValueError("crop 使用四个整数 [x, y, width, height]。")
    x, y, width, height = crop
    if min(x, y) < 0 or min(width, height) <= 0 or x + width > original_width or y + height > original_height:
        raise ValueError(f"裁区超出源画面：{path}")
    duration = seconds(info.get("format", {}).get("duration") or stream.get("duration"), "源片长度")
    start = seconds(spec.get("start", 0), "起点")
    end = seconds(spec.get("end", duration), "终点")
    if not start < end <= duration:
        raise ValueError(f"片段起止超出源片，源片长 {duration:g} 秒：{path}")
    rate = stream.get("avg_frame_rate")
    fps = Fraction(stream["r_frame_rate"] if rate in (None, "0/0", "0/1") else rate)
    if fps <= 0:
        raise ValueError(f"无法读取源片帧率：{path}")
    return Clip(path, start, end, tuple(crop), fps)


def video_filter(index: int, clip: Clip, length: float, fps: Fraction) -> str:
    x, y, width, height = clip.crop
    return (f"[{index}:v]setpts=PTS-STARTPTS,trim=start={clip.start}:end={clip.end},setpts=PTS-STARTPTS,"
            f"crop={width}:{height}:{x}:{y}:exact=1,fps={fps},setsar=1,"
            f"pad=ceil(iw/2)*2:ceil(ih/2)*2,tpad=stop_mode=clone:stop_duration={length - clip.length:.9f},"
            f"format=yuv420p[p{index}]")


def compare(manifest: Path, media_root: Path, out: Path) -> None:
    spec = read_json(manifest)
    for field in ("title", "intent", "conditions"):
        if not isinstance(spec.get(field), str) or not spec[field].strip():
            raise ValueError(f"请先填写审片清单的 {field}。")
    clips = [inspect_clip(media_root, spec[side]) for side in ("baseline", "candidate")]
    if clips[0].crop[2:] != clips[1].crop[2:]:
        raise ValueError("两侧裁区的宽高须一致。用同一机位导出，或提供等尺寸裁区。")
    length = max(clip.length for clip in clips)
    fps = max(clip.fps for clip in clips)
    moments = [(seconds(item["at"], "关键时点"), item["label"]) for item in spec.get("moments", [])]
    if any(at >= length for at, _label in moments):
        raise ValueError("关键时点须落在原速对照片内。")
    out.mkdir(parents=True, exist_ok=False)
    reel = out / "对照-左旧版-右候选-1x.mp4"
    filters = [video_filter(index, clip, length, fps) for index, clip in enumerate(clips)]
    filters.append("[p0][p1]hstack=inputs=2:shortest=1[v]")
    run("ffmpeg", "-v", "error", "-nostdin", "-n", "-i", str(clips[0].path), "-i", str(clips[1].path),
        "-filter_complex", ";".join(filters), "-map", "[v]", "-an", "-c:v", "libx264",
        "-crf", "18", "-movflags", "+faststart", str(reel))
    lines = [
        f"# {spec['title']}", "", spec["intent"], "", f"画面条件：{spec['conditions']}",
        "", f"[原速对照]({reel.name})。左为基线，右为候选。两侧按各自起点对齐，短侧结束后保留最后一帧。",
        "对照片只保留画面。输出帧率统一，源片帧率和时段如下。", "",
    ]
    for side, clip in zip(("baseline", "candidate"), clips):
        role = "基线" if side == "baseline" else "候选"
        lines.append(f"- {role} · {spec[side].get('label', clip.path.name)} · {clip.start:g}–{clip.end:g} 秒 · {float(clip.fps):g} fps")
    if spec.get("reference"):
        lines.extend(["", f"作者参考：{spec['reference']}"])
    for index, (at, label) in enumerate(moments, 1):
        frame = out / f"frame-{index:02d}.png"
        run("ffmpeg", "-v", "error", "-nostdin", "-n", "-i", str(reel),
            "-ss", f"{at:.6f}", "-frames:v", "1", str(frame))
        if not frame.is_file():
            raise ValueError(f"对照片在 {at:g} 秒缺少可解码帧。")
        lines.append(f"- [{at:g} 秒 · {label}]({frame.name})")
    lines.extend([
        "", "## 自审", "",
        "- 可观察的改进与时间点",
        "- 旧版保有的优点或候选的失败原因",
        "- 判断与下一步 · 继续精修 / 保留旧版 / 换方向",
        "- 离线、技术检查与实机分别验到的范围", "",
    ])
    (out / "审片记录.md").write_text("\n".join(lines), encoding="utf-8")
    print(reel)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    comparison = commands.add_parser("compare", help="生成原速并排片、关键帧与审片记录")
    comparison.add_argument("manifest", type=Path)
    comparison.add_argument("--media-root", type=Path, help="视频相对路径的根，默认清单所在目录")
    comparison.add_argument("--out", type=Path, required=True, help="尚未创建的输出目录")
    args = parser.parse_args()
    try:
        compare(args.manifest, args.media_root or args.manifest.parent, args.out)
    except (OSError, KeyError, TypeError, ValueError, ZeroDivisionError, subprocess.CalledProcessError) as error:
        print(f"审片工具失败：{error}", file=sys.stderr)
        if isinstance(error, subprocess.CalledProcessError) and error.stderr:
            print(error.stderr.strip(), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

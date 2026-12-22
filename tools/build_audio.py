#!/usr/bin/env python3
"""Pre-record every phrase the quiz says, with a natural voice (Kokoro, run locally).

    python3 tools/build_audio.py                     # record everything not yet recorded
    python3 tools/build_audio.py --groups stock world-capitals.json --limit 50
    python3 tools/build_audio.py --redo "Ouagadougou" # re-record phrases containing a word
    python3 tools/build_audio.py --prune             # delete recordings no longer used

Clips go to audio/<voice>/<key>.mp3, and audio/<voice>/index.json lists the keys the app may
use. Already-recorded phrases are skipped, so the script can be stopped and run again.
After adding questions, run it again to record just the new ones.

Pronunciation: tools/pronunciations.json maps a word to how the voice should say it,
e.g. {"Ouagadougou": "Wagadoogoo"}. Only the recording changes; the text shown stays the same.
Then re-record with --redo <word>.

Needs: pip install kokoro-onnx soundfile; ffmpeg; node (for tools/list_phrases.mjs).
The voice model (~350 MB) is downloaded on first run to tools/voice-model/ (not committed).
"""
import argparse, json, re, subprocess, sys, time, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MODEL_DIR = ROOT / "tools" / "voice-model"
MODEL_URL = "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/"
VOICES = {"george": "bm_george"}


def model_files():
    MODEL_DIR.mkdir(parents=True, exist_ok=True)
    for name in ("kokoro-v1.0.onnx", "voices-v1.0.bin"):
        f = MODEL_DIR / name
        if not f.exists():
            print(f"Downloading {name}…")
            urllib.request.urlretrieve(MODEL_URL + name, f)
    return MODEL_DIR / "kokoro-v1.0.onnx", MODEL_DIR / "voices-v1.0.bin"


def phrases():
    out = subprocess.run(["node", str(ROOT / "tools" / "list_phrases.mjs")], capture_output=True, text=True, check=True)
    return [json.loads(line) for line in out.stdout.splitlines() if line.strip()]


def respell(text, table):
    for word, say in table.items():
        text = re.sub(rf"(?<!\w){re.escape(word)}(?!\w)", say, text)
    # Read internet domains and codes naturally.
    return text


def encode(samples, sr, dest):
    """WAV samples -> trimmed, mono MP3 with a short tail, so pieces join smoothly."""
    import io
    import soundfile as sf
    buf = io.BytesIO()
    sf.write(buf, samples, sr, format="WAV")
    trim = ("silenceremove=start_periods=1:start_threshold=-45dB,areverse,"
            "silenceremove=start_periods=1:start_threshold=-45dB,areverse,apad=pad_dur=0.12")
    tmp = dest.with_suffix(".tmp.mp3")
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "wav", "-i", "pipe:0", "-af", trim,
                    "-ac", "1", "-ar", "24000", "-b:a", "40k", str(tmp)], input=buf.getvalue(), check=True)
    tmp.replace(dest)


def write_index(out_dir):
    keys = sorted(p.stem for p in out_dir.glob("*.mp3") if not p.name.endswith(".tmp.mp3"))
    (out_dir / "index.json").write_text(json.dumps(keys, separators=(",", ":")))
    return len(keys)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--voice", default="george", choices=VOICES)
    ap.add_argument("--groups", nargs="*", help="only these groups: 'stock' or question file names")
    ap.add_argument("--limit", type=int, default=0, help="record at most this many")
    ap.add_argument("--redo", nargs="*", default=[], help="re-record phrases containing any of these words")
    ap.add_argument("--prune", action="store_true", help="delete recordings the quiz no longer uses, then stop")
    args = ap.parse_args()

    if args.prune:
        out_dir = ROOT / "audio" / args.voice
        wanted = {p["key"] for p in phrases()}
        gone = [f for f in out_dir.glob("*.mp3") if f.stem not in wanted]
        for f in gone:
            f.unlink()
        print(f"Removed {len(gone)} unused recordings; {write_index(out_dir)} left.")
        return

    from kokoro_onnx import Kokoro
    onnx, bins = model_files()
    tts = Kokoro(str(onnx), str(bins))
    table = json.loads((ROOT / "tools" / "pronunciations.json").read_text())
    out_dir = ROOT / "audio" / args.voice
    out_dir.mkdir(parents=True, exist_ok=True)

    todo = []
    for p in phrases():
        if args.groups and p["group"] not in args.groups:
            continue
        dest = out_dir / f"{p['key']}.mp3"
        redo = any(w.lower() in p["text"].lower() for w in args.redo)
        if args.redo and not redo:
            continue  # --redo: only the matching phrases
        if dest.exists() and not redo:
            continue
        todo.append((p, dest))
    if args.limit:
        todo = todo[: args.limit]
    print(f"{len(todo)} phrases to record with {args.voice}")

    t0 = time.time()
    for i, (p, dest) in enumerate(todo, 1):
        samples, sr = tts.create(respell(p["text"], table), voice=VOICES[args.voice], speed=1.0, lang="en-gb")
        encode(samples, sr, dest)
        if i % 100 == 0 or i == len(todo):
            n = write_index(out_dir)
            rate = i / (time.time() - t0)
            left = (len(todo) - i) / rate / 60
            print(f"  {i}/{len(todo)} recorded ({rate:.1f}/s, ~{left:.0f} min left); {n} clips in total", flush=True)
    n = write_index(out_dir)
    print(f"Done. {n} clips in audio/{args.voice}/")


if __name__ == "__main__":
    sys.exit(main())

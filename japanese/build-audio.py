"""Render the bundled Japanese audio using VOICEVOX Core and imageio-ffmpeg."""
import argparse
from concurrent.futures import ProcessPoolExecutor
from io import BytesIO
import json
from pathlib import Path
import re
import subprocess
import wave

import imageio_ffmpeg
import numpy as np
from voicevox_core import AnalyzeTextError
from voicevox_core.blocking import Onnxruntime, OpenJtalk, Synthesizer, VoiceModelFile


STYLE_ID = 2  # VOICEVOX:四国めたん（ノーマル）
VOWELS = {
    char: vowel
    for vowel, kana in zip("アイウエオ", (
        "アカガサザタダナハバパマヤラワァャヮ",
        "イキギシジチヂニヒビピミリィ",
        "ウクグスズツヅヌフブプムユルヴゥュ",
        "エケゲセゼテデネヘベペメレェ",
        "オコゴソゾトドノホボポモヨロヲォョ",
    ))
    for char in kana
}
MORA = re.compile("[ァ-ヴ][ァィゥェォャュョヮ]?")
SYNTH = None


def katakana(text):
    kana = "".join(chr(ord(char) + 0x60) if "ぁ" <= char <= "ゖ" else char for char in text)
    return kana.translate(str.maketrans("ヂヅヲ", "ジズオ"))


def expand_long_vowels(text):
    expanded = []
    for char in text:
        if char == "ー":
            expanded.append(VOWELS[expanded[-1]])
        else:
            expanded.append(char)
    return "".join(expanded)


def normalized_reading(text):
    text = expand_long_vowels(re.sub("[^ァ-ヴー]", "", katakana(text)))
    long_followers = {("オ", "ウ"): "オ", ("エ", "イ"): "エ"}
    return "".join(long_followers.get((VOWELS.get(text[i - 1]), char), char) if i else char
                   for i, char in enumerate(text))


def initialize(runtime, dictionary, model):
    global SYNTH
    SYNTH = Synthesizer(Onnxruntime.load_once(filename=str(runtime)), OpenJtalk(str(dictionary)),
                        acceleration_mode="CPU", cpu_num_threads=1)
    with VoiceModelFile.open(model) as file:
        SYNTH.load_voice_model(file)


def query_for(entry):
    reading = katakana(entry["reading"]).replace(" ", "")
    expected = normalized_reading(reading)
    for text in (entry["ja"], reading):
        try:
            query = SYNTH.create_audio_query(text, STYLE_ID)
        except AnalyzeTextError:
            continue
        actual = "".join(mora.text for phrase in query.accent_phrases for mora in phrase.moras)
        if normalized_reading(actual) == expected:
            return query
    phrases = expand_long_vowels(reading).split("、")
    accent_phrases = []
    for phrase in phrases:
        morae = MORA.findall(phrase)
        if not morae or "".join(morae) != phrase:
            raise ValueError(f"Unrecognized kana reading for {entry['id']}: {reading}")
        accent_phrases.append(morae[0] + "'" + "".join(morae[1:]))
    return SYNTH.create_audio_query_from_kana("、".join(accent_phrases), STYLE_ID)


def normalize_volume(wav):
    with wave.open(BytesIO(wav), "rb") as source:
        params = source.getparams()
        values = np.frombuffer(source.readframes(params.nframes), dtype="<i2").astype(np.float64)
    peak = np.max(np.abs(values))
    if peak < 100:
        raise ValueError("Voice model returned silence")
    # Hold speech peaks at -3 dBFS and keep room for the MP3 encoder.
    values *= 23200 / peak
    result = BytesIO()
    with wave.open(result, "wb") as destination:
        destination.setparams(params)
        destination.writeframes(values.astype("<i2").tobytes())
    return result.getvalue()


def render(entry):
    query = query_for(entry)
    query.speed_scale = 0.9
    query.pre_phoneme_length = 0.10
    query.post_phoneme_length = 0.20
    query.output_stereo = False
    wav = normalize_volume(SYNTH.synthesis(query, STYLE_ID, enable_interrogative_upspeak=False))
    mp3 = subprocess.run(
        [imageio_ffmpeg.get_ffmpeg_exe(), "-hide_banner", "-loglevel", "error",
         "-f", "wav", "-i", "pipe:0", "-c:a", "libmp3lame", "-b:a", "64k",
         "-metadata", "comment=VOICEVOX:四国めたん", "-f", "mp3", "pipe:1"],
        input=wav, capture_output=True, check=True,
    ).stdout
    return entry["id"], mp3


def main():
    parent = Path(__file__).resolve().parent
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--runtime", required=True, type=Path)
    cli.add_argument("--dictionary", required=True, type=Path)
    cli.add_argument("--model", required=True, type=Path)
    cli.add_argument("--workers", type=int, default=4)
    cli.add_argument("--output", type=Path, default=parent / "audio")
    cli.add_argument("--resume", action="store_true", help="skip files from the same interrupted render")
    args = cli.parse_args()
    catalog = json.loads(subprocess.check_output(["node", str(parent / "catalog.cjs")]))
    entries = [entry for lesson in catalog["lessons"] for entry in lesson["entries"]]
    args.output.mkdir(parents=True, exist_ok=True)
    pending = [entry for entry in entries
               if not args.resume or not (args.output / (entry["id"] + ".mp3")).is_file()]
    start = len(entries) - len(pending)
    with ProcessPoolExecutor(max_workers=args.workers, initializer=initialize,
                             initargs=(args.runtime, args.dictionary, args.model)) as pool:
        for count, (key, mp3) in enumerate(pool.map(render, pending), start + 1):
            (args.output / (key + ".mp3")).write_bytes(mp3)
            if count % 50 == 0 or count == len(entries):
                print(f"{count}/{len(entries)} pronunciation clips", flush=True)


if __name__ == "__main__":
    main()

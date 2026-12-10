"""Build comparable voice previews from a synthetic study passage."""
from concurrent.futures import ThreadPoolExecutor
import json

from voice_studio import DEFAULT, PREVIEWS, VOICE_LIST, render_neural

PASSAGE = (
    "Oggi ripassiamo il procedimento amministrativo. Immagina di aver presentato una domanda al comune. "
    "Come puoi sapere chi la esamina e quando arriverà una risposta? La legge 7 agosto 1990, n. 241, "
    "disciplina il procedimento. L’art. 2 riguarda la conclusione del procedimento. "
    "L’art. 3 tratta la motivazione del provvedimento. Nella Sezione II, facciamo un esempio con due date: "
    "la domanda è stata ricevuta il 12/03/2025 e l’ufficio ha risposto il 28/03/2025. "
    "Quando studi un D.Lgs. o un D.P.R., leggi il comma completo e controlla i rimandi. "
    "Infine, ricorda la differenza tra ex tunc ed ex nunc: il primo indica effetti retroattivi, "
    "il secondo effetti che decorrono da quel momento."
)


def build(key):
    try:
        seconds = render_neural(PASSAGE, key, PREVIEWS / (key + ".mp3"), bitrate="96k")
    except (ValueError, RuntimeError) as error:
        print(f"{key}: {error}", flush=True)
        return None
    print(f"{key}: {seconds:.1f} s", flush=True)
    if not 30 <= seconds <= 60:
        print(f"{key}: anteprima fuori dall’intervallo di durata.", flush=True)
        return None
    return {"id": key, "label": VOICE_LIST[key][0], "seconds": round(seconds, 1)}


def main():
    PREVIEWS.mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor(max_workers=3) as pool:
        samples = [sample for sample in pool.map(build, VOICE_LIST) if sample]
    if len(samples) < 5:
        raise SystemExit("Servono cinque anteprime riproducibili.")
    (PREVIEWS / "samples.json").write_text(
        json.dumps({"samples": samples[:5], "preferred": DEFAULT}, ensure_ascii=False), encoding="utf-8",
    )


if __name__ == "__main__":
    main()

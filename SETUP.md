# Installazione Windows

L’ambiente locale è in .runtime. Se è presente in questa cartella, usa **Avvia AUDIO STUDIO AI.cmd** per avviare il servizio e aprire il browser. L’app si apre anche da http://127.0.0.1:38471/ finché il servizio è attivo.

## Reinstallazione

1. Installa Python 3.13 per Windows e crea l’ambiente con `python -m venv .runtime/venv`.
2. Esegui `.runtime/venv/Scripts/python.exe -m pip install -r requirements.txt`.
3. Giuseppe e Diego usano [edge-tts](https://github.com/rany2/edge-tts) con un collegamento Internet. Per usare Nicola sul PC anche offline, copia `kokoro-v1.0.int8.onnx` e `voices-v1.0.bin` dai [rilasci Kokoro ONNX](https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.0) in `.runtime/voices/kokoro`.
4. Metti ita.traineddata ed eng.traineddata da [Tesseract tessdata_fast](https://github.com/tesseract-ocr/tessdata_fast/tree/4.1.0) in .runtime/tessdata.
5. Avvia la biblioteca da **Avvia AUDIO STUDIO AI.cmd**.

## Gemini

Apri **Assistente AI → Chiave API Google Gemini** per configurare il servizio. Per il piano gratuito usa una [chiave Google AI Studio](https://aistudio.google.com/apikey) associata a un progetto senza fatturazione attiva. Sul PC puoi anche usare GEMINI_API_KEY o GEMINI_API_KEY_PRIMARY in .env. Imposta la chiave separatamente sul sito per usarlo da iPhone con il PC spento. In **Voci Gemini** puoi far leggere un testo o la risposta dell’assistente con Orus, Charon o Kore.

L’uso di Gemini dipende dal piano associato alla chiave. L’app segnala l’esaurimento della quota. [Prezzi e disponibilità Gemini](https://ai.google.dev/gemini-api/docs/pricing)

## Lettore iPhone

Per usare Nicola sugli MP3, apri il lettore con il tuo link privato e salva **Nicola** in **Impostazioni voce**. Sul PC usa la cartella originale aggiornata, con `.studio`, `.runtime` e i modelli Kokoro. Avvia il servizio aggiornato e apri **Aggiorna audio iPhone.cmd**. Il comando usa la voce salvata online, rigenera gli integrali e le sintesi già pubblicati e aggiorna il catalogo dopo i caricamenti. Lascia acceso il PC fino al messaggio di pubblicazione completata, poi riapri il lettore su iPhone.

GitHub Pages pubblica il lettore statico da un ramo dedicato. Il comando `python cloud/build_site.py <cartella> <endpoint-supabase>` genera gli asset del sito.

La funzione in `cloud/library.ts` usa il bucket privato `audio-studio-private`. La distribuzione configura gli hash delle chiavi di lettura e scrittura. Il comando `python cloud/publish_audio.py <endpoint-supabase>` carica gli MP3 completi, verifica gli intervalli dei capitoli e pubblica il catalogo per ultimo. Il file locale `.runtime/cloud-access.json` contiene le credenziali e va tenuto privato.

# Installazione Windows

L’ambiente locale è in .runtime. Se è presente in questa cartella, usa **Avvia AUDIO STUDIO AI.cmd** per avviare il servizio e aprire il browser. L’app si apre anche da http://127.0.0.1:38471/ finché il servizio è attivo.

## Reinstallazione

1. Installa Python 3.13 per Windows e crea l’ambiente con `python -m venv .runtime/venv`.
2. Esegui `.runtime/venv/Scripts/python.exe -m pip install -r requirements.txt`.
3. L’app usa la voce italiana maschile Cosimo installata in Windows. Come riserva, puoi scaricare Riccardo x_low e il suo file .onnx.json dal [catalogo delle voci Piper](https://huggingface.co/rhasspy/piper-voices/tree/main/it/it_IT) e metterli in .runtime/voices.
4. Metti ita.traineddata ed eng.traineddata da [Tesseract tessdata_fast](https://github.com/tesseract-ocr/tessdata_fast/tree/4.1.0) in .runtime/tessdata.
5. Avvia la biblioteca da **Avvia AUDIO STUDIO AI.cmd**.

## Gemini

Usa la variabile già disponibile GEMINI_API_KEY oppure copia .env.example in .env e valorizza GEMINI_API_KEY_PRIMARY. Le variabili di riserva sono previste per guasti temporanei o problemi di accesso. Quando il servizio segnala la quota esaurita, la conversione si ferma fino al ripristino.

La lettura locale può funzionare senza connessione dopo l’installazione. L’uso di Gemini dipende dal piano associato alla chiave. [Condizioni e prezzi Gemini](https://ai.google.dev/gemini-api/docs/pricing)

## Lettore iPhone

GitHub Pages pubblica il lettore statico da un ramo dedicato. Il comando `python cloud/build_site.py <cartella> <endpoint-supabase>` genera gli asset del sito.

La funzione in `cloud/library.ts` usa il bucket privato `audio-studio-private`. La distribuzione configura gli hash delle chiavi di lettura e scrittura. Il comando `python cloud/publish_audio.py <endpoint-supabase>` carica gli MP3 completi, verifica gli intervalli dei capitoli e pubblica il catalogo per ultimo. Il file locale `.runtime/cloud-access.json` contiene le credenziali e va tenuto privato.

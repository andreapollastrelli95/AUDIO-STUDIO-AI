# Installazione Windows

L’ambiente locale è in .runtime. Se è presente in questa cartella, usa **Avvia AUDIO STUDIO AI.cmd** per avviare il servizio e aprire il browser. L’app si apre anche da http://127.0.0.1:38471/ finché il servizio è attivo.

## Reinstallazione

1. Installa Python 3.13 per Windows e crea l’ambiente con `python -m venv .runtime/venv`.
2. Esegui `.runtime/venv/Scripts/python.exe -m pip install -r requirements.txt`.
3. Configura la chiave Gemini nell’assistente per generare audio con Orus.
4. Metti ita.traineddata ed eng.traineddata da [Tesseract tessdata_fast](https://github.com/tesseract-ocr/tessdata_fast/tree/4.1.0) in .runtime/tessdata.
5. Avvia la biblioteca da **Avvia AUDIO STUDIO AI.cmd**.

## Gemini

Apri **Assistente AI → Chiave API Google Gemini** per configurare il servizio. Per il piano gratuito usa una chiave associata a un progetto senza fatturazione attiva. Sul PC puoi anche usare `GEMINI_API_KEY` o `GEMINI_API_KEY_PRIMARY` in `.env`. Per generare audio sul PC puoi riusare la chiave salvata su iPhone tramite le credenziali della biblioteca privata già presenti nella cartella originale. In **Leggi con Orus · Gemini** puoi far leggere un testo o la risposta dell’assistente. [Google AI Studio](https://aistudio.google.com/apikey)

L’uso di Gemini dipende dal piano associato alla chiave. L’app segnala l’esaurimento della quota. [Prezzi e disponibilità Gemini](https://ai.google.dev/gemini-api/docs/pricing)

## Lettore iPhone

Per passare gli MP3 esistenti a Orus, aggiorna il codice nella cartella originale del PC, dove si trovano `.studio` e `.runtime`. Avvia il servizio aggiornato e apri **Aggiorna audio iPhone.cmd**. Il comando pubblica le versioni pronte man mano. Se Gemini esaurisce la quota, rilancia il comando dopo il ripristino. Le versioni già pubblicate e i segmenti sintetizzati vengono riutilizzati.

GitHub Pages pubblica il lettore statico da un ramo dedicato. Il comando `python cloud/build_site.py <cartella> <endpoint-supabase>` genera gli asset del sito.

La funzione in `cloud/library.ts` usa il bucket privato `audio-studio-private`. La distribuzione configura gli hash delle chiavi di lettura e scrittura. Il comando `python cloud/publish_audio.py <endpoint-supabase>` carica gli MP3 completi, verifica gli intervalli dei capitoli e pubblica il catalogo per ultimo. Il file locale `.runtime/cloud-access.json` contiene le credenziali e va tenuto privato.
